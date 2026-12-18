/**
 * user-regex.ts — the regex a person writes for a word alert, run on a set of states, so its cost is bound by its size and the line.
 *
 * A pattern is parsed into a tree, compiled to an NFA (Thompson) and run as a SET of states over the line:
 * one pass, no captures (an alert only asks "does it match"). The work is counted, not timed:
 * a run costs at most `states × (length + 1)` state visits, whatever the pattern and whatever the line. So a
 * pattern is fine or refused when it is saved, on every worker, forever; there is nothing to time out.
 *
 * The syntax is JavaScript's, for everything accepted (a differential test holds it to the native engine):
 * literals, `.`, `\d \D \w \W \s \S`, `\b \B`, `\t \n \r \f \v \0 \xHH \uHHHH`, an escaped symbol, classes with
 * ranges / negation / class escapes, groups `( )` `(?: )` `(?<name> )`, `|`, `* + ? {n} {n,} {n,m}` (a lazy `?`
 * after one is accepted: it changes which match is found, never whether there is one), `^ $`. Case-insensitive
 * by JavaScript's own rule for the non-unicode mode. Everything else is REFUSED with a sentence that says what
 * to do: a backreference, lookahead / lookbehind, `\p{…}`, an inline modifier, any other escape or `(?` form
 * (the parser has no "unknown means one plain character" branch), a count over 64 or of more than 3 digits, a
 * pattern over 200 characters, an NFA over the state cap once the counted repeats are written out.
 *
 * Pure, no dependencies: the server and the site's client load this one file.
 *
 * @module shared/user-regex
 */

/** every cap in one place; each has a test */
export const REGEX_LIMITS = {
  /** characters in a pattern */
  pattern: 200,
  /**
   * characters of a chat line a rule reads; text past them is not read at all. Picked from the lines the rooms carry
   * (twitch 500, youtube 200, a kick line with its emote tokens spelled out about 650) and from the step budget the
   * server gives one chat line
   */
  line: 960,
  /** the largest repeat count, and at most this many digits written */
  count: 64,
  countDigits: 3,
  /** states one rule may compile to, counted repeats written out: so at most 256 × 513 = 131,328 steps a run */
  ruleStates: 256,
  /** states all of one person's regex rules together */
  personStates: 1024,
} as const

export type CompiledRegex = {
  /** NFA states, the accepting one included */
  readonly states: number
  readonly caseSensitive: boolean
  /** @internal */
  readonly kind: Uint8Array
  /** @internal */
  readonly out: Int32Array
  /** @internal */
  readonly alt: Int32Array
  /** @internal one entry per state: a code unit for a literal, a set index for a set, an assertion for an assertion */
  readonly arg: Int32Array
  /** @internal */
  readonly sets: ReadonlyArray<CharSet>
  /** @internal */
  readonly start: number
}

export type RegexResult = { ok: true, regex: CompiledRegex } | { ok: false, error: string }

export type RunResult = {
  matched: boolean
  /** state visits spent: never more than `regex.states × (line length + 1)` */
  steps: number
  /** the step limit was reached before an answer: the line was not fully checked, `matched` is false */
  over: boolean
}

// ─── character sets ───────────────────────────────────────────────────────────

type CharSet = {
  /** sorted, merged, flat: lo0, hi0, lo1, hi1 … (code units) */
  ranges: Int32Array
  invert: boolean
}

const MAX_UNIT = 0xffff

type Range = [number, number]

const DIGIT: Range[] = [[0x30, 0x39]]
const WORD: Range[] = [[0x30, 0x39], [0x41, 0x5a], [0x5f, 0x5f], [0x61, 0x7a]]
const SPACE: Range[] = [
  [0x09, 0x0d], [0x20, 0x20], [0xa0, 0xa0], [0x1680, 0x1680], [0x2000, 0x200a],
  [0x2028, 0x2029], [0x202f, 0x202f], [0x205f, 0x205f], [0x3000, 0x3000], [0xfeff, 0xfeff],
]
/** `.` matches everything but these */
const LINE_END: Range[] = [[0x0a, 0x0a], [0x0d, 0x0d], [0x2028, 0x2029]]

