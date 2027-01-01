// The season ends by itself at the turn of the year (device-local, no release): dec 31 23:59 the christmas copy of a
// word is offered and shipped, jan 1 00:01 with the setting still on every path reads the plain word. The same session
// crosses midnight (a tab left open); nothing is written to the setting or the saved emotes.
import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import { lawOfferRig } from './helpers/law-offer-rig.js'

const e = (id, more = {}) => ({ url: `https://cdn.test/7tv/${id}.webp`, source: '7tv', id, state: 'global', ...more })
const m = (o) => new Map(Object.entries(o))
const at = (iso) => setSystemTime(new Date(iso))
const XMAS = {
  name: 'KEKW',
  url: 'https://cdn.7tv.app/emote/santa1/1x.webp',
  provider: '7tv',
  id: 'santa1',
  season: 'christmas',
}
const flush = () => new Promise((r) => setTimeout(r, 0))
const [EVE, NEWYEAR] = ['2026-12-31T23:59:00', '2027-01-01T00:01:00']
afterEach(() => setSystemTime())

async function rig() {
  at(EVE)
  const r = lawOfferRig({ usage: true, channelEmoteCaches: { 'chan-a': m({ KEKW: e('plain'), Sadge: e('sad') }) } })
  r.settings = { holidayEmotesFirst: true }
  r.variants = (msg) => ({ variants: Object.fromEntries(msg.names.map((n) => [n, n === 'KEKW' ? XMAS : null])) })
  r.findEmoteMatches('KEKW')
  await flush()
  return r
}
const urls = (r, q) => r.findEmoteMatches(q).map((x) => x.url)

describe('the turn of the year', () => {
  test('tab: the christmas copy on dec 31 23:59, gone at jan 1 00:01, same session, setting untouched', async () => {
    const r = await rig()
    expect(urls(r, 'KEKW')).toContain(XMAS.url)
    at(NEWYEAR)
    expect(urls(r, 'KEKW')).not.toContain(XMAS.url)
    expect(r.settings).toEqual({ holidayEmotesFirst: true })
  })

  test('a pick taken on dec 31 and sent on jan 1 ships the room copy, not the christmas one', async () => {
    const r = await rig()
    const xmas = r.findEmoteMatches('KEKW').find((x) => x.url === XMAS.url)
    r.lawPin(xmas.name, xmas)
    expect(r.lawShip('KEKW hi', r.legs, r.box).refs.KEKW.url).toBe(XMAS.url)
    at(NEWYEAR)
    const shipped = r.lawShip('KEKW hi', r.legs, r.box)
    expect(shipped.refs?.KEKW?.url).not.toBe(XMAS.url)
    expect(JSON.stringify(shipped)).not.toContain('santa1')
  })

  test('the picker with nothing typed holds no christmas tile on jan 1', async () => {
    const r = await rig()
    const tiles = () => JSON.stringify(r.lawBrowseSections([], { channel: 'channel', set: 'set' }))
    expect(tiles()).toContain('santa1')
    at(NEWYEAR)
    expect(tiles()).not.toContain('santa1')
  })

  test('recents holding the christmas copy do not offer it on jan 1', async () => {
    const r = await rig()
    const xmas = r.findEmoteMatches('KEKW').find((x) => x.url === XMAS.url)
    r.lawPin(xmas.name, xmas)
    r.send('KEKW hi')
    at(NEWYEAR)
    expect(JSON.stringify(r.lawRecentTiles([r.channelEmoteCaches['chan-a']]))).not.toContain('santa1')
    expect(JSON.stringify(r.lawBrowseSections([], { channel: 'channel', set: 'set' }))).not.toContain('santa1')
  })

  test('the variant cache is not asked or read after the end', async () => {
    const r = await rig()
    const before = r.asked.length
    at(NEWYEAR)
    r.findEmoteMatches('Sad')
    r.lawBrowseSections([], {})
    await flush()
    expect(r.asked.length).toBe(before)
  })
})

describe('the server backstop: no time zone is in the season', () => {
  test('{ variants: {} } is plain: no error, nothing offered, and the names are not asked again', async () => {
    at('2026-12-05T12:00:00')
    const r = lawOfferRig({ usage: true, channelEmoteCaches: { 'chan-a': m({ KEKW: e('plain') }) } })
    r.settings = { holidayEmotesFirst: true }
    r.variants = () => ({ variants: {} })
    const plain = urls(r, 'KEKW')
    await flush()
    expect(urls(r, 'KEKW')).toEqual(plain)
    const asked = r.asked.length
    expect(asked).toBeGreaterThan(0)
    at('2026-12-05T12:05:00')
    r.findEmoteMatches('KEKW')
    await flush()
    expect(r.asked.length).toBe(asked)
  })

  test('a partial answer is still asked again later', async () => {
    at('2026-12-05T12:00:00')
    const r = lawOfferRig({ usage: true, channelEmoteCaches: { 'chan-a': m({ KEKW: e('plain') }) } })
    r.settings = { holidayEmotesFirst: true }
    r.variants = () => ({ variants: {}, partial: true })
    r.findEmoteMatches('KEKW')
    await flush()
    const asked = r.asked.length
    at('2026-12-05T12:05:00')
    r.findEmoteMatches('KEKW')
    await flush()
    expect(r.asked.length).toBeGreaterThan(asked)
  })
})
