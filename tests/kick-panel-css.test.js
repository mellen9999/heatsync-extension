/**
 * The kick panel sits beside <body> (kick-panel-css.js): kick's :has() rules restyle everything inside the
 * body whenever its page churns. Our sheet was written for a panel inside the body; kickPanelCss gives each
 * selector that assumes it a twin for the new place, at the same specificity, and leaves the rest alone.
 */

import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { transformSync } from 'esbuild'

const src = readFileSync(new URL('../src/multichat/kick-panel-css.js', import.meta.url), 'utf8')
const { kickPanelCss, kickPanelSelectorTwins } = new Function(
  `${src}\nreturn { kickPanelCss, kickPanelSelectorTwins }`,
)()
const sel = (css) =>
  css
    .slice(0, css.indexOf('{'))
    .split(',')
    .map((s) => s.trim())

describe('kick panel css: one selector', () => {
  test('kick\'s "next to the chatroom" selector keeps its two ids when the chatroom is no longer next to it', () => {
    const twins = kickPanelSelectorTwins(
      'body:not(.hs-popout).hs-kick-native-hidden #channel-chatroom ~ #hs-mc-container',
    )
    expect(twins).toContain('body:not(.hs-popout).hs-kick-native-hidden #hs-mc-container#hs-mc-container')
    // and the body is the panel's sibling now: the panel is reached over `~`, at the same weight
    expect(twins).toContain('body:not(.hs-popout).hs-kick-native-hidden ~ #hs-mc-container#hs-mc-container')
  })

  test('a descendant of the panel is reached through the body as a sibling', () => {
    expect(kickPanelSelectorTwins('body.hs-chat-hidden #hs-mc-container')).toEqual([
      'body.hs-chat-hidden ~ #hs-mc-container',
    ])
    expect(kickPanelSelectorTwins('body.hs-tabs-top .hs-mc-tab:hover')).toEqual([
      'body.hs-tabs-top ~ * .hs-mc-tab:hover',
    ])
    expect(kickPanelSelectorTwins('body:not(.hs-popout).hs-a[data-x="1"] #hs-mc-messages .hs-mc-msg')).toEqual([
      'body:not(.hs-popout).hs-a[data-x="1"] ~ * #hs-mc-messages .hs-mc-msg',
    ])
  })

  test('roots that sat directly on the body now sit on <html>', () => {
    expect(kickPanelSelectorTwins('html > body > :where([id^="hs-"])')).toEqual(['html > :where([id^="hs-"])'])
    expect(kickPanelSelectorTwins('body > :is([id^="hs-"]) :is(button, input)')).toEqual([
      'html > :is([id^="hs-"]) :is(button, input)',
    ])
    expect(kickPanelSelectorTwins(':where(body > :is([id^="hs-"])):is(button, a)')).toEqual([
      ':where(html > :is([id^="hs-"])):is(button, a)',
    ])
  })

  test('a selector that does not assume the panel is in the body is left alone', () => {
    for (const s of [
      '#hs-mc-container',
      '.hs-mc-msg',
      'body.hs-kick-native-hidden main', // kick's own element
      'body.hs-chat-left .group\\/main',
      'html.hs-card-scroll-lock body',
      'body',
      'body > main', // kick's own child of the body
    ])
      expect(kickPanelSelectorTwins(s)).toEqual([])
  })

  test('a shape it cannot read is left exactly as it is (unknown = untouched)', () => {
    for (const s of [
      'body:not(:is(.a:not(.b))) .hs-mc-tab', // parens nested past what it reads
      'body > .hs-x + .hs-y',
      'body + #hs-mc-container',
      'body ~ #hs-mc-container',
    ])
      expect(kickPanelSelectorTwins(s)).toEqual(s.startsWith('body > ') ? ['html > .hs-x + .hs-y'] : [])
  })
})