function mergeRanges(rs: Range[]): Range[] {
  const sorted = rs.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const out: Range[] = []
  for (const r of sorted) {
    const last = out[out.length - 1]
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1])
    else out.push([r[0], r[1]])
  }
  return out
}

function complement(rs: Range[]): Range[] {
  const out: Range[] = []
  let next = 0
  for (const [lo, hi] of mergeRanges(rs)) {
    if (lo > next) out.push([next, lo - 1])
    next = hi + 1
  }
  if (next <= MAX_UNIT) out.push([next, MAX_UNIT])
  return out
}

function inRanges(ranges: Int32Array, c: number): boolean {
  let lo = 0
  let hi = (ranges.length >> 1) - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (c < ranges[mid * 2]) hi = mid - 1
    else if (c > ranges[mid * 2 + 1]) lo = mid + 1
    else return true
  }
  return false
}

function flat(rs: Range[]): Int32Array {
  const m = mergeRanges(rs)
  const out = new Int32Array(m.length * 2)
  m.forEach(([lo, hi], i) => {
    out[i * 2] = lo
    out[i * 2 + 1] = hi
  })
  return out
}

// ─── case folding: JavaScript's Canonicalize for a pattern without the unicode flag ──
//
// The ONE fold: the server and every browser fold through this function, and nowhere else. It asks the running
// engine's own toUpperCase, so the server and a browser can differ on a letter newer than either one's unicode
// tables (a few recent letters, none in common use); they never differ in how the fold is made.

const canonMemo = new Int32Array(MAX_UNIT + 1).fill(-1)

function canonOf(c: number): number {
  const m = canonMemo[c]
  if (m !== -1) return m
  const u = String.fromCharCode(c).toUpperCase()
  let r = c
  // one code unit out, and never a non-ASCII letter folded down into ASCII
  if (u.length === 1) {
    const cu = u.charCodeAt(0)
    if (!(c >= 128 && cu < 128)) r = cu
  }
  canonMemo[c] = r
  return r
}

let activeUnits: Int32Array | null = null

/** the code units that case matters for: they change under canonicalize, or another unit changes into them */
function caseActive(): Int32Array {
  if (activeUnits) return activeUnits
  const flag = new Uint8Array(MAX_UNIT + 1)
  for (let c = 0; c <= MAX_UNIT; c++) {
    const k = canonOf(c)
    if (k !== c) {
      flag[c] = 1
      flag[k] = 1
    }
  }
  const list: number[] = []
  for (let c = 0; c <= MAX_UNIT; c++) if (flag[c]) list.push(c)
  activeUnits = Int32Array.from(list)
  return activeUnits
}

/** the canonical forms of a set: a unit matches under /i when its canonical form is one of these */
function canonicalClosure(ranges: Int32Array): Int32Array {
  const rs: Range[] = []
  for (let i = 0; i < ranges.length; i += 2) rs.push([ranges[i], ranges[i + 1]])
  for (const c of caseActive()) if (inRanges(ranges, c)) rs.push([canonOf(c), canonOf(c)])
  return flat(rs)
}

// ─── syntax tree ──────────────────────────────────────────────────────────────

type Assertion = 'bol' | 'eol' | 'wordEdge' | 'notWordEdge'

type Node =
  | { t: 'lit', c: number }
  | { t: 'set', ranges: Range[], invert: boolean }
  | { t: 'assert', k: Assertion }
  | { t: 'cat', xs: Node[] }
  | { t: 'alt', xs: Node[] }
  | { t: 'rep', x: Node, min: number, max: number }
  | { t: 'empty' }

class Refused extends Error {}

const refuse = (sentence: string): never => {
  throw new Refused(sentence)
}

