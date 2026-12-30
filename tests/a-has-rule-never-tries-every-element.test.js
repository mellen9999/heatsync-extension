import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * A `:has()` rule whose subject is a bare tag, `*` or an attribute, with no class or id anywhere
 * before it, is tried on EVERY element of EVERY page the overlay is on. The engine keeps each
 * element it tried on its :has() watch list, and from then on every row we draw, every emote
 * strip we swap, re-checks those elements (nightly 12-29: kick, 600 ms of style work a second,
 * typing 400 ms behind). A class or id on the subject, or on an ancestor (the engine rejects on
 * ancestor classes before it looks at :has), keeps it to the elements it is meant for.
 *
 * The overlay ships one stylesheet to twitch, kick and youtube, so a rule written for one host
 * costs the others too: name the host's body class in front of it.
 */

const STYLES = join(import.meta.dir, '..', 'src', 'multichat', 'styles')
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')

/** split on a character at bracket depth 0 */
function splitTop(s, ch) {
  const out = []
  let depth = 0
  let cur = ''
  for (const c of s) {
    if (c === '(' || c === '[') depth++
    if (c === ')' || c === ']') depth--
    if (c === ch && depth === 0) {
      out.push(cur)
      cur = ''
    } else cur += c
  }
  out.push(cur)
  return out
}

/** compounds of a selector: split on descendant / child / sibling combinators at depth 0 */
function compounds(sel) {
  const out = []
  let depth = 0
  let cur = ''
  for (const c of sel.trim()) {
    if (c === '(' || c === '[') depth++
    if (c === ')' || c === ']') depth--
    if (depth === 0 && (c === ' ' || c === '>' || c === '+' || c === '~')) {
      if (cur) out.push(cur)
      cur = ''
    } else cur += c
  }
  if (cur) out.push(cur)
  return out
}

/** the compound has a class or id of its own, outside any :not()/:is()/:has() argument */
function hasClassOrId(compound) {
  let depth = 0
  let flat = ''
  for (const c of compound) {
    if (c === '(') depth++
    else if (c === ')') depth--
    else if (depth === 0) flat += c
  }
  return /[.#][\w-]/.test(flat)
}

/** the compound without any :not()/:is()/:where() argument */
function flatten(compound) {
  let depth = 0
  let flat = ''
  for (const c of compound) {
    if (c === '(') depth++
    else if (c === ')') depth--
    else if (depth === 0) flat += c
  }
  return flat
}

/** every selector (one per comma part) of every rule, at-rule bodies included */
function selectors(css) {
  const out = []
  for (const m of stripComments(css).matchAll(/([^{}]+)\{/g)) {
    const head = m[1].trim()
    if (head.startsWith('@')) continue
    for (const s of splitTop(head, ',')) out.push(s.trim())
  }
  return out
}

describe(':has() rules stay on the elements they are written for', () => {
  const files = readdirSync(STYLES).filter((f) => f.endsWith('.css'))
  const bad = []
  const bare = []
  let seen = 0
  for (const f of files) {
    for (const sel of selectors(readFileSync(join(STYLES, f), 'utf8'))) {
      if (!sel.includes(':has(')) continue
      seen++
      const cs = compounds(sel)
      const subject = cs.findIndex((c) => c.includes(':has('))
      // the subject itself, or any compound before it (an ancestor the engine rejects on)
      const anchored = cs.slice(0, subject + 1).some(hasClassOrId)
      // body and html are one element each: trying :has() on them costs nothing
      const single = /^(body|html)\b/.test(cs[subject])
      if (!anchored && !single) bad.push(`${f}: ${sel.slice(0, 110)}`)
      // and the compound that HOLDS the :has() is the one the engine re-asks, for every element added under
      // it: a class or id on an ancestor spares the page, not every div below it (kick, 12-30: `main
      // div:has(> #injected-channel-player)` was re-asked of each div above the chat for every row: 400ms of
      // style a second). It needs a class, id or attribute of its own.
      // (a rule gated to twitch or youtube costs a kick page nothing: its body class, `.hs-native-hidden` and
      // twitch's callout nodes never exist there)
      const otherHost = /^body\.hs-platform-(twitch|yt)\b|\.hs-native-hidden|\[data-test-selector=/.test(sel)
      if (!single && !otherHost && !/[.#[][\w-]/.test(flatten(cs[subject].slice(0, cs[subject].indexOf(':has(')))))
        bare.push(`${f}: ${sel.slice(0, 110)}`)
    }
  }
  test('the stylesheets have :has() rules to check (the walk is not empty)', () => {
    expect(seen).toBeGreaterThan(30)
  })
  test('no :has() rule is tried on every element', () => {
    expect(bad).toEqual([])
  })
  test('the compound a :has() hangs on has a class, id or attribute of its own', () => {
    expect(bare).toEqual([])
  })
})
