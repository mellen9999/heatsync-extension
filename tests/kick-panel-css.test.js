/**
 * The kick panel sits beside <body> (scripts/kick-panel-css.js): kick's :has() rules restyle everything inside
 * the body whenever its page churns. Our sheet was written for a panel inside the body; build.js gives each
 * selector that assumes it a guarded twin for the new place, at the same specificity, in the same rule.
 * This file is the drift gate: a rule added next month that leans on <body> and has no twin fails here (and
 * fails the build), with the selector printed.
 */

import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { transformSync } from 'esbuild'
import { KICK_GUARD, kickPanelCss, kickPanelDepends, kickPanelSelectorTwins } from '../scripts/kick-panel-css.js'

const G = KICK_GUARD
const sel = (css) =>
  css
    .slice(0, css.indexOf('{'))
    .split(',')
    .map((s) => s.trim())
/** [ids, classes/attrs/pseudo-classes, types] — :where counts 0, :is/:not/:has count their heaviest argument */
function spec(selector) {
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
  const max = (a, b) => ((a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) >= 0 ? a : b)
  let total = [0, 0, 0]
  let rest = selector
  for (;;) {
    const m = /:(where|is|not|has|matches)\(/.exec(rest)
    if (!m) break
    let depth = 1
    let i = m.index + m[0].length
    const from = i
    while (i < rest.length && depth) {
      if (rest[i] === '(') depth++
      else if (rest[i] === ')') depth--
      i++
    }
    const inner = rest.slice(from, i - 1)
    if (m[1] !== 'where') {
      let best = [0, 0, 0]
      let cur = ''
      let d = 0
      const flush = () => {
        best = max(best, spec(cur))
        cur = ''
      }
      for (const ch of inner) {
        if (ch === '(') d++
        if (ch === ')') d--
        if (ch === ',' && d === 0) flush()
        else cur += ch
      }
      flush()
      total = add(total, best)
    }
    rest = rest.slice(0, m.index) + rest.slice(i)
  }
  total = add(total, [(rest.match(/#[\w-]+/g) || []).length, 0, 0])
  total = add(total, [0, (rest.match(/\.[\w-]+|\[[^\]]*\]|(?<!:):[\w-]+/g) || []).length, 0])
  const types = rest
    .replace(/\[[^\]]*\]/g, '')
    .split(/[\s>+~]+/)
    .filter((t) => /^[a-z][\w-]*/i.test(t) && !t.startsWith('*')).length
  return add(total, [0, 0, types])
}
const topSplit = (list) => {
  const out = []
  let d = 0
  let cur = ''
  for (const ch of list) {
    if ('(['.includes(ch)) d++
    if (')]'.includes(ch)) d--
    if (ch === ',' && d === 0) {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out
}
const preludes = (css) =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(^|[}{;])\s*([^{}@;]+)\{/g)].map((m) => m[2])

describe('kick panel css: one selector', () => {
  test('kick\'s "next to the chatroom" selector keeps its two ids when the chatroom is no longer next to it', () => {
    const twins = kickPanelSelectorTwins(
      'body:not(.hs-popout).hs-kick-native-hidden #channel-chatroom ~ #hs-mc-container',
    )
    expect(twins).toContain(`${G} body:not(.hs-popout).hs-kick-native-hidden #hs-mc-container#hs-mc-container`)
    // and the body is the panel's sibling now: the panel is reached over `~`, at the same weight
    expect(twins).toContain(`${G} body:not(.hs-popout).hs-kick-native-hidden ~ #hs-mc-container#hs-mc-container`)
  })

  test('a descendant of the panel is reached through the body as a sibling', () => {
    expect(kickPanelSelectorTwins('body.hs-chat-hidden #hs-mc-container')).toEqual([
      `${G} body.hs-chat-hidden ~ #hs-mc-container`,
    ])
    expect(kickPanelSelectorTwins('body.hs-tabs-top .hs-mc-tab:hover')).toEqual([
      `${G} body.hs-tabs-top ~ * .hs-mc-tab:hover`,
    ])
    expect(kickPanelSelectorTwins('body:not(.hs-popout).hs-a[data-x="1"] #hs-mc-messages .hs-mc-msg')).toEqual([
      `${G} body:not(.hs-popout).hs-a[data-x="1"] ~ * #hs-mc-messages .hs-mc-msg`,
    ])
  })

  test('roots that sat directly on the body now sit on <html>', () => {
    const h = 'html:where([data-hs-host="kick"])'
    expect(kickPanelSelectorTwins('html > body > :where([id^="hs-"])')).toEqual([`${h}:is(html) > :where([id^="hs-"])`])
    expect(kickPanelSelectorTwins('body > :is([id^="hs-"]) :is(button, input)')).toEqual([
      `${h} > :is([id^="hs-"]) :is(button, input)`,
    ])
  })

  test('every twin is behind the kick guard, so twitch and youtube are not touched', () => {
    for (const s of [
      'body.hs-chat-hidden #hs-mc-container',
      'body.hs-x #channel-chatroom ~ #hs-mc-container',
      'body > :is([id^="hs-"]) a',
    ])
      for (const t of kickPanelSelectorTwins(s))
        expect(t.startsWith(G) || t.startsWith('html:where([data-hs-host="kick"])')).toBe(true)
  })

  test('a selector that does not assume the panel is in the body needs no twin', () => {
    for (const s of [
      '#hs-mc-container',
      '.hs-mc-msg',
      'body.hs-kick-native-hidden main', // kick's own element
      'body.hs-chat-left .group\\/main',
      'html.hs-card-scroll-lock body',
      'body',
      'body > main', // kick's own child of the body
      '[id^="hs-"]:not(html):not(body):not(.hs-native-hidden)',
    ]) {
      expect(kickPanelSelectorTwins(s)).toEqual([])
      expect(kickPanelDepends(s)).toBe(false)
    }
  })

  test('a shape it cannot read: untouched in a sheet, a loud error in strict (the build)', () => {
    for (const s of [
      'body:not(:is(.a:not(.b))) .hs-mc-tab', // parens nested past what it reads
      'body + #hs-mc-container',
      'body ~ #hs-mc-container',
    ]) {
      expect(kickPanelSelectorTwins(s)).toEqual([])
      expect(kickPanelDepends(s)).toBe(true)
      expect(kickPanelCss(`${s}{a:b}`)).toBe(`${s}{a:b}`)
      expect(() => kickPanelCss(`.ok{a:b}${s}{a:b}`, { strict: true })).toThrow(s)
    }
  })

  test('every twin weighs what its original weighs', () => {
    for (const s of [
      'body.hs-a #hs-mc-container',
      'body:not(.hs-popout).hs-a #channel-chatroom ~ #hs-mc-container',
      'body.hs-tabs-top .hs-mc-tab:hover',
      'body.hs-x > #hs-mc-container',
      'html > body > :where([id^="hs-"]) a',
      'body > :is([id^="hs-"]) a',
    ])
      for (const t of kickPanelSelectorTwins(s)) expect(spec(t)).toEqual(spec(s))
  })
})

describe('kick panel css: a sheet', () => {
  test('every rule keeps its original selectors, in front, and gains the twins in the same rule', () => {
    const css = 'body.hs-chat-hidden #hs-mc-container, .x{display:none}'
    const out = kickPanelCss(css)
    expect(out.startsWith('body.hs-chat-hidden #hs-mc-container, .x')).toBe(true)
    expect(sel(out)).toContain(`${G} body.hs-chat-hidden ~ #hs-mc-container`)
    expect(out.endsWith('{display:none}')).toBe(true)
  })

  test('inside @media and @layer, across comments, strings and braces in values', () => {
    const css =
      '/* body.hs-a #hs-mc-x{} */@media (min-width:1px){body.hs-a #hs-mc-container{content:"}{"}}' +
      '@layer l{.y{a:b}body.hs-b .hs-mc-row{c:d}}.z::after{content:"body.hs-c #hs-mc-container"}'
    const out = kickPanelCss(css, { strict: true })
    expect(out).toContain(
      `@media (min-width:1px){body.hs-a #hs-mc-container,${G} body.hs-a ~ #hs-mc-container{content:"}{"}}`,
    )
    expect(out).toContain(`body.hs-b .hs-mc-row,${G} body.hs-b ~ * .hs-mc-row{c:d}`)
    // a selector inside a comment or a string is not a rule
    expect(out.startsWith('/* body.hs-a #hs-mc-x{} */@media')).toBe(true)
    expect(out.endsWith('.z::after{content:"body.hs-c #hs-mc-container"}')).toBe(true)
  })

  test('a sheet with nothing to twin comes back byte for byte; bad input never throws', () => {
    const css = '.a{b:c}@media (x){.d .e{f:g}}@keyframes k{from{a:b}to{a:c}}'
    expect(kickPanelCss(css, { strict: true })).toBe(css)
    expect(kickPanelCss('')).toBe('')
    expect(kickPanelCss(undefined)).toBe(undefined)
    for (const broken of [
      'body.hs-a #hs-mc-container{a:"unterminated',
      '/* open',
      'body.hs-a #hs-mc-container{',
      '}}}{{{',
    ])
      expect(() => kickPanelCss(broken)).not.toThrow()
  })

  test('declarations are never touched', () => {
    const css = 'body.hs-a #hs-mc-container{background:url(data:image/png;base64,AAAA);color:red}'
    expect(kickPanelCss(css).endsWith('{background:url(data:image/png;base64,AAAA);color:red}')).toBe(true)
  })
})

describe('kick panel css: the real sheet (drift gate)', () => {
  const dir = new URL('../src/multichat/styles/', import.meta.url).pathname
  const css = readdirSync(dir)
    .filter((f) => f.endsWith('.css'))
    .sort()
    .map((f) => readFileSync(join(dir, f), 'utf8'))
    .join('')

  test('every selector that leans on <body> has a twin: a new one without it fails here, named', () => {
    // throws "kick-panel-css: N selector(s) need the panel inside <body> and have no twin: …" listing them
    expect(() => kickPanelCss(css, { strict: true })).not.toThrow()
  })

  const out = kickPanelCss(css, { strict: true })

  test('an independent scan agrees: every `body … #hs-mc-container` and chatroom-sibling rule has its twin', () => {
    // not kickPanelDepends: a plain regex over the built output, so a bug in the pass cannot hide itself
    const lists = preludes(out).map((r) => topSplit(r).map((x) => x.trim()))
    let checked = 0
    for (const list of lists) {
      const needs = list.filter(
        (x) =>
          !x.startsWith(G) &&
          (/(^|\s)body[^,{]*\s#hs-mc-container/.test(x) || x.includes('#channel-chatroom ~ #hs-mc-container')),
      )
      if (!needs.length) continue
      checked++
      expect(list.some((x) => x.startsWith(G) || x.startsWith('html:where('))).toBe(true)
    }
    expect(checked).toBeGreaterThan(30)
  })

  test('same declarations, same specificity: each twin sits in its original rule and weighs what one original weighs', () => {
    let pairs = 0
    for (const list of preludes(out).map((r) => topSplit(r).map((x) => x.trim()))) {
      const twins = list.filter((x) => x.startsWith(G) || x.startsWith('html:where([data-hs-host="kick"])'))
      if (!twins.length) continue
      const orig = list.filter((x) => !twins.includes(x)).map((x) => spec(x).join())
      expect(orig.length).toBeGreaterThan(0)
      for (const t of twins) {
        pairs++
        const w = spec(t.replace(G, '').replace(':where([data-hs-host="kick"])', '').trim()).join()
        if (!orig.includes(w)) throw new Error(`twin weighs ${w}, originals weigh ${orig.join(' | ')}: ${t}`)
      }
    }
    expect(pairs).toBeGreaterThan(50)
  })

  test('still parses, only grows, and the original sheet is intact in front of every twin', () => {
    expect(() => transformSync(out, { loader: 'css' })).not.toThrow()
    expect(out.length).toBeGreaterThan(css.length)
    expect(out.length).toBeLessThan(css.length * 1.05)
    // taking the twins back out of every rule gives the source sheet's selectors again, rule for rule
    const a = preludes(css)
    const b = preludes(out)
    expect(b.length).toBe(a.length)
    const norm = (x) => x.replace(/\s+/g, '')
    for (let k = 0; k < a.length; k++) {
      const kept = topSplit(b[k]).filter((x) => !x.trim().startsWith(G) && !x.trim().startsWith('html:where('))
      expect(norm(kept.join(','))).toBe(norm(a[k]))
    }
  })
})

describe('kick panel: where it is mounted', () => {
  const read = (f) => readFileSync(new URL(`../src/multichat/${f}`, import.meta.url), 'utf8')
  test('the mark the twins hang on is set on kick, and only there', () => {
    expect(read('styles.js')).toContain("if (isKick) document.documentElement.setAttribute('data-hs-host', 'kick')")
  })
  test('on a channel page and off one, the kick panel is mounted beside <body>', () => {
    const tabs = read('main-tabs.js')
    const kick = tabs.slice(tabs.indexOf('} else if (isKick) {'), tabs.indexOf('// Twitch: prefer'))
    expect(kick.match(/parent = document\.documentElement/g)?.length).toBe(2)
    expect(kick).not.toContain('chatRoom.after(container)')
  })
  test("a nav never pulls it back into kick's tree", () => {
    const host = read('kick-host.js')
    expect(host).not.toContain('chatRoom.after(c)')
    expect(host).not.toContain('room.after(c)')
    expect(read('main.js')).toContain('container.parentElement === document.documentElement')
  })
})