const HEX = /^[0-9a-fA-F]+$/
const COUNT_FORM = /^\{(\d+)(?:(,)(\d*))?\}/
const NAME_START = /[A-Za-z_$]/
const NAME_REST = /[A-Za-z0-9_$]/

class Parser {
  private i = 0
  private readonly names = new Set<string>()
  constructor(private readonly p: string) {}

  parse(): Node {
    const n = this.alternation(0)
    if (this.i < this.p.length) refuse('a ) closes nothing: remove it, or write \\) for a bracket')
    return n
  }

  private alternation(depth: number): Node {
    if (depth > 60) refuse('groups are nested too deep: simplify the pattern')
    const alts: Node[] = [this.sequence(depth)]
    while (this.p[this.i] === '|') {
      this.i++
      alts.push(this.sequence(depth))
    }
    return alts.length === 1 ? alts[0] : { t: 'alt', xs: alts }
  }

  private sequence(depth: number): Node {
    const xs: Node[] = []
    while (this.i < this.p.length && this.p[this.i] !== '|' && this.p[this.i] !== ')') xs.push(this.term(depth))
    if (xs.length === 0) return { t: 'empty' }
    return xs.length === 1 ? xs[0] : { t: 'cat', xs }
  }

  private term(depth: number): Node {
    const atom = this.atom(depth)
    const q = this.quantifier()
    if (!q) return atom
    if (atom.t === 'assert') refuse('^ $ \\b \\B cannot be repeated: put the repeat on a character or a group')
    const out: Node = { t: 'rep', x: atom, min: q[0], max: q[1] }
    // a lazy `?` only picks which match is found: accepted, ignored
    if (this.p[this.i] === '?') this.i++
    const n = this.p[this.i]
    if (n === '*' || n === '+' || n === '?' || (n === '{' && COUNT_FORM.test(this.p.slice(this.i)))) {
      refuse('a repeat cannot follow a repeat: remove the extra * + ? or {…}')
    }
    return out
  }

  /** [min, max] (max Infinity for open) or null when no quantifier starts here */
  private quantifier(): [number, number] | null {
    const c = this.p[this.i]
    if (c === '*') {
      this.i++
      return [0, Infinity]
    }
    if (c === '+') {
      this.i++
      return [1, Infinity]
    }
    if (c === '?') {
      this.i++
      return [0, 1]
    }
    if (c === '{') {
      const m = COUNT_FORM.exec(this.p.slice(this.i))
      if (!m) return null // not a count: the brace is a plain character (JavaScript reads it that way too)
      this.i += m[0].length
      return this.count(m)
    }
    return null
  }

  private count(m: RegExpExecArray): [number, number] {
    const bad = `repeat counts go up to ${REGEX_LIMITS.count} and are written with at most ${REGEX_LIMITS.countDigits} digits: use {1,${REGEX_LIMITS.count}}, or * and + for an open repeat`
    const lo = m[1]
    const hi = m[3]
    if (lo.length > REGEX_LIMITS.countDigits || (hi !== undefined && hi.length > REGEX_LIMITS.countDigits)) refuse(bad)
    const min = Number(lo)
    if (min > REGEX_LIMITS.count) refuse(bad)
    if (m[2] === undefined) return [min, min]
    if (hi === '') return [min, Infinity]
    const max = Number(hi)
    if (max > REGEX_LIMITS.count) refuse(bad)
    if (max < min) refuse(`the repeat {${lo},${hi}} runs backwards: write the smaller number first`)
    return [min, max]
  }

