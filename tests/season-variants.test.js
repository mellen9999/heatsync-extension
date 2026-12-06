// "holiday emotes first" also offers the season's own picture of a name (the santa-hat KEKW that 7tv
// calls KEKW), asked of the heatsync api through the background (season-variants.js). The law's
// order for it is the law's (shared/emote-law.ts vectors); this holds the ext's end: when it asks,
// what it never asks, how a late answer arrives, and that a pick of the picture is pinned.
import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import { lawOfferRig } from './helpers/law-offer-rig.js'

const e = (id, more = {}) => ({ url: `https://cdn.test/7tv/${id}.webp`, source: '7tv', id, state: 'global', ...more })
const m = (o) => new Map(Object.entries(o))
const santa = (name) => ({
  name,
  url: 'https://cdn.7tv.app/emote/santa1/1x.webp',
  provider: '7tv',
  id: 'santa1',
  animated: false,
  season: 'christmas',
})
const flush = () => new Promise((r) => setTimeout(r, 0))

afterEach(() => setSystemTime())

function rig(when = '2026-12-05T12:00:00', settings = { holidayEmotesFirst: true }, answer) {
  setSystemTime(new Date(when))
  const r = lawOfferRig({ usage: true, channelEmoteCaches: { 'chan-a': m({ KEKW: e('plain'), Sadge: e('sad') }) } })
  r.settings = settings
  r.variants =
    answer || ((msg) => ({ variants: Object.fromEntries(msg.names.map((n) => [n, n === 'KEKW' ? santa(n) : null])) }))
  return r
}

describe('asking', () => {
  test('in season with the setting on, the typed word and the room are asked in the background, once', async () => {
    const r = rig()
    r.findEmoteMatches('KEKW')
    await flush()
    expect(r.asked[0]).toEqual({ type: 'fetch_season_variants', season: 'christmas', names: ['KEKW'] })
    expect(r.asked.flatMap((a) => a.names)).toContain('Sadge')
    const before = r.asked.length
    r.findEmoteMatches('KEKW')
    r.findEmoteMatches('kekw')
    await flush()
    expect(r.asked.slice(before).flatMap((a) => a.names)).not.toContain('KEKW')
  })

  test('setting off, or out of season: nothing is asked', async () => {
    for (const r of [rig(undefined, {}), rig('2026-07-01T12:00:00')]) {
      r.findEmoteMatches('KEKW')
      r.lawBrowseSections([], {})
      await flush()
      expect(r.asked).toEqual([])
    }
  })

  test('never more than 100 names in an ask', async () => {
    const big = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`Emote${i}`, e(`e${i}`)]))
    setSystemTime(new Date('2026-12-05T12:00:00'))
    const r = lawOfferRig({ channelEmoteCaches: { 'chan-a': m(big) } })
    r.settings = { holidayEmotesFirst: true }
    r.findEmoteMatches('Emote')
    await flush()
    await flush()
    expect(r.asked.length).toBeGreaterThan(1)
    expect(Math.max(...r.asked.map((a) => a.names.length))).toBeLessThanOrEqual(100)
  })

  test('a failed ask changes nothing and says nothing to the list', async () => {
    const r = rig(undefined, undefined, () => ({ error: 'season-variants 502' }))
    const first = r.findEmoteMatches('KEKW').map((x) => x.name)
    await flush()
    expect(r.events).toBe(0)
    expect(r.findEmoteMatches('KEKW').map((x) => x.name)).toEqual(first)
  })

  test("a record that is not 7tv's cdn, or not the name asked, is not believed", async () => {
    const r = rig(undefined, undefined, () => ({
      variants: { KEKW: { ...santa('KEKW'), url: 'https://evil.test/x.webp' }, Sadge: santa('Other') },
    }))
    r.findEmoteMatches('KEKW')
    await flush()
    expect(r.events).toBe(0)
    expect(r.findEmoteMatches('KEKW').map((x) => x.url)).toEqual([e('plain').url])
  })
})

describe('the answer', () => {
  test("lands late: the next offer has the picture ahead of the room's plain copy, and the list is told once", async () => {
    const r = rig()
    expect(r.findEmoteMatches('KEKW').map((x) => x.url)).toEqual([e('plain').url])
    await flush()
    expect(r.events).toBe(1)
    const list = r.findEmoteMatches('KEKW')
    expect(list.map((x) => x.url)).toEqual([santa('KEKW').url, e('plain').url])
    expect(list[0].remote).toBe(true)
    expect(list[0].source).toBe('7tv')
  })

  test('typing part of the name puts it right before the plain copy; other names are unchanged', async () => {
    const r = rig()
    r.findEmoteMatches('KEK')
    await flush()
    expect(r.findEmoteMatches('KEK').map((x) => x.url)).toEqual([santa('KEKW').url, e('plain').url])
    expect(r.findEmoteMatches('Sad').map((x) => x.url)).toEqual([e('sad').url])
  })

  test('the picker search and the untyped picker draw it as a search answer, ahead of the plain copy', async () => {
    const r = rig()
    r.lawBrowseSections([], { channel: 'channel' })
    r.lawPickerSearch('KEKW', [], false)
    await flush()
    const hit = r.lawPickerSearch('KEKW', [], false)
    expect(hit.map((x) => [x.raw.url, x.remote])).toEqual([
      [santa('KEKW').url, true],
      [e('plain').url, false],
    ])
    // and the typed search files it with the plain copy it stands before: the room's section, not its provider's
    expect(hit.map((x) => x.group)).toEqual(['channel', 'channel'])
    const tiles = r.lawBrowseSections([], { channel: 'channel' }).find((s) => s.key === 'channel').emotes
    expect(tiles.map(([n, t]) => [n, t.url, t.state])).toEqual([
      ['KEKW', santa('KEKW').url, 'remote'],
      ['KEKW', e('plain').url, 'global'],
      ['Sadge', e('sad').url, 'global'],
    ])
    expect(r.hsRemoteTile('KEKW', 'santa1').url).toBe(santa('KEKW').url)
  })

  test('a native page gets it too, as a search answer its hook relays when sent', async () => {
    setSystemTime(new Date('2026-12-05T12:00:00'))
    const r = lawOfferRig()
    r.variants = (msg) => ({ variants: Object.fromEntries(msg.names.map((n) => [n, santa(n)])) })
    const src = {
      platform: 'kick',
      channel: 'pagechan',
      room: m({ KEKW: e('plain') }),
      own: m({}),
      globals: m({}),
      blocked: () => false,
      suggestOwn: true,
      emojiFirst: false,
      holidayEmotesFirst: true,
    }
    expect(r.lawNativeMatches('KEKW', src).map((x) => x.url)).toEqual([e('plain').url])
    await flush()
    const list = r.lawNativeMatches('KEKW', src)
    expect(list.map((x) => [x.url, !!x.remote])).toEqual([
      [santa('KEKW').url, true],
      [e('plain').url, false],
    ])
  })
})

