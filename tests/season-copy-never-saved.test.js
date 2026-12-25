// Holiday emotes first offers the season's own picture of a name (the christmas `oh`). Taking it with Tab is this
// line's pick: it ships as the line's ref. It is never saved. 12-25: a send filed it as a catalog pick, and
// autoAddInputEmotes swapped it over the plain `oh` in the inventory (or added it), so the word drew the christmas
// picture for everyone who reads that set, with the setting off. A plain catalog pick still swaps as ever.
import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { heldPick } from '../src/lib/emote-refs.js'
import { lawOfferRig } from './helpers/law-offer-rig.js'

const INPUT = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
const carve = (from) => {
  const a = INPUT.indexOf(from)
  return INPUT.slice(a, INPUT.indexOf('\n}\n', a) + 3)
}
const e = (id, more = {}) => ({
  url: `https://cdn.7tv.app/emote/${id}/1x.webp`,
  source: '7tv',
  id,
  state: 'owned',
  ...more,
})
const XMAS = {
  name: 'oh',
  url: 'https://cdn.7tv.app/emote/xmas/1x.webp',
  provider: '7tv',
  id: 'xmas',
  season: 'christmas',
}
const flush = () => new Promise((r) => setTimeout(r, 0))
afterEach(() => setSystemTime())

function world(settings) {
  setSystemTime(new Date('2026-12-25T12:00:00'))
  const mine = new Map([['oh', e('plain')]])
  const rig = lawOfferRig({ viewerPersonalEmotes: mine })
  rig.legs = {}
  rig.settings = settings
  rig.variants = (msg) => ({ variants: Object.fromEntries(msg.names.map((n) => [n, n === 'oh' ? XMAS : null])) })
  const recent = new Map()
  const track = new Function(
    'lawPin',
    'recentRemoteCompletions',
    'REMOTE_COMPLETION_CAP',
    `${carve('function trackCompletionForAutoAdd(')}\nreturn trackCompletionForAutoAdd`,
  )(rig.lawPin, recent, 300)
  const calls = []
  const auto = new Function(
    'recentRemoteCompletions',
    'lawBox',
    'heldPick',
    '_acPicKey',
    'inventoryEmotes',
    'viewerPersonalEmotes',
    'swapEmoteInInventory',
    'addEmoteToInventory',
    'pendingEmoteOps',
    'emoteCache',
    `${carve('function autoAddInputEmotes(')}\nreturn autoAddInputEmotes`,
  )(
    recent,
    rig.lawBox,
    heldPick,
    (u) => u,
    new Set(['oh']),
    mine,
    async (...a) => void calls.push(['swap', ...a.slice(0, 2)]) || true,
    async (...a) => void calls.push(['add', ...a.slice(0, 2)]) || true,
    new Set(),
    new Map(),
  )
  return { rig, track, auto, calls, mine }
}

const tabbed = async (w) => {
  w.rig.findEmoteMatches('oh')
  await flush()
  return w.rig.findEmoteMatches('oh')
}

describe('holiday emotes first on', () => {
  test('Tab takes the season copy of an owned oh: it ships as the ref, and the send saves nothing', async () => {
    const w = world({ holidayEmotesFirst: true })
    const offered = await tabbed(w)
    expect(offered[0].url).toBe(XMAS.url)
    expect(offered[0].remote).toBe(true)
    w.track(offered[0])
    const shipped = w.rig.lawShip('oh', {}, w.rig.box)
    expect(shipped.refs.oh.url).toBe(XMAS.url)
    expect(shipped.picked).toEqual(['oh'])
    await w.auto('oh')
    expect(w.calls).toEqual([])
    expect(w.mine.get('oh').url).toBe(e('plain').url)
  })

  test('stepping onto the season copy and back to the plain one leaves nothing to save either', async () => {
    const w = await Promise.resolve(world({ holidayEmotesFirst: true }))
    const [xmas, plain] = await tabbed(w)
    w.track(xmas)
    w.track(plain)
    await w.auto('oh')
    expect(w.calls).toEqual([])
  })

  test('the picker tile of the season copy (a click) is not saved either', async () => {
    const w = world({ holidayEmotesFirst: true })
    w.track({ type: 'emote', name: 'oh', url: XMAS.url, source: '7tv', id: 'xmas', remote: true, season: 'christmas' })
    await w.auto('oh')
    expect(w.calls).toEqual([])
  })

  test('a plain catalog pick of another oh still swaps the one you own', async () => {
    const w = world({ holidayEmotesFirst: true })
    const other = e('other')
    w.track({ type: 'emote', name: 'oh', url: other.url, source: '7tv', id: 'other', remote: true })
    await w.auto('oh')
    expect(w.calls).toEqual([['swap', 'oh', other.url]])
  })
})

describe('holiday emotes first off', () => {
  test('nothing seasonal is offered or asked for: the plain oh is the only copy', async () => {
    const w = world({})
    const offered = await tabbed(w)
    expect(offered.map((x) => x.url)).toEqual([e('plain').url])
    expect(offered.some((x) => x.remote)).toBe(false)
    expect(w.rig.asked).toEqual([])
  })
})