  private atom(depth: number): Node {
    const c = this.p[this.i]
    switch (c) {
      case '(':
        return this.group(depth)
      case '[':
        return this.klass()
      case '.':
        this.i++
        return { t: 'set', ranges: LINE_END, invert: true }
      case '^':
        this.i++
        return { t: 'assert', k: 'bol' }
      case '$':
        this.i++
        return { t: 'assert', k: 'eol' }
      case '\\':
        return this.escape()
      case '*':
      case '+':
      case '?':
        return refuse(`${c} has nothing in front of it to repeat: put a character or a group before it, or write \\${c} for the symbol`)
      case '{':
        if (COUNT_FORM.test(this.p.slice(this.i))) {
          return refuse('a repeat {…} has nothing in front of it to repeat: put a character or a group before it, or write \\{ for the symbol')
        }
        this.i++
        return { t: 'lit', c: 0x7b }
      default:
        this.i++
        return { t: 'lit', c: (c as string).charCodeAt(0) }
    }
  }

  private group(depth: number): Node {
    this.i++ // (
    if (this.p[this.i] === '?') {
      const n = this.p[this.i + 1]
      if (n === ':') {
        this.i += 2
      } else if (n === '<') {
        const after = this.p[this.i + 2]
        if (after === '=' || after === '!') {
          refuse('lookbehind (?<= (?<! is not supported: match the text itself, or use a plain word alert')
        }
        this.i += 2
        this.groupName()
      } else if (n === '=' || n === '!') {
        refuse('lookahead (?= (?! is not supported: match the text itself, or use a plain word alert')
      } else {
        refuse('this (? form is not supported: use ( ) or (?: ) for a group; the alert\'s case switch sets upper and lower case')
      }
    } else if (this.p[this.i] === '*' || this.p[this.i] === '+') {
      refuse('a group cannot start with * or +: put a character before it')
    }
    const inner = this.alternation(depth + 1)
    if (this.p[this.i] !== ')') refuse('a ( is never closed: add the ) or write \\( for the symbol')
    this.i++
    return inner
  }

  private groupName(): void {
    let name = ''
    while (this.i < this.p.length && this.p[this.i] !== '>') name += this.p[this.i++]
    if (this.p[this.i] !== '>') refuse('a group name (?<name> is never closed: add the >')
    this.i++
    if (!NAME_START.test(name[0] ?? '') || ![...name].every((ch) => NAME_REST.test(ch))) {
      refuse('a group name uses letters, digits and _ and starts with a letter: rename it, or use (?: ) with no name')
    }
    if (this.names.has(name)) refuse('two groups have the same name: rename one, or use (?: ) with no name')
    this.names.add(name)
  }

  /** after a backslash, at the escape letter: a single code unit, a set, or an assertion; `inClass` changes \b and \B */
  private escapeValue(inClass: boolean): { c: number } | { set: Range[] } | { assert: Assertion } {
    this.i++ // the backslash
    if (this.i >= this.p.length) return refuse('the pattern ends with a \\: remove it, or write \\\\ for a backslash')
    const e = this.p[this.i++]
    switch (e) {
      case 'd': return { set: DIGIT }
      case 'D': return { set: complement(DIGIT) }
      case 'w': return { set: WORD }
      case 'W': return { set: complement(WORD) }
      case 's': return { set: SPACE }
      case 'S': return { set: complement(SPACE) }
      case 'b':
      case 'B':
        if (inClass) {
          return refuse(`\\${e} inside [ ] is not a word edge: write the edge outside the brackets, or \\x08 for a backspace`)
        }
        return { assert: e === 'b' ? 'wordEdge' : 'notWordEdge' }
      case 't': return { c: 0x09 }
      case 'n': return { c: 0x0a }
      case 'r': return { c: 0x0d }
      case 'f': return { c: 0x0c }
      case 'v': return { c: 0x0b }
      case '0':
        if (/[0-9]/.test(this.p[this.i] ?? '')) return refuse('\\0 followed by a digit is an old octal escape: write \\x00 and the digit, or \\x then two hex digits')
        return { c: 0 }
      case 'x':
      case 'u': {
        const n = e === 'x' ? 2 : 4
        const h = this.p.slice(this.i, this.i + n)
        if (h.length !== n || !HEX.test(h)) {
          return refuse(e === 'x' ? '\\x needs exactly two hex digits (\\x41): write them, or remove the \\' : '\\u needs exactly four hex digits (\\u0041): write them, or remove the \\')
        }
        this.i += n
        return { c: Number.parseInt(h, 16) }
      }
      case 'p':
      case 'P':
        return refuse('\\p{…} classes are not supported: list the characters in a [ ] class, or use \\w \\d \\s')
      case 'k':
        return refuse('a back-reference \\k<name> is not supported: write the part out again')
      case 'c':
        return refuse('\\c is not supported: write the control character as \\xHH')
      default:
        if (e >= '1' && e <= '9') return refuse('a back-reference like \\1 is not supported: write the part out again')
        if (/[A-Za-z0-9_]/.test(e) || e.charCodeAt(0) > 0x7e) {
          return refuse(`\\${e} is not supported: use \\d \\w \\s \\b, \\t \\n \\r, \\xHH \\uHHHH, or a \\ before a symbol`)
        }
        return { c: e.charCodeAt(0) } // an escaped symbol is the symbol
    }
  }