describe('a pick', () => {
  test('the picture picked is the one the line ships, as a catalog answer is pinned', async () => {
    const r = rig()
    r.findEmoteMatches('KEKW')
    await flush()
    const pick = r.findEmoteMatches('KEKW')[0]
    r.lawPin('KEKW', pick)
    const shipped = r.send('KEKW hello')
    expect(JSON.stringify(shipped)).toContain('santa1')
  })
})

describe('warming a room', () => {
  test('a built room set in season with the setting on is asked for before any offer, once', async () => {
    const r = rig()
    r.lawWarmChannel('chan-a', 'twitch')
    await flush()
    expect(r.asked.flatMap((a) => a.names).sort()).toEqual(['KEKW', 'Sadge'])
    r.lawWarmChannel('chan-a', 'twitch')
    await flush()
    expect(r.asked.length).toBe(1)
  })

  test('setting off, or out of season: a built room asks nothing', async () => {
    for (const r of [rig(undefined, {}), rig('2026-07-01T12:00:00')]) {
      r.lawWarmChannel('chan-a', 'twitch')
      r.lawWarmNative({ platform: 'twitch', channel: 'x', holidayEmotesFirst: false })
      await flush()
      expect(r.asked).toEqual([])
    }
  })

  test('the first Tab after the warm answer offers the santa copy first', async () => {
    const r = rig()
    r.lawWarmChannel('chan-a', 'twitch')
    await flush()
    expect(r.findEmoteMatches('kekw').map((x) => x.url)).toEqual([santa('KEKW').url, e('plain').url])
  })

  test('turning the setting on asks for every room already built', async () => {
    const r = rig(undefined, {})
    r.config.channels = [{ twitch: 'chan-a' }]
    r.lawWarmAllRooms()
    await flush()
    expect(r.asked).toEqual([])
    r.settings = { holidayEmotesFirst: true }
    r.lawWarmAllRooms()
    await flush()
    expect(r.asked.flatMap((a) => a.names)).toContain('KEKW')
  })

  test('a native page warms its room from its own holdings', async () => {
    setSystemTime(new Date('2026-12-05T12:00:00'))
    const r = lawOfferRig()
    r.variants = (msg) => ({ variants: Object.fromEntries(msg.names.map((n) => [n, santa(n)])) })
    r.lawWarmNative({
      platform: 'kick',
      channel: 'pagechan',
      room: m({ KEKW: e('plain') }),
      own: m({}),
      globals: m({}),
      blocked: () => false,
      suggestOwn: true,
      emojiFirst: false,
      holidayEmotesFirst: true,
    })
    await flush()
    expect(r.asked.flatMap((a) => a.names)).toEqual(['KEKW'])
  })
})

describe('a late answer for the first pick', () => {
  // the Tab cycle after one Tab: the plain KEKW offered and inserted, the santa copy not yet known
  const firstTab = async (r) => {
    const matches = r.findEmoteMatches('kekw')
    Object.assign(r.acState, { active: true, search: 'kekw', matches, index: 0 })
    r.inserted.length = 0
    r.events = 0
    await flush()
    return matches
  }

  test('on its first pick, the santa copy takes the first slot and the same name is inserted again', async () => {
    const r = rig()
    const before = await firstTab(r)
    expect(before.map((x) => x.url)).toEqual([e('plain').url])
    r.lawFoldVariants()
    expect(r.acState.matches.map((x) => x.url)).toEqual([santa('KEKW').url, e('plain').url])
    expect(r.inserted.map((x) => [x.name, x.url])).toEqual([['KEKW', santa('KEKW').url]])
  })

  test('once the cycle has moved on, or the caret left the pick, it only joins after the cursor', async () => {
    for (const set of [(r) => (r.acState.index = 1), (r) => (r.caretOn = false)]) {
      const r = rig()
      const before = await firstTab(r)
      r.acState.matches = [...before, { ...before[0], name: 'KEKW2', url: 'u2' }]
      set(r)
      r.lawFoldVariants()
      expect(r.inserted).toEqual([])
      expect(r.acState.matches[0].url).toBe(e('plain').url)
    }
  })
})
