/**
 * Your own slash commands: `/gg` → `good game {1}`. The one rule for names, sizes and expansion on
 * the site, the same rules as the desktop app (heatsync-chat src/model/usercmd.rs). Pure text in,
 * text out: an expansion is plain text handed to the normal send path, never html, never run.
 *
 * Placeholders: {1} {2} … the typed words, {1+} the rest from the nth word on, {input} everything
 * after the command, {channel} this tab's channel, {user} your own name. One pass over the template:
 * what a placeholder puts in is never read for placeholders again, and an unknown {thing} stays.
 */
export const MAX_CMDS = 200
export const MAX_NAME = 32
/** a chat line's cap (twitch's): a longer result is refused, never cut */
export const MAX_EXP = 500
/** the one name rule: 1-32 of a-z 0-9 _ - (typed case is folded) */
export const NAME_RE = /^[a-z0-9_-]{1,32}$/

export type Commands = Record<string, string>
export type Fail = 'name' | 'text' | 'full' | 'missing' | 'result' | 'loop'

/** `/Gg` or `gg` → `gg`, or null when it is not a valid name */
export function cmdName(s: string): string | null {
  const n = (s.startsWith('/') ? s.slice(1) : s).toLowerCase()
  return NAME_RE.test(n) ? n : null
}

/** one line of text: control characters become spaces, trimmed */
export function cleanText(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
}

/** a name and its text as they would be kept, or why not */
export function makeEntry(name: string, text: string): { name: string; text: string } | { fail: 'name' | 'text' } {
  const n = cmdName(name.trim())
  if (!n) return { fail: 'name' }
  const t = cleanText(text)
  if (!t || [...t].length > MAX_EXP) return { fail: 'text' }
  return { name: n, text: t }
}

/** is this a whole, safe list: the shape the setting may hold */
export function validCommands(v: unknown): v is Commands {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const keys = Object.keys(v)
  if (keys.length > MAX_CMDS) return false
  return keys.every((k) => {
    const t = (v as Record<string, unknown>)[k]
    return NAME_RE.test(k) && typeof t === 'string' && t.length > 0 && [...t].length <= MAX_EXP
  })
}

/** the list with one command added or changed, or why not (a change to a name you have is fine at the cap) */
export function withCommand(list: Commands, name: string, text: string): { list: Commands } | { fail: 'name' | 'text' | 'full' } {
  const e = makeEntry(name, text)
  if ('fail' in e) return e
  if (!(e.name in list) && Object.keys(list).length >= MAX_CMDS) return { fail: 'full' }
  return { list: { ...list, [e.name]: e.text } }
}

export function withoutCommand(list: Commands, name: string): Commands {
  const n = cmdName(name)
  if (!n || !(n in list)) return list
  const rest = { ...list }
  delete rest[n]
  return rest
}

/** `/gg  hi there` → { name: 'gg', rest: 'hi there' }; null when the line is not `/name…` with a valid name */
export function splitCommand(line: string): { name: string; rest: string } | null {
  const m = /^\s*\/(\S*)(?:\s+([\s\S]*))?$/.exec(line)
  if (!m) return null
  const name = cmdName(m[1])
  return name ? { name, rest: (m[2] ?? '').trim() } : null
}

function words(input: string): Array<[number, string]> {
  return [...input.matchAll(/\S+/g)].map((m) => [m.index ?? 0, m[0]])
}

/** the text of `template` for what was typed after the command, or 'missing' / 'result' */
export function expandTemplate(template: string, input: string, ctx: { channel: string; user: string | null }): { text: string } | { fail: 'missing' | 'result' } {
  const ws = words(input)
  let out = ''
  let rest = template
  for (;;) {
    const open = rest.indexOf('{')
    if (open < 0) break
    out += rest.slice(0, open)
    const after = rest.slice(open + 1)
    const close = after.indexOf('}')
    if (close < 0 || close > 8) { out += '{'; rest = after; continue }
    const key = after.slice(0, close)
    const plus = key.endsWith('+')
    const num = plus ? key.slice(0, -1) : key
    const n = /^\d{1,3}$/.test(num) && Number(num) >= 1 ? Number(num) : null
    let value: string | null = null
    if (key === 'input') { if (!input) return { fail: 'missing' }; value = input }
    else if (key === 'channel') { if (!ctx.channel) return { fail: 'missing' }; value = ctx.channel }
    else if (key === 'user') { if (!ctx.user) return { fail: 'missing' }; value = ctx.user }
    else if (n !== null) {
      const w = ws[n - 1]
      if (!w) return { fail: 'missing' }
      value = plus ? input.slice(w[0]) : w[1]
    }
    out += value ?? `{${key}}`
    rest = after.slice(close + 1)
  }
  out = (out + rest).trim()
  if (!out || [...out].length > MAX_EXP) return { fail: 'result' }
  return { text: out }
}

/**
 * What a typed line becomes when it is one of your commands: the text to send, a reason it cannot
 * be, or null when it is not one of yours. A built-in's name always wins (`isBuiltin`), and an
 * expansion that starts another of your commands is refused, so nothing can loop.
 */
export function resolveUserCommand(
  line: string,
  list: Commands,
  ctx: { channel: string; user: string | null },
  isBuiltin: (name: string) => boolean,
): { text: string } | { fail: Fail; name: string } | null {
  const s = splitCommand(line)
  if (!s || !Object.hasOwn(list, s.name) || isBuiltin(s.name)) return null
  const r = expandTemplate(list[s.name], s.rest, ctx)
  if ('fail' in r) return { fail: r.fail, name: s.name }
  const again = splitCommand(r.text)
  if (again && Object.hasOwn(list, again.name) && !isBuiltin(again.name)) return { fail: 'loop', name: s.name }
  return r
}