  private escape(): Node {
    const v = this.escapeValue(false)
    if ('c' in v) return { t: 'lit', c: v.c }
    if ('assert' in v) return { t: 'assert', k: v.assert }
    return { t: 'set', ranges: v.set, invert: false }
  }

  private klass(): Node {
    this.i++ // [
    let invert = false
    if (this.p[this.i] === '^') {
      invert = true
      this.i++
    }
    const ranges: Range[] = []
    const atom = (): { c: number } | { set: Range[] } => {
      if (this.p[this.i] === '\\') {
        const v = this.escapeValue(true)
        if ('assert' in v) return refuse('an edge inside [ ] is not supported')
        return v
      }
      return { c: (this.p[this.i++] as string).charCodeAt(0) }
    }
    for (;;) {
      if (this.i >= this.p.length) return refuse('a [ is never closed: add the ] or write \\[ for the symbol')
      if (this.p[this.i] === ']') break
      const a = atom()
      if (this.p[this.i] === '-' && this.i + 1 < this.p.length && this.p[this.i + 1] !== ']') {
        this.i++
        const b = atom()
        if ('c' in a && 'c' in b) {
          if (a.c > b.c) refuse('a range in [ ] runs backwards: write the smaller character first')
          ranges.push([a.c, b.c])
        } else {
          // a class escape cannot start or end a range: the dash is a plain dash (JavaScript's own rule)
          for (const x of [a, b]) {
            if ('c' in x) ranges.push([x.c, x.c])
            else ranges.push(...x.set)
          }
          ranges.push([0x2d, 0x2d])
        }
      } else if ('c' in a) ranges.push([a.c, a.c])
      else ranges.push(...a.set)
    }
    this.i++ // ]
    return { t: 'set', ranges: mergeRanges(ranges), invert }
  }
}

// ─── size, before building ────────────────────────────────────────────────────

const SIZE_CAP = REGEX_LIMITS.ruleStates + 1

/** NFA states a node needs, saturating just above the cap so a nested count never builds a huge thing first */
function sizeOf(n: Node): number {
  const cap = (x: number) => Math.min(x, SIZE_CAP)
  switch (n.t) {
    case 'lit':
    case 'set':
    case 'assert':
    case 'empty':
      return 1
    case 'cat': {
      let s = 0
      for (const x of n.xs) {
        s = cap(s + sizeOf(x))
        if (s >= SIZE_CAP) break
      }
      return s
    }
    case 'alt': {
      let s = n.xs.length - 1
      for (const x of n.xs) {
        s = cap(s + sizeOf(x))
        if (s >= SIZE_CAP) break
      }
      return s
    }
    case 'rep': {
      const s = sizeOf(n.x)
      if (s >= SIZE_CAP) return SIZE_CAP
      if (n.max === 0) return 1
      if (n.max === Infinity) return cap(n.min === 0 ? s + 1 : n.min * s + 1)
      return cap(n.min * s + (n.max - n.min) * (s + 1))
    }
  }
}

