import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The emote tooltip says where an emote really comes from: provider + scope ("twitch global", "7tv channel"),
 * the provider alone when the emote does not say its scope, "heatsync" only for what really is heatsync's.
 * The words come from the English locale file, through the same function the tooltip calls.
 */
const ROOT = join(import.meta.dir, '..')
const TIPS = readFileSync(join(ROOT, 'src', 'multichat', 'tooltips.js'), 'utf8')
const en = JSON.parse(readFileSync(join(ROOT, 'src', '_locales', 'en', 'messages.json'), 'utf8'))
const t = (key, subs = []) => (en[key]?.message ?? key).replace(/\$SRC\$/g, subs[0])

const start = TIPS.indexOf('function hsTipSourceWords(')
const end = TIPS.indexOf('function showEmoteTooltip(')
const words = new Function('t', 'hsEmoteLaw', `${TIPS.slice(start, end)}\nreturn hsTipSourceWords`)(
  t,
  globalThis.hsEmoteLaw,
)
const say = (source, scope, url, fromInv) => words(source, scope, url, !!fromInv).words

describe('the tooltip label', () => {
  test('a twitch global emote says twitch global', () => {
    expect(say('twitch', 'global', 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/3.0')).toBe(
      'twitch global',
    )
  })
  test('a 7tv channel emote says 7tv channel, a 7tv global one 7tv global', () => {
    expect(say('7tv', 'channel', 'https://cdn.7tv.app/emote/01A/2x.webp')).toBe('7tv channel')
    expect(say('7tv', 'global', 'https://cdn.7tv.app/emote/01B/2x.webp')).toBe('7tv global')
  })
  test('bttv, ffz and kick the same way; a twitch sub emote says twitch sub', () => {
    expect(say('bttv', 'channel')).toBe('bttv channel')
    expect(say('ffz', 'global')).toBe('ffz global')
    expect(say('kick', 'channel')).toBe('kick channel')
    expect(say('twitch', 'sub')).toBe('twitch sub')
  })
  test("an inventory emote that is heatsync's own says heatsync", () => {
    expect(say('heatsync', '', 'https://cdn.heatsync.org/uploads/abc-1x.webp', true)).toBe('heatsync')
    expect(say('unknown', '', '', true)).toBe('heatsync')
  })
  test('a saved copy of a 7tv emote in an inventory says 7tv, never heatsync', () => {
    expect(say('7tv', '', 'https://cdn.7tv.app/emote/01C/2x.webp', true)).toBe('7tv')
    expect(say('heatsync', '', 'https://cdn.7tv.app/emote/01C/2x.webp', true)).toBe('7tv')
  })
  test('an emote that does not say its scope shows the provider alone', () => {
    expect(say('7tv', '')).toBe('7tv')
    expect(say('kick', '')).toBe('kick')
  })
  test('what it does not know it does not say', () => {
    expect(words('unknown', '', '', false)).toEqual({ provider: '', words: '' })
  })
  test('every scope word has its key in the english file, with the provider as its one placeholder', () => {
    for (const k of ['global', 'channel', 'sub', 'follower', 'bits', 'personal'].map((s) => `mc_tip_src_${s}`)) {
      expect(en[k].message).toContain('$SRC$')
      expect(en[k].placeholders.src.content).toBe('$1')
    }
  })
  test('the scope is stamped where the sets are built, and carried to the tooltip as data-scope', () => {
    const emotes = readFileSync(join(ROOT, 'src', 'multichat', 'emotes.js'), 'utf8')
    expect(emotes).toContain("scope: e.scope === 'global' ? 'global' : 'channel'")
    expect(emotes).toContain("scope: 'global'")
    expect(emotes.split('data-scope=').length - 1).toBeGreaterThanOrEqual(3)
  })
})
