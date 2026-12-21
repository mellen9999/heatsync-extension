// "pepepls 🌇 raintime fog0": a zero-width stack whose base is a unicode emoji sat LOWER on the line than
// the username and the pepepls emote. A stack is an inline-flex box that the row lifts by a length computed
// from "its bottom edge is its baseline" (a picture has no baseline, so the browser rests it on its bottom
// edge). An emoji base is TEXT: the stack took the glyph's own baseline instead, a third of an em above
// the box's bottom, and the whole stack dropped by the difference. The stack now has no baseline of its
// own (layout containment), so the bottom edge is the baseline whatever the base is.
// The real-browser measure is scripts/render-emote-centre.ts ("stack on an emoji"); this guard keeps the
// markup the same for both bases and the rule in place.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import * as mods from '../src/lib/modifiers.js'
import { escapeHtml, unescapeHtml } from '../src/lib/utils.js'
import './emote-rungs-globals.js'

Object.assign(globalThis, mods)
globalThis.escapeHtml = escapeHtml
globalThis.unescapeHtml = unescapeHtml
globalThis.cleanup = { setIntervalIfVisible: () => {}, persistInterval: () => {} }
globalThis.HS_MOD_C_HEX_RE = /^c!#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
globalThis.currentTab = 'chan-a'
globalThis.getCurrentChannel = () => 'chan-a'
globalThis.getLiveChannel = () => 'chan-a'
globalThis.linksEnabled = false
globalThis.getSetting = () => undefined
globalThis.t = (k) => k
globalThis.hsXButtonHtml = () => ''
globalThis.hsModClassify = mods.hsModClassify
globalThis.hsModSide = mods.hsModSide

const { processEmotes, channelEmoteCaches } = await import('../src/multichat/emotes.js')

const CH = 'chan-emoji-stack'
const img = {
  url: 'https://cdn.7tv.app/emote/x/1x.webp',
  source: '7tv',
  state: 'channel',
  animated: false,
  width: 32,
  height: 32,
}
const draw = (text) => {
  channelEmoteCaches[CH] = new Map([
    ['Pepepls', { ...img, zeroWidth: false }],
    ['Raintime', { ...img, zeroWidth: true }],
    ['fog0', { ...img, zeroWidth: true }],
  ])
  globalThis.EMOJI_BY_NAME = new Map([['sunset', { emoji: '🌇' }]])
  try {
    const html = processEmotes(escapeHtml(text), CH, null, null, null, true, null, null, 'twitch', {
      read: [],
      big: false,
      yt: null,
    })
    const doc = new Window().document
    doc.body.innerHTML = html
    return doc.body
  } finally {
    delete channelEmoteCaches[CH]
    delete globalThis.EMOJI_BY_NAME
  }
}
const stackOf = (body) => body.querySelector('.hs-mc-emote-stack')

describe('a stack on an emoji is the stack an emote makes', () => {
  const onImage = stackOf(draw('Pepepls Raintime fog0'))
  const onEmoji = stackOf(draw('Pepepls 🌇 Raintime fog0'))

  test('both lines stack', () => {
    expect(onImage).not.toBeNull()
    expect(onEmoji).not.toBeNull()
  })

  test('the stack element carries the same class and inline style', () => {
    expect(onEmoji.className).toBe(onImage.className)
    expect(onEmoji.getAttribute('style')).toBe(onImage.getAttribute('style'))
  })

  test('the stack holds the same box inside: one grid, the base first, every overlay after', () => {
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