// ─── NFA ──────────────────────────────────────────────────────────────────────

const K_LIT = 0
const K_LIT_FOLD = 1
const K_SET = 2
const K_SET_FOLD = 3
const K_SPLIT = 4
const K_ASSERT = 5
const K_NOP = 6
const K_MATCH = 7

const A_BOL = 0
const A_EOL = 1
const A_EDGE = 2
const A_NOT_EDGE = 3
const ASSERT_CODE: Record<Assertion, number> = { bol: A_BOL, eol: A_EOL, wordEdge: A_EDGE, notWordEdge: A_NOT_EDGE }

type Frag = { start: number, outs: number[] }

class Builder {
  kind: number[] = []
  out: number[] = []
  alt: number[] = []
  arg: number[] = []
  sets: CharSet[] = []
  constructor(private readonly fold: boolean) {}

  private state(kind: number, arg = 0): number {
    this.kind.push(kind)
    this.out.push(-1)
    this.alt.push(-1)
    this.arg.push(arg)
    return this.kind.length - 1
  }

  /** point every dangling arrow at a state; an arrow is (state << 1) | which-slot */
  private patch(outs: number[], to: number): void {
    for (const o of outs) {
      if (o & 1) this.alt[o >> 1] = to
      else this.out[o >> 1] = to
    }
  }

  /** one entry per set node: the copies of a counted repeat are the same node, so they share it */
  private readonly setOf = new Map<Range[], number>()

  private setIndex(ranges: Range[], invert: boolean): number {
    const known = this.setOf.get(ranges)
    if (known !== undefined) return known
    const flatRanges = flat(ranges)
    this.sets.push({ ranges: this.fold ? canonicalClosure(flatRanges) : flatRanges, invert })
    this.setOf.set(ranges, this.sets.length - 1)
    return this.sets.length - 1
  }

  build(n: Node): Frag {
    switch (n.t) {
      case 'lit': {
        const s = this.fold ? this.state(K_LIT_FOLD, canonOf(n.c)) : this.state(K_LIT, n.c)
        return { start: s, outs: [s << 1] }
      }
      case 'set': {
        const s = this.state(this.fold ? K_SET_FOLD : K_SET, this.setIndex(n.ranges, n.invert))
        return { start: s, outs: [s << 1] }
      }
      case 'assert': {
        const s = this.state(K_ASSERT, ASSERT_CODE[n.k])
        return { start: s, outs: [s << 1] }
      }
      case 'empty': {
        const s = this.state(K_NOP)
        return { start: s, outs: [s << 1] }
      }
      case 'cat': {
        let first: Frag | null = null
        let prev: Frag | null = null
        for (const x of n.xs) {
          const f = this.build(x)
          if (prev) this.patch(prev.outs, f.start)
          else first = f
          prev = f
        }
        return { start: (first as Frag).start, outs: (prev as Frag).outs }
      }
      case 'alt': {
        const frags = n.xs.map((x) => this.build(x))
        // a chain of splits: (a | (b | c)); k alternatives, k - 1 splits
        let head = frags[frags.length - 1].start
        for (let i = frags.length - 2; i >= 0; i--) {
          const s = this.state(K_SPLIT)
          this.out[s] = frags[i].start
          this.alt[s] = head
          head = s
        }
        return { start: head, outs: frags.flatMap((f) => f.outs) }
      }
      case 'rep':
        return this.repeat(n)
    }
  }

