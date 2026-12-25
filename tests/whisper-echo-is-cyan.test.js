/**
 * The inline whisper row (a send echoed into the tab you sent from, or a whisper that came in) is cyan either way,
 * as on the site and in the desktop app: one whisper colour, direction told by the arrow ("name ► you:" /
 * "you ► name:"). Cut out of the real source: the row's colour is chosen in main-messages.js and its stylesheet.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../src/multichat/main-messages.js', import.meta.url), 'utf8')
const from = src.indexOf("m.type === 'inline-dm'")
const row = src.slice(from, src.indexOf('return div', from))

test('a sent whisper row and a received one share the cyan whisper accent', () => {
  expect(row).not.toContain('borderLeftColor') // cyan text only: no bar, border or outline
  expect(row).toContain('hs-whisper-word')
  expect(row).not.toMatch(/outgoing\s*\?\s*'var\(--hs-brand\)'/)
})

test('the arrow still says which way it went', () => {
  expect(row).toContain('hs-whisper-dir')
  expect(row).toContain('m.outgoing ? `${youTok} ${arrow} ${them}` : `${them} ${arrow} ${youTok}`')
})

test('the whispers tab draws the same big solid arrow, bold, never the thin one', () => {
  const tab = readFileSync(new URL('../src/multichat/whispers.js', import.meta.url), 'utf8')
  expect(tab).toContain('hs-whisper-arrow" style="color:${dirColor}">\\u25BA</span>')
  expect(tab).not.toContain('>→</span>')
  const css = readFileSync(new URL('../src/multichat/styles/02-tab-bar.css', import.meta.url), 'utf8')
  expect(css).toMatch(/\.hs-whisper-arrow \{\s*font-weight: 700;/)
})

test('a whisper in chat is the size of a chat line and follows the chat-size setting', () => {
  const css = readFileSync(new URL('../src/multichat/styles/02-tab-bar.css', import.meta.url), 'utf8')
  const rows = readFileSync(new URL('../src/multichat/styles/08-message-rows.css', import.meta.url), 'utf8')
  expect(rows).toMatch(
    /\.hs-mc-msg \{[^}]*font-size: var\(--hs-chat-font, 15px\) !important;[^}]*line-height: 20px !important;/,
  )
  expect(css).toContain(
    '.hs-mc-feed-inline.hs-mc-dm-inline { font-size: var(--hs-chat-font, 15px); line-height: 20px; }',
  )
  expect(row).toContain('hs-mc-feed-inline hs-mc-dm-inline')
})
