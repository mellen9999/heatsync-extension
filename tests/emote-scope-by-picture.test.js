// an emote that is in the room's channel set (or the globals) says so on EVERY drawn copy of it, not only on the
// room's own entry: a sender's pick, a saved copy, a catalog tile, a composer chip. The scope is found by what the
// picture is (provider + its own id), never by name. What no pool holds stays unscoped (provider alone).
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as mods from '../src/lib/modifiers.js'
import { EMOTE_TIER_ORDER, escapeHtml, resolveEmoteProviderWinner, unescapeHtml } from '../src/lib/utils.js'
import './emote-rungs-globals.js'

globalThis.escapeHtml = escapeHtml
globalThis.unescapeHtml = unescapeHtml
globalThis.evictChannelEmoteCaches = () => {}
globalThis.cleanup = { setIntervalIfVisible: () => {}, persistInterval: () => {} }
globalThis.HS_MOD_TOKENS = mods.HS_MOD_TOKENS
globalThis.hsModClassify = mods.hsModClassify
globalThis.hsModBuildStyleAttr = mods.hsModBuildStyleAttr
globalThis.hsModInjectWrapperStyle = mods.hsModInjectWrapperStyle
globalThis.hsModComposeFilter = mods.hsModComposeFilter
globalThis.hsModHexToHue = mods.hsModHexToHue
globalThis.hsModPeelChain = mods.hsModPeelChain
globalThis.HS_MOD_C_HEX_RE = /^c!#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
globalThis.currentTab = 'chan'
globalThis.getCurrentChannel = () => 'chan'
globalThis.getLiveChannel = () => 'chan'
globalThis.linksEnabled = false
globalThis.getSetting = () => undefined
globalThis.resolveEmoteProviderWinner = resolveEmoteProviderWinner
globalThis.EMOTE_TIER_ORDER = EMOTE_TIER_ORDER

const {
  _buildChannelEmoteCache: build,
  channelEmoteCaches,
  emoteCache,
  inventoryEmotes,
  processEmotes,
  activeTabEmotePools,
  emoteImgHtml,
  viewerPersonalEmotes,
} = await import('../src/multichat/emotes.js')

const stv = (name, id) => ({ name, url: `https://cdn.7tv.app/emote/${id}/2x.webp`, source: '7tv', hash: id })

beforeEach(() => {
  for (const k of Object.keys(channelEmoteCaches)) delete channelEmoteCaches[k]
  inventoryEmotes.clear()
  viewerPersonalEmotes.clear()
  emoteCache.clear()
})

const pic = (id) => `https://cdn.7tv.app/emote/${id}/2x.webp`
const refs = (o) => hsMsgRefsMap(o)
const rowRefs = (text, o, ch = 'twitch') => processEmotes(text, 'chan', null, null, 1, true, refs(o), null, ch)
const scopeOf = (html) => /data-scope="([^"]*)"/.exec(html)?.[1] ?? null
const glob = (name, id) =>
  emoteCache.set(name, { url: pic(id), source: '7tv', state: 'global', scope: 'global', hash: id })

describe('a copy of a room emote says channel, a copy of a global says global', () => {
  test('a sender pick of the room emote (same picture) says channel', () => {
    build('chan', [stv('catJAM', '01CHANNELEMOTE0000000000')], 'twitch')
    const html = rowRefs('catJAM', { catJAM: { url: pic('01CHANNELEMOTE0000000000'), provider: '7tv' } })
    expect(scopeOf(html)).toBe('channel')
  })
  test('a pick under another alias of the same picture says channel', () => {
    build('chan', [stv('catJAM', '01CHANNELEMOTE0000000000')], 'twitch')
    const html = rowRefs('jamCat', { jamCat: { url: pic('01CHANNELEMOTE0000000000'), provider: '7tv' } })
    expect(scopeOf(html)).toBe('channel')
  })
  test('a pick at another size of the picture still says channel', () => {
    build('chan', [stv('catJAM', '01CHANNELEMOTE0000000000')], 'twitch')
    const html = rowRefs('catJAM', {
      catJAM: { url: 'https://cdn.7tv.app/emote/01CHANNELEMOTE0000000000/4x.avif', provider: '7tv' },
    })
    expect(scopeOf(html)).toBe('channel')
  })
  test('a pick of a global picture says global', () => {
    glob('OMEGALUL', '01GLOBALEMOTE00000000000')
    const html = rowRefs('OMEGALUL', { OMEGALUL: { url: pic('01GLOBALEMOTE00000000000'), provider: '7tv' } })
    expect(scopeOf(html)).toBe('global')
  })
  test('the room wins when a picture is in both', () => {
    glob('both', '01BOTHEMOTE00000000000')
    build('chan', [stv('both', '01BOTHEMOTE00000000000')], 'twitch')
    const html = rowRefs('both', { both: { url: pic('01BOTHEMOTE00000000000'), provider: '7tv' } })
    expect(scopeOf(html)).toBe('channel')
  })
  test('your saved copy of the room emote (an inventory entry with no pool) says channel', () => {
    build('chan', [stv('catJAM', '01CHANNELEMOTE0000000000')], 'twitch')
    viewerPersonalEmotes.set('catJAM', { url: pic('01CHANNELEMOTE0000000000'), source: '7tv', state: 'owned' })
    const html = processEmotes('catJAM', 'chan', null, viewerPersonalEmotes, 1, true, null, null, 'twitch')
    expect(scopeOf(html)).toBe('channel')
  })
  test('a kick row: a pick of the room emote says channel', () => {
    build('chan', [{ ...stv('KEKW', '01KICKCHAN0000000000000'), source: '7tv' }], 'kick')
    const html = rowRefs('KEKW', { KEKW: { url: pic('01KICKCHAN0000000000000'), provider: '7tv' } }, 'kick')
    expect(scopeOf(html)).toBe('channel')
  })
})