  private repeat(n: Extract<Node, { t: 'rep' }>): Frag {
    const { x, min, max } = n
    if (max === 0) return this.build({ t: 'empty' })
    const parts: Frag[] = []
    const link = (): Frag => {
      for (let i = 1; i < parts.length; i++) this.patch(parts[i - 1].outs, parts[i].start)
      return { start: parts[0].start, outs: parts[parts.length - 1].outs }
    }
    if (max === Infinity) {
      for (let i = 0; i < Math.max(min - 1, 0); i++) parts.push(this.build(x))
      const body = this.build(x)
      const s = this.state(K_SPLIT)
      this.patch(body.outs, s)
      this.out[s] = body.start
      if (min === 0) {
        // x*: the split is the way in; the exit hangs off its second arrow
        parts.push({ start: s, outs: [(s << 1) | 1] })
      } else {
        // x+: the body, then the split that loops back or leaves
        parts.push({ start: body.start, outs: [(s << 1) | 1] })
      }
      return link()
    }
    for (let i = 0; i < min; i++) parts.push(this.build(x))
    // x{0,k} is (x(x(x)?)?)? written out: each split either enters the next copy or leaves
    const exits: number[] = []
    let hook: number[] | null = null
    let first: number | null = null
    for (let i = 0; i < max - min; i++) {
      const body = this.build(x)
      const s = this.state(K_SPLIT)
      this.out[s] = body.start
      exits.push((s << 1) | 1)
      if (hook) this.patch(hook, s)
      else first = s
      hook = body.outs
    }
    if (first !== null) parts.push({ start: first, outs: [...exits, ...(hook as number[])] })
    return link()
  }

  finish(root: Frag, caseSensitive: boolean): CompiledRegex {
    const m = this.state(K_MATCH)
    this.patch(root.outs, m)
    return {
      states: this.kind.length,
      caseSensitive,
      kind: Uint8Array.from(this.kind),
      out: Int32Array.from(this.out),
      alt: Int32Array.from(this.alt),
      arg: Int32Array.from(this.arg),
      sets: this.sets,
      start: root.start,
    }
  }
}

let lastBuilt = 0

/** States the last compile built (0 when it refused before building): tests hold the size check to account. */
export function _lastBuildSizeForTests(): number {
  return lastBuilt
}

/** Compile a person's pattern, or say in a sentence why not. Never throws. */
export function compileUserRegex(pattern: string, caseSensitive: boolean): RegexResult {
  lastBuilt = 0
  try {
    if (typeof pattern !== 'string' || pattern.length === 0) return { ok: false, error: 'write a pattern' }
    if (pattern.length > REGEX_LIMITS.pattern) {
      return { ok: false, error: `a pattern is at most ${REGEX_LIMITS.pattern} characters: shorten it, or split it in two alerts` }
    }
    const tree = new Parser(pattern).parse()
    // + 1: the accepting state
    if (sizeOf(tree) + 1 > REGEX_LIMITS.ruleStates) {
      return { ok: false, error: `this pattern is too big (over ${REGEX_LIMITS.ruleStates} steps once its repeats are written out): shorten it or lower the repeat counts` }
    }
    const b = new Builder(!caseSensitive)
    const regex = b.finish(b.build(tree), caseSensitive)
    lastBuilt = regex.states
    if (regex.states > REGEX_LIMITS.ruleStates) {
      return { ok: false, error: `this pattern is too big (over ${REGEX_LIMITS.ruleStates} steps once its repeats are written out): shorten it or lower the repeat counts` }
    }
    return { ok: true, regex }
  } catch (e) {
    if (e instanceof Refused) return { ok: false, error: e.message }
    // not a refusal: a bug. A pattern the compiler could not handle is not run.
    return { ok: false, error: 'this pattern cannot be read: simplify it' }
  }
}

// ─── running ──────────────────────────────────────────────────────────────────

