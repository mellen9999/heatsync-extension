/**
 * "holiday emotes first": the santa picture you took on a word the room also has stays on YOUR row.
 *
 * 12-04: tabbing `gachitip` in a merged tab drew the christmas copy in the composer, and after the
 * send the sender's own line drew the room's plain one. The send was right (refs carried the pick); the row was
 * not. A send to twitch + kick comes back once per platform: the first echo to ARRIVE is shown and
 * stamped with the send's picks, every later one is dropped as the dual-send duplicate and kept in the
 * buffer unstamped. The fold stands the EARLIEST leg (by the platform's own time) for the row, and when
 * that was the dropped, unstamped copy the picks were gone: the word read in the room, as plain. A
 * pick that no room has was never seen to fail (the inventory answers it); only a santa copy of a word
 * the room already holds can tell.
 *
 * Real chain: the offer + Tab pin + lawShip (emote-law-offer/send, season-variants), the tracker and
 * echo dedup (input.js, carved), each handler's own-echo block (main/social, carved), hs-origins.js,
 * the fold (merged-tab.js), and the row's own read of the word (emote-law-read.js), in every order the
 * legs can arrive, from either host.
 */
import { afterAll, afterEach, beforeAll, expect, setSystemTime, test } from 'bun:test'
import { normalizeEmoteRefsForSend } from '../src/lib/emote-refs-normalize.js'
import { lawOfferRig } from './helpers/law-offer-rig.js'
import {
  append,
  device,
  H,
  msgFor,
  OFFSET,
  render,
  settle,
  setupDevices,
  teardownDevices,
  WHO,
  wire,
} from './helpers/send-fold-device.js'

const PLAIN = { url: 'https://cdn.7tv.app/emote/plain1/1x.webp', source: '7tv', id: 'plain1', state: 'global' }
const SANTA = {
  name: 'gachitip',
  url: 'https://cdn.7tv.app/emote/santa1/1x.webp',
  provider: '7tv',
  id: 'santa1',
  animated: false,
  season: 'christmas',
}
const flush = () => new Promise((r) => setTimeout(r, 0))

beforeAll(async () => {
  // the kick echo files the refs with the server (hs-origins.js hsWitnessRefs): lawStored is the law's own shape
  globalThis.lawStored = (refs) => {
    const out = refs && normalizeEmoteRefsForSend(refs)
    for (const _ in out) return out
    return undefined
  }
  await setupDevices()
})
afterAll(() => {
  teardownDevices()
  delete globalThis.lawStored
})
afterEach(() => setSystemTime())

// the composer: december, the setting on, the room has `gachitip`, the santa copy is known, Tab takes it
async function shippedWithTheSantaPick(line) {
  setSystemTime(new Date('2026-12-05T12:00:00'))
  const rig = lawOfferRig({ usage: true, channelEmoteCaches: { 'chan-a': new Map([['gachitip', PLAIN]]) } })
  rig.settings = { holidayEmotesFirst: true }
  rig.variants = (msg) => ({ variants: Object.fromEntries(msg.names.map((n) => [n, n === 'gachitip' ? SANTA : null])) })
  rig.findEmoteMatches('gachitip')
  await flush()
  const offered = rig.findEmoteMatches('gachitip')
  expect(offered[0].url).toBe(SANTA.url)
  rig.lawPin(offered[0].name, offered[0])
  return { rig, shipped: rig.send(line) }
}

function* orders(items) {
  if (items.length <= 1) return yield items
  for (let i = 0; i < items.length; i++)
    for (const rest of orders([...items.slice(0, i), ...items.slice(i + 1)])) yield [items[i], ...rest]
}

// the word as the row draws it: the law's read over the room, with the row's own refs as the sender shipped them
function drawnAs(row) {
  const room = new Map([['gachitip', PLAIN]])
  const refs = new Map()
  for (const n in row.hsEmotes || {})
    refs.set(n, { ...row.hsEmotes[n], source: row.hsEmotes[n].provider, named: false })
  const ctx = lawReadCtx({
    room,
    platform: 'twitch',
    globals: new Map(),
    tags: null,
    refs,
    sender: null,
    gate: (e) => e,
    unesc: (s) => s,
  })
  return lawReadWord('gachitip', ctx, (s) => s)?.e.url
}

let runNo = 0
test('the send itself carries the santa pick (the composer is not where it is lost)', async () => {
  const { shipped } = await shippedWithTheSantaPick('gachitip hi')
  expect(shipped.picked).toEqual(['gachitip'])
  expect(shipped.refs.gachitip.url).toBe(SANTA.url)
})

for (const plats of [
  ['twitch', 'kick'],
  ['twitch', 'kick', 'youtube'],
]) {
  for (const host of ['twitch', 'kick']) {
    test(`${plats.join('+')} sent from ${host}: the one row draws the santa picture, whichever echo lands first`, async () => {
      const { shipped } = await shippedWithTheSantaPick('gachitip hi')
      const bad = []
      for (const order of orders(plats)) {
        const n = ++runNo
        const d = device({ kind: 'sender', host })
        H.cur = d
        wire(d)
        const base = Date.now()
        for (const p of plats) d.legs[p] = msgFor(p, `holiday-${p}-${n}`, WHO[p], 'gachitip hi', OFFSET[p], base)
        d.inp.trackSentMessage('gachitip hi', host, 'synth', plats.length, false, `S-${n}`, shipped, plats)
        for (const p of order) {
          const m = d.legs[p]
          d.bufs[p].push(m)
          d.bufs[p].sort((a, b) => a.time - b.time)
          if (d.ingest[p](m)) append(d, m)
          await settle(d)
        }
        render(d)
        const rows = d.pane.children.map((r) => r._hsMsg)
        if (rows.length !== 1) bad.push(`${order.join('>')}: ${rows.length} rows`)
        else if (drawnAs(rows[0]) !== SANTA.url)
          bad.push(`${order.join('>')}: the ${rows[0].platform || 'twitch'} copy draws ${drawnAs(rows[0])}`)
      }
      expect(bad).toEqual([])
    })
  }
}

test('a word nobody picked still reads from the room on your own row', async () => {
  const d = device({ kind: 'sender', host: 'twitch' })
  H.cur = d
  wire(d)
  const base = Date.now()
  for (const p of ['twitch', 'kick'])
    d.legs[p] = msgFor(p, `holiday-plain-${p}`, WHO[p], 'gachitip hi', OFFSET[p], base)
  d.inp.trackSentMessage(
    'gachitip hi',
    'twitch',
    'synth',
    2,
    false,
    'S-plain',
    { refs: { gachitip: { ...PLAIN, name: 'gachitip', provider: '7tv' } }, picked: undefined },
    ['twitch', 'kick'],
  )
  for (const p of ['kick', 'twitch']) {
    const m = d.legs[p]
    d.bufs[p].push(m)
    if (d.ingest[p](m)) append(d, m)
    await settle(d)
  }
  render(d)
  expect(d.pane.children.map((r) => r._hsMsg.hsEmotes)).toEqual([undefined])
  expect(drawnAs(d.pane.children[0]._hsMsg)).toBe(PLAIN.url)
})