describe('what no pool holds stays unscoped, never guessed', () => {
  test('a pick of a picture in no pool says nothing', () => {
    build('chan', [stv('catJAM', '01CHANNELEMOTE0000000000')], 'twitch')
    const html = rowRefs('Other', { Other: { url: pic('01NOTANYWHERE00000000000'), provider: '7tv' } })
    expect(html).toContain('Other')
    expect(scopeOf(html)).toBeNull()
  })
  test('the same NAME with another picture is another emote: no scope', () => {
    build('chan', [stv('catJAM', '01CHANNELEMOTE0000000000')], 'twitch')
    const html = rowRefs('catJAM', { catJAM: { url: pic('01OTHERPICTURE0000000000'), provider: '7tv' } })
    expect(scopeOf(html)).toBeNull()
  })
  test('a roomless line (a whisper) with no pool for the picture says nothing', () => {
    const html = processEmotes(
      'Other',
      '',
      null,
      null,
      1,
      true,
      refs({ Other: { url: pic('01X0000000000000000000000'), provider: '7tv' } }),
      null,
      undefined,
    )
    expect(scopeOf(html)).toBeNull()
  })
})

describe('lawScopeOf, the one answer every surface asks', () => {
  test('an emote that carries a scope keeps it', () => {
    expect(lawScopeOf({ url: pic('A'), scope: 'sub' }, [], null)).toBe('sub')
  })
  test('the picker and the composer ask it over the tab pools', () => {
    build('chan', [stv('catJAM', '01CHANNELEMOTE0000000000')], 'twitch')
    globalThis.currentTab = 'chan'
    const copy = { url: pic('01CHANNELEMOTE0000000000'), source: '7tv', state: 'owned' }
    expect(lawScopeOf(copy, activeTabEmotePools(), emoteCache)).toBe('channel')
  })
})

describe('a picker tile says it too', () => {
  // the tile's audience words are the law's own and not this test's business
  globalThis.lawTileSays = () => ({ mark: '' })
  globalThis.audienceWords = () => ({ t: 'everyone' })
  afterAll(() => {
    delete globalThis.lawTileSays
    delete globalThis.audienceWords
  })
  test('a saved copy of the room emote (no pool stamp) is a channel tile; an unknown picture is not', () => {
    build('chan', [stv('catJAM', '01CHANNELEMOTE0000000000')], 'twitch')
    globalThis.currentTab = 'chan'
    const copy = { url: pic('01CHANNELEMOTE0000000000'), source: '7tv', state: 'global' }
    expect(scopeOf(emoteImgHtml(['catJAM', copy], activeTabEmotePools()))).toBe('channel')
    const away = { url: pic('01NOTANYWHERE00000000000'), source: '7tv', state: 'global' }
    expect(scopeOf(emoteImgHtml(['Away', away], activeTabEmotePools()))).toBeNull()
  })
})

describe('the Tab-completion chip says it too', () => {
  test('each step sets (or clears) the scope its picture has in the tab', () => {
    const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
    const at = src.indexOf('const _applyInputBlock')
    const step = src.slice(at, at + 1800)
    expect(step).toContain('delete img.dataset.scope')
    expect(step).toContain('lawScopeOf(match, activeTabEmotePools(), emoteCache)')
  })
})

describe('the composer chip says it too', () => {
  test('a chip carries the scope its picture has in this tab (data-scope, which the hover card reads)', () => {
    const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'emotes.js'), 'utf8')
    const chip = src.slice(
      src.indexOf('function createInputEmoteImg('),
      src.indexOf('function createInputEmoteImg(') + 2500,
    )
    expect(chip).toContain('lawScopeOf(emote, activeTabEmotePools(), emoteCache)')
    expect(chip).toContain('img.dataset.scope =')
  })
})