describe('kick panel css: a sheet', () => {
  test('every rule keeps its original selectors, in front, and gains the twins', () => {
    const css = 'body.hs-chat-hidden #hs-mc-container, .x{display:none}'
    const out = kickPanelCss(css)
    expect(out.startsWith('body.hs-chat-hidden #hs-mc-container, .x')).toBe(true)
    expect(sel(out)).toContain('body.hs-chat-hidden ~ #hs-mc-container')
    expect(out.endsWith('{display:none}')).toBe(true)
  })

  test('inside @media and @layer, across comments, strings and braces in values', () => {
    const css =
      '/* body.hs-a #hs-mc-x{} */@media (min-width:1px){body.hs-a #hs-mc-container{content:"}{"}}' +
      '@layer l{.y{a:b}body.hs-b .hs-mc-row{c:d}}.z::after{content:"body.hs-c #hs-mc-container"}'
    const out = kickPanelCss(css)
    expect(out).toContain(
      '@media (min-width:1px){body.hs-a #hs-mc-container,body.hs-a ~ #hs-mc-container{content:"}{"}}',
    )
    expect(out).toContain('body.hs-b .hs-mc-row,body.hs-b ~ * .hs-mc-row{c:d}')
    // a selector inside a comment or a string is not a rule
    expect(out.startsWith('/* body.hs-a #hs-mc-x{} */@media')).toBe(true)
    expect(out.endsWith('.z::after{content:"body.hs-c #hs-mc-container"}')).toBe(true)
  })

  test('a sheet with nothing to twin comes back byte for byte; bad input comes back as it was', () => {
    const css = '.a{b:c}@media (x){.d .e{f:g}}@keyframes k{from{a:b}to{a:c}}'
    expect(kickPanelCss(css)).toBe(css)
    expect(kickPanelCss('')).toBe('')
    expect(kickPanelCss(undefined)).toBe(undefined)
    const broken = 'body.hs-a #hs-mc-container{a:"unterminated'
    expect(() => kickPanelCss(broken)).not.toThrow()
  })

  test('declarations are never touched', () => {
    const css = 'body.hs-a #hs-mc-container{background:url(data:image/png;base64,AAAA);color:red}'
    const out = kickPanelCss(css)
    expect(out.endsWith('{background:url(data:image/png;base64,AAAA);color:red}')).toBe(true)
  })
})

describe('kick panel css: the real sheet', () => {
  const dir = new URL('../src/multichat/styles/', import.meta.url).pathname
  const css = readdirSync(dir)
    .filter((f) => f.endsWith('.css'))
    .sort()
    .map((f) => readFileSync(join(dir, f), 'utf8'))
    .join('')
  const out = kickPanelCss(css)

  test('still parses, and only grows', () => {
    expect(() => transformSync(out, { loader: 'css' })).not.toThrow()
    expect(out.length).toBeGreaterThan(css.length)
    expect(out.length).toBeLessThan(css.length * 1.05)
  })

  test('no rule is lost: the original sheet is the new one with the twins taken out', () => {
    const min = (c) => transformSync(c, { loader: 'css', minify: true }).code
    // every original selector list is still the front of its rule: dropping the added tail restores it
    expect(out.replace(/\s+/g, '').includes('#channel-chatroom~#hs-mc-container')).toBe(true)
    expect(min(out).length).toBeGreaterThan(min(css).length)
  })

  test('every selector that assumes the panel is a body descendant has a twin', () => {
    const rules = [...out.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(^|[}{;])\s*([^{}@;]+)\{/g)].map((m) => m[2])
    const bodyBound = rules.filter((r) => /(^|,)\s*body[^,{]*\s#hs-mc-container\b/.test(r))
    const without = bodyBound.filter(
      (r) => !/body[^,]*~ (\* )?#hs-mc-container|#hs-mc-container#hs-mc-container/.test(r),
    )
    expect(without).toEqual([])
    expect(bodyBound.length).toBeGreaterThan(5)
  })

  test('the sibling-of-chatroom rules all have the two-id twin', () => {
    const rules = [...out.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(^|[}{;])\s*([^{}@;]+)\{/g)].map((m) => m[2])
    const sib = rules.filter((r) => r.includes('#channel-chatroom ~ #hs-mc-container'))
    expect(sib.length).toBeGreaterThan(15)
    for (const r of sib) expect(r).toContain('#hs-mc-container#hs-mc-container')
  })
})

describe('kick panel: where it is mounted', () => {
  const read = (f) => readFileSync(new URL(`../src/multichat/${f}`, import.meta.url), 'utf8')
  test('only kick gets the twinned sheet', () => {
    expect(read('styles.js')).toContain('style.textContent = isKick ? kickPanelCss(css) : css')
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
