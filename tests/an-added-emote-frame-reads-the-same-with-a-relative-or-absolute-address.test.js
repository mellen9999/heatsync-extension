// The site tells an upload's address as `/uploads/..` (a relative path) or as an absolute
// `https://cdn.heatsync.org/uploads/..`. Nothing in the background reads the address of an `emote:added` frame
// (it asks for the set again, and the address comes from that), so either shape is handled the same; the one place an
// address is read off a frame, `emote:broadcast`, resolves a relative path against the site and then wants https.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'background', f), 'utf8')
const WS = read('05-ws.js')
const AUTH = read('02-auth-live.js')

describe('emote:added', () => {
  const at = WS.indexOf("case 'emote:added':")
  const block = WS.slice(at, WS.indexOf("case 'emotes:refresh':", at))
    .split('\n')
    .filter((l) => !l.trim().startsWith('//'))
    .join('\n')

  test('the frame is read for its slot, its account and its sender keys, never for an address', () => {
    expect(block).toContain('msg.slot !== undefined')
    expect(block).toContain('scheduleInventoryRefresh()')
    expect(block).toContain('sanitizeSenderKeys(msg.senderKeys)')
    expect(block).not.toMatch(/\.url\b|emoteData|absUrl/)
  })
})

describe('emote:broadcast addresses', () => {
  const absUrl = new Function(
    'API_URL',
    `${AUTH.slice(AUTH.indexOf('function absUrl('), AUTH.indexOf('\n}\n', AUTH.indexOf('function absUrl(')) + 3)}\nreturn absUrl`,
  )('https://heatsync.org')

  test('a relative path is resolved against the site, an absolute one is left as it came', () => {
    expect(absUrl('/uploads/abc.webp')).toBe('https://heatsync.org/uploads/abc.webp')
    for (const u of ['https://heatsync.org/uploads/abc.webp', 'https://cdn.heatsync.org/uploads/abc.webp']) {
      expect(absUrl(u)).toBe(u)
    }
  })

  test('the frame wants https after that', () => {
    const at = WS.indexOf("case 'emote:broadcast':")
    expect(WS.slice(at, at + 400)).toContain('absUrl(msg.emoteData.url)')
    expect(WS.slice(at, at + 400)).toContain('/^https:\\/\\//.test(msg.emoteData.url)')
  })
})
