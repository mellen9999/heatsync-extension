// "pepepls 🌇 raintime fog0": a zero-width stack whose base is a unicode emoji sat LOWER on the line than
// the username and the pepepls emote. A stack is an inline-flex box that the row lifts by a length computed
// from "its bottom edge is its baseline" (a picture has no baseline, so the browser rests it on its bottom
// edge). An emoji base is TEXT: the stack took the glyph's own baseline instead, a third of an em above
// the box's bottom, and the whole stack dropped by the difference. The stack now has no baseline of its
// own (layout containment), so the bottom edge is the baseline whatever the base is.
// Measured in a real browser on 12-21 (main: the stack 8px low, 14px on a big line; fixed: stack, name and
// pepepls on one centre); this guard keeps the markup the same for both bases and the rule in place.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { t } from './t-stub.js'

// carved, not imported: this file must not run emotes.js's top level under its own globals
const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'emotes.js'), 'utf8')
const start = SRC.indexOf('function renderEmoteStack(')
const end = SRC.indexOf('export {')
if (start === -1 || end === -1 || end <= start) throw new Error('renderEmoteStack carve markers not found')
const render = new Function('_hsEmoteBoxW', 'hsXButtonHtml', 't', `${SRC.slice(start, end)}; return renderEmoteStack`)(
  new Map([['u', 32]]),
  (cls) => `<button class="hs-x ${cls}"></button>`,
  t,
)
const wrap = (url, over = '') =>
  `<span class="hs-mc-emote-wrapper" data-emote-url="${url}"><img src="${url}" class="hs-mc-emote${over}"></span>`
const stackOf = (base) => {
  const doc = new Window().document
  doc.body.innerHTML = render({
    base,
    overlays: [wrap('u', ' hs-mc-overlay-emote'), wrap('u', ' hs-mc-overlay-emote')],
  })
  return doc.body.querySelector('.hs-mc-emote-stack')
}

describe('a stack on an emoji is the stack an emote makes', () => {
  const onImage = stackOf(wrap('u'))
  const onEmoji = stackOf('<span class="hs-mc-emoji">🌇</span>')

  test('both bases stack', () => {
    expect(onImage).not.toBeNull()
    expect(onEmoji).not.toBeNull()
  })

  test('the stack element carries the same class and inline style', () => {
    expect(onEmoji.className).toBe(onImage.className)
    expect(onEmoji.getAttribute('style')).toBe(onImage.getAttribute('style'))
  })

  test('the stack holds one grid, the base first, every overlay after, nothing styled inline on the emoji', () => {
    const kids = (s) => [...s.querySelector('.hs-mc-emote-stack-emotes').children].map((c) => c.className.split(' ')[0])
    expect(kids(onEmoji)).toEqual(['hs-mc-emoji', 'hs-mc-emote-wrapper', 'hs-mc-emote-wrapper'])
    expect(kids(onImage)).toEqual(['hs-mc-emote-wrapper', 'hs-mc-emote-wrapper', 'hs-mc-emote-wrapper'])
    expect(onEmoji.querySelector('.hs-mc-emoji').getAttribute('style')).toBeNull()
  })
})

describe('the stack has no baseline of its own, so its bottom edge is the baseline for any base', () => {
  const CSS = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles', '10-emotes.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  )
  const ruleFor = (selector) => {
    const i = CSS.indexOf(`${selector} {`)
    if (i === -1) throw new Error(`rule not found: ${selector}`)
    return CSS.slice(i, CSS.indexOf('}', i))
  }
  test('.hs-mc-emote-stack is layout-contained', () => {
    expect(CSS).toMatch(/\.hs-mc-emote-stack \{[^}]*display:\s*inline-flex[^}]*contain:\s*layout/)
  })
  test('the lift stays one whole-pixel length for every stack', () => {
    expect(ruleFor('.hs-mc-msg .hs-mc-emote-stack')).toMatch(/vertical-align:\s*round\(nearest,/)
  })
})