const isWordUnit = (c: number): boolean =>
  (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || c === 0x5f || (c >= 0x61 && c <= 0x7a)

/**
 * Does the line match, anywhere in it (what `re.test(line)` asks)? Only the first REGEX_LIMITS.line characters are
 * read: a match must end inside them, and what follows the cut is never matched (but `$` and a word edge are asked
 * of the real line, so the cut itself is neither).
 * `maxSteps` is the most state visits this call may spend (default: the most a run can ever need, so it is
 * never reached); when it is, `over` is true and nothing was decided.
 */
export function runUserRegex(re: CompiledRegex, text: string, maxSteps: number = Number.POSITIVE_INFINITY): RunResult {
  const line = text.length > REGEX_LIMITS.line ? text.slice(0, REGEX_LIMITS.line) : text
  const len = line.length
  // the cut is not the end of the text: an end anchor and a word edge are asked of the real line
  const whole = text.length
  const n = re.states
  const { kind, out, alt, arg, sets } = re
  // the marks of the set for this position and of the set for the next: a state is visited once per position
  let markCur = new Uint32Array(n)
  let markNext = new Uint32Array(n)
  let cur = new Int32Array(n)
  let next = new Int32Array(n)
  let curN = 0
  let nextN = 0
  // a state can be pushed once per arrow into it, before it is marked: two arrows a state at most
  const stack = new Int32Array(2 * n + 2)
  let steps = 0
  let matched = false
  let over = false

  // Add `s` and everything reachable without reading a character, at position `pos`, to one set.
  const add = (target: Int32Array, mark: Uint32Array, count: number, s0: number, pos: number): number => {
    const gen = pos + 1
    let sp = 0
    stack[sp++] = s0
    while (sp > 0) {
      const s = stack[--sp]
      if (mark[s] === gen) continue
      mark[s] = gen
      steps++
      switch (kind[s]) {
        case K_SPLIT:
          stack[sp++] = alt[s]
          stack[sp++] = out[s]
          break
        case K_NOP:
          stack[sp++] = out[s]
          break
        case K_ASSERT: {
          const a = arg[s]
          let ok: boolean
          if (a === A_BOL) ok = pos === 0
          else if (a === A_EOL) ok = pos === whole
          else {
            const before = pos > 0 && isWordUnit(line.charCodeAt(pos - 1))
            const after = pos < whole && isWordUnit(text.charCodeAt(pos))
            ok = a === A_EDGE ? before !== after : before === after
          }
          if (ok) stack[sp++] = out[s]
          break
        }
        case K_MATCH:
          matched = true
          return count
        default:
          target[count++] = s
      }
    }
    return count
  }

  for (let pos = 0; pos <= len; pos++) {
    // a match may begin anywhere: the start joins the set at every position
    curN = add(cur, markCur, curN, re.start, pos)
    if (matched) break
    if (steps > maxSteps) {
      over = true
      break
    }
    if (pos === len) break
    const c = line.charCodeAt(pos)
    const folded = re.caseSensitive ? c : canonOf(c)
    nextN = 0
    for (let i = 0; i < curN; i++) {
      const s = cur[i]
      let hit: boolean
      switch (kind[s]) {
        case K_LIT:
          hit = c === arg[s]
          break
        case K_LIT_FOLD:
          hit = folded === arg[s]
          break
        case K_SET: {
          const set = sets[arg[s]]
          hit = inRanges(set.ranges, c) !== set.invert
          break
        }
        default: {
          const set = sets[arg[s]]
          hit = inRanges(set.ranges, folded) !== set.invert
        }
      }
      if (hit) {
        nextN = add(next, markNext, nextN, out[s], pos + 1)
        if (matched) break
      }
    }
    if (matched) break
    if (steps > maxSteps) {
      over = true
      break
    }
    const t = cur
    cur = next
    next = t
    curN = nextN
    const m = markCur
    markCur = markNext
    markNext = m
  }
  return { matched, steps, over }
}

/** convenience for callers that only want the answer of an accepted pattern on a line */
export function testUserRegex(re: CompiledRegex, text: string): boolean {
  return runUserRegex(re, text).matched
}

/** Why the engine will not run this pattern, in the sentence that says what to change, or null when it will. */
export function userRegexProblem(pattern: string, caseSensitive: boolean): string | null {
  const r = compileUserRegex(pattern, caseSensitive)
  return r.ok ? null : r.error
}
