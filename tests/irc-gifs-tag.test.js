/**
 * The IRC `gifs` tag turns a gif-keyboard line into a gif, on both irc parsers.
 *
 * Twitch IRC reference: gifs=`<start>-<end>|<gifID>|<gifURL>`, comma separated
 * (the change-log calls it `gif`; real lines say `gifs`). This line was captured
 * live on 2026-12-08 over an anonymous read-only socket: end is inclusive, and
 * the text is only the caption.
 */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import { chatGifsSource, GIFS_GLOBAL } from '../scripts/lib/chat-gifs-bundle.mjs'
import { parseIrcLine } from '../src/multichat/irc.js'
import { bgSource } from './bg-src.js'

const ROOT = join(import.meta.dir, '..')
const hsChatGifs = new Function(`${chatGifsSource(ROOT)}\nreturn ${GIFS_GLOBAL}`)()

const URL1 = 'https://media4.giphy.com/media/laZIDKBrsr3kc1Po9o/giphy.gif'
const CAPTION = '[Angry Music Video GIF by Korn]'
const line = (
  gifs = `0-30|laZIDKBrsr3kc1Po9o|${URL1}?cid=095d7a5d03mx6i1qlweo7dvjzvq33l14ud6p93knl9vxd0wv&ep=v1_gifs_search`,
) =>
  `@badge-info=;badges=;color=#008000;display-name=0R4C73;emotes=;first-msg=0;flags=;${gifs ? `gifs=${gifs};` : ''}id=ecb92c46;mod=0;room-id=207813352;tmi-sent-ts=1796788183041;user-id=706063343 :0r4c73!0r4c73@0r4c73.tmi.twitch.tv PRIVMSG #hasanabi :${CAPTION}`

// the background parser, carved out of the real source
const src = bgSource()
const carve = (name) => {
  const s = src.indexOf(`function ${name}(`)
  if (s === -1) throw new Error(`"${name}" not found`)
  return src.slice(s, src.indexOf('\n}\n', s) + 3)
}
const bgGifs = new Function(`${carve('bgIrcTagUnescape')}\n${carve('bgIrcGifsFromTag')}\nreturn bgIrcGifsFromTag`)()

beforeEach(() => {
  globalThis.sanitizeColor = (c) => c || '#fff'
  globalThis.t = (key) => key
  globalThis.hsChatGifs = hsChatGifs
})
afterEach(() => {
  globalThis.sanitizeColor = undefined
  globalThis.t = undefined
  globalThis.hsChatGifs = undefined
})

test('page parser: the captured line carries gifs [{text,url}], the row validates and drops the query', () => {
  const m = parseIrcLine(line(), 'hasanabi')
  expect(m.text).toBe(CAPTION)
  expect(m.gifs).toEqual([{ text: CAPTION, url: URL1 }])
})

test('page parser: a plain line has no gifs, and a url off the trusted hosts is a caption', () => {
  expect('gifs' in parseIrcLine(line(''), 'hasanabi')).toBe(false)
  expect('gifs' in parseIrcLine(line('0-30|x|https://evil.example/a.gif'), 'hasanabi')).toBe(false)
})

test('background parser: same slice, structure only (the row validates the host)', () => {
  expect(bgGifs(`0-30|laZ|${URL1}?a=1`, CAPTION)).toEqual([{ text: CAPTION, url: `${URL1}?a=1` }])
  expect(bgGifs('0-99|laZ|' + URL1, CAPTION)).toBeNull()
  expect(bgGifs('5-2|laZ|' + URL1, CAPTION)).toBeNull()
  expect(bgGifs('junk', CAPTION)).toBeNull()
  expect(bgGifs('', CAPTION)).toBeNull()
  expect(bgGifs(undefined, CAPTION)).toBeNull()
  // a comma inside a url survives; the next entry starts at "start-end|"
  expect(bgGifs(`0-2|a|${URL1}?x=1,2,4-6|b|${URL1}`, '[a] [b]').map((g) => g.text)).toEqual(['[a]', '[b]'])
})

test('background parser: wired into bgIrcParseLine off the raw text, before the action prefix comes off', () => {
  const fn = carve('bgIrcParseLine')
  expect(fn).toContain('bgIrcGifsFromTag(tags.gifs, privmsg[2])')
  expect(fn.indexOf('bgIrcGifsFromTag')).toBeLessThan(fn.indexOf('if (isAction) msg.isAction = true'))
})