// ── every scope the data really has, to the words on the card ──────────────────────────────────────────────────
const en = JSON.parse(readFileSync(join(import.meta.dir, '..', 'src', '_locales', 'en', 'messages.json'), 'utf8'))
const TIPS = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'tooltips.js'), 'utf8')
const tipWords = new Function(
  't',
  'hsEmoteLaw',
  `${TIPS.slice(TIPS.indexOf('function hsTipSourceWords('), TIPS.indexOf('function showEmoteTooltip('))}\nreturn hsTipSourceWords`,
)((key, subs = []) => (en[key]?.message ?? key).replace(/\$SRC\$/g, subs[0]), globalThis.hsEmoteLaw)
const cardSays = (html) => {
  const w = (a) => new RegExp(`data-${a}="([^"]*)"`).exec(html)?.[1] ?? ''
  return tipWords(w('source'), w('scope'), w('emote-url'), false).words
}
const twTag = (id) => `https://static-cdn.jtvnw.net/emoticons/v2/${id}/default/dark/2.0`
const tagRow = (word, id) =>
  processEmotes(
    word,
    'chan',
    new Map([[word, { url: twTag(id), source: 'twitch', state: 'global', zeroWidth: false }]]),
    null,
    1,
    true,
    null,
    null,
    'twitch',
  )

describe('LUL and billyapprove', () => {
  test('LUL (a twitch tag, the globals loaded) says twitch global', () => {
    emoteCache.set('LUL', {
      url: twTag('425618').replace('2.0', '1.0'),
      source: 'twitch',
      state: 'global',
      scope: 'global',
      hash: '425618',
    })
    expect(cardSays(tagRow('LUL', '425618'))).toBe('twitch global')
  })
  test('billyapprove (a 7tv global, drawn from a sender pick at another size) says 7tv global', () => {
    glob('billyapprove', '01F6MQ33FG000FSYMGX2NPFPVK')
    const html = rowRefs('billyapprove', {
      billyapprove: { url: 'https://cdn.7tv.app/emote/01F6MQ33FG000FSYMGX2NPFPVK/4x.avif', provider: '7tv' },
    })
    expect(cardSays(html)).toBe('7tv global')
  })
  test('a picture no pool holds says the provider alone, never a scope it cannot know', () => {
    expect(cardSays(tagRow('Unknown', '999999'))).toBe('twitch')
  })
})

describe('twitch tiers, personal sets and kick', () => {
  test('a twitch sub / follower / bits emote on a tag says its tier', () => {
    build(
      'chan',
      [
        { name: 'chanSub', url: twTag('1001'), source: 'twitch', emote_type: 'subscriptions', tier: 1 },
        { name: 'chanFol', url: twTag('1002'), source: 'twitch', emote_type: 'follower' },
        { name: 'chanBit', url: twTag('1003'), source: 'twitch', emote_type: 'bitstier' },
      ],
      'twitch',
    )
    expect(cardSays(tagRow('chanSub', '1001'))).toBe('twitch sub')
    expect(cardSays(tagRow('chanFol', '1002'))).toBe('twitch follower')
    expect(cardSays(tagRow('chanBit', '1003'))).toBe('twitch bits')
  })
  test('a 7tv or bttv personal set emote says personal', () => {
    const sender = new Map([
      ['mine', { url: pic('01PERSONAL000000000000000'), source: '7tv', state: 'global', personal: true }],
    ])
    const html = processEmotes('mine', 'chan', null, sender, 1, true, null, null, 'twitch')
    expect(cardSays(html)).toBe('7tv personal')
  })
  test("kick's own global set says kick global, its subscriber emote kick sub, its channel emote kick channel", () => {
    const k = (id) => `https://files.kick.com/emotes/${id}/fullsize`
    build(
      'chan',
      [
        { name: 'kGlobal', url: k(2001), source: 'kick', hash: '2001', scope: 'global' },
        { name: 'kChan', url: k(2002), source: 'kick', hash: '2002' },
        { name: 'kSub', url: k(2003), source: 'kick', hash: '2003', subscribersOnly: true },
      ],
      'kick',
    )
    const kickRow = (id, name) =>
      processEmotes(`[emote:${id}:${name}]`, 'chan', null, null, 1, true, null, null, 'kick')
    expect(cardSays(kickRow(2001, 'kGlobal'))).toBe('kick global')
    expect(cardSays(kickRow(2002, 'kChan'))).toBe('kick channel')
    expect(cardSays(kickRow(2003, 'kSub'))).toBe('kick sub')
  })
})
