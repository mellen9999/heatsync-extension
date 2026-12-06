// "holiday emotes first", 12-06: a santa copy you sent once is in your inventory with no 7tv season tag. The site
// and the rust app let it hide behind the room's plain copy (the picture they fetched was skipped as "already
// held", and the tile mark dropped the held copy). The overlay does not: the fetched picture is its own candidate
// and the held copy is the one dropped. This holds that, so a later change to the offer or the tile rule cannot
// give Tab back the plain emote for someone who holds the santa one.
import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import { lawOfferRig } from './helpers/law-offer-rig.js'

const cdn = (id) => `https://cdn.7tv.app/emote/${id}/1x.webp`
const m = (o) => new Map(Object.entries(o))
const PLAIN = cdn('plain1')
const SANTA = cdn('santa1')
const room = { url: PLAIN, source: '7tv', id: 'plain1', state: 'global' }
// your inventory's copy: the santa picture a send saved, no season tag of its own
const held = { url: SANTA, source: 'heatsync', id: 'santa1', state: 'global' }
const santa = (name) => ({ name, url: SANTA, provider: '7tv', id: 'santa1', animated: false, season: 'christmas' })
const flush = () => new Promise((r) => setTimeout(r, 0))

afterEach(() => setSystemTime())

function rig({ inventory = true, when = '2026-12-15T12:00:00', settings = { holidayEmotesFirst: true } } = {}) {
  setSystemTime(new Date(when))
  const r = lawOfferRig({
    viewerPersonalEmotes: m(inventory ? { Okayga: held } : {}),
    channelEmoteCaches: { 'chan-a': m({ Okayga: room, Sadge: { ...room, id: 'sad', url: cdn('sad') } }) },
  })
  r.settings = settings
  r.variants = (msg) => ({ variants: Object.fromEntries(msg.names.map((n) => [n, n === 'Okayga' ? santa(n) : null])) })
  return r
}
const urls = (r, q) => r.findEmoteMatches(q).map((x) => x.url)

describe('a santa copy you already hold', () => {
  test("leads Tab once the season's picture of its name is here, and is offered once", async () => {
    const r = rig()
    expect(urls(r, 'okayga')[0]).toBe(PLAIN)
    await flush()
    const list = urls(r, 'okayga')
    expect(list[0]).toBe(SANTA)
    expect(list).toContain(PLAIN)
    expect(list.filter((u) => u === SANTA)).toHaveLength(1)
  })

  test('the fetched picture is the offered tile, and it carries its season', async () => {
    const r = rig()
    r.findEmoteMatches('okayga')
    await flush()
    const tile = r.findEmoteMatches('okayga').find((x) => x.url === SANTA)
    expect(tile).toBeDefined()
    expect(tile._c.emote.season).toBe('christmas')
  })

  test('without the copy held, the fetched picture still leads (nothing else changed)', async () => {
    const r = rig({ inventory: false })
    r.findEmoteMatches('okayga')
    await flush()
    expect(urls(r, 'okayga').slice(0, 2)).toEqual([SANTA, PLAIN])
  })

  test('setting off, or out of season: the order it always was', async () => {
    for (const r of [rig({ settings: {} }), rig({ when: '2026-07-01T12:00:00' })]) {
      r.findEmoteMatches('okayga')
      await flush()
      expect(urls(r, 'okayga')[0]).toBe(PLAIN)
    }
  })
})
