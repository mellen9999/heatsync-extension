// Holiday emotes first offers the season's own picture of a name (the christmas `oh`). Taking it with Tab or the
// picker is this line's pick: it ships as the line's ref. A send never saves the season copy: 12-25 it swapped it over
// the plain `oh` you owned (or added it), so the word drew christmas for everyone who reads your set, setting off
// too. What it saves is the plain copy the season copy stands beside, a search answer, by the normal rules of an add:
// nothing the room, you or the globals already give, nothing swapped, blocks and no-account saves as ever.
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
// what the catalog search answers for `oh`: a plain copy (no season) of the name
const SEARCH = { name: 'oh', url: 'https://cdn.7tv.app/emote/plainsearch/1x.webp', provider: '7tv', id: 'plainsearch' }
const flush = () => new Promise((r) => setTimeout(r, 0))
afterEach(() => setSystemTime())

// opts: own (you hold a plain oh), room (the room holds a plain oh), blocked, search (the search answers the plain copy)
function world(settings, { own = false, room = false, blocked = false, search = true } = {}) {
  setSystemTime(new Date('2026-12-25T12:00:00'))
  const mine = new Map(own ? [['oh', e('plain')]] : [])
  const rig = lawOfferRig({
    viewerPersonalEmotes: mine,
    channelEmoteCaches: { 'chan-a': new Map(room ? [['oh', e('roomplain', { state: 'channel' })]] : []) },
  })
  rig.legs = room ? { twitch: 'chan-a' } : {}
  rig.settings = settings
  rig.variants = (msg) => ({ variants: Object.fromEntries(msg.names.map((n) => [n, n === 'oh' ? XMAS : null])) })
  rig.acState._catalog = search ? [rig.lawCatalogEmote(SEARCH)] : null
  const recent = new Map()
  const track = new Function(
    'lawPin',
    'lawFilePlain',
    'recentRemoteCompletions',
    'REMOTE_COMPLETION_CAP',
    `${carve('function trackCompletionForAutoAdd(')}\nreturn trackCompletionForAutoAdd`,
  )(rig.lawPin, rig.lawFilePlain, recent, 300)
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
    'blockedEmoteNames',
    'emoteIsBlocked',
    `${carve('function autoAddInputEmotes(')}\nreturn autoAddInputEmotes`,
  )(
    recent,
    rig.lawBox,
    heldPick,
    (u) => u,
    new Set(own ? ['oh'] : []),
    mine,
    async (...a) => void calls.push(['swap', ...a.slice(0, 2)]) || true,
    async (...a) => void calls.push(['add', ...a.slice(0, 2)]) || true,
    new Set(),
    new Map(),
    new Set(blocked ? ['oh'] : []),
    (name) => blocked && name === 'oh',
  )
  return { rig, track, auto, calls, mine }
}

const tabbed = async (w) => {
  w.rig.findEmoteMatches('oh', { catalog: w.rig.acState._catalog })
  await flush()
  return w.rig.findEmoteMatches('oh', { catalog: w.rig.acState._catalog })
}
const takeSeason = async (w) => {
  const offered = await tabbed(w)
  const xmas = offered.find((m) => m.url === XMAS.url)
  expect(xmas?.remote).toBe(true)
  w.track(xmas)
  return xmas
}

describe('holiday emotes first on', () => {
  test('the season copy of an oh you do not own: it ships as the ref, the plain search answer is what is saved', async () => {
    const w = world({ holidayEmotesFirst: true })
    await takeSeason(w)
    const shipped = w.rig.lawShip('oh', w.rig.legs, w.rig.box)
    expect(shipped.refs.oh.url).toBe(XMAS.url)
    expect(shipped.picked).toEqual(['oh'])
    await w.auto('oh')
    expect(w.calls).toEqual([['add', 'oh', SEARCH.url]])
  })

  test('the pick carries the plain copy it stood beside, and the wire does not', async () => {
    const w = world({ holidayEmotesFirst: true })
    await takeSeason(w)
    const [pick] = heldPick('oh', w.rig.box)
    expect(pick.season).toBe('christmas')
    expect(pick.plain).toMatchObject({ name: 'oh', url: SEARCH.url, provider: '7tv' })
    expect(JSON.stringify(w.rig.lawShip('oh', w.rig.legs, w.rig.box).refs)).not.toContain('plainsearch')
  })

  test('the room already has a plain oh: nothing is saved', async () => {
    const w = world({ holidayEmotesFirst: true }, { room: true })
    await takeSeason(w)
    await w.auto('oh')
    expect(w.calls).toEqual([])
  })

  test('you own an oh: it is not swapped and nothing is added', async () => {
    const w = world({ holidayEmotesFirst: true }, { own: true })
    await takeSeason(w)
    await w.auto('oh')
    expect(w.calls).toEqual([])
    expect(w.mine.get('oh').url).toBe(e('plain').url)
  })

  test('a plain copy you blocked is not saved', async () => {
    const w = world({ holidayEmotesFirst: true }, { blocked: true })
    await takeSeason(w)
    await w.auto('oh')
    expect(w.calls).toEqual([])
  })

  test('stepping off the season copy onto another oh files that one instead', async () => {
    const w = world({ holidayEmotesFirst: true })
    await takeSeason(w)
    const other = e('other')
    w.track({ type: 'emote', name: 'oh', url: other.url, source: '7tv', id: 'other', remote: true })
    await w.auto('oh')
    expect(w.calls).toEqual([['add', 'oh', other.url]])
  })

  test('the picker click on the season tile saves the plain tile beside it, or nothing when it has none', async () => {
    const w = world({ holidayEmotesFirst: true }, { search: false })
    const tile = {
      type: 'emote',
      name: 'oh',
      url: XMAS.url,
      source: '7tv',
      id: 'xmas',
      remote: true,
      season: 'christmas',
    }
    w.rig.remote.set('oh#xmas', { url: XMAS.url, provider: '7tv', id: 'xmas', season: 'christmas' })
    w.track(tile)
    await w.auto('oh')
    expect(w.calls).toEqual([])
    w.rig.remote.set('oh#plainsearch', { url: SEARCH.url, provider: '7tv', id: 'plainsearch' })
    w.track(tile)
    await w.auto('oh')
    expect(w.calls).toEqual([['add', 'oh', SEARCH.url]])
  })

  test('a plain catalog pick of another oh still swaps the one you own', async () => {
    const w = world({ holidayEmotesFirst: true }, { own: true })
    const other = e('other')
    w.track({ type: 'emote', name: 'oh', url: other.url, source: '7tv', id: 'other', remote: true })
    await w.auto('oh')
    expect(w.calls).toEqual([['swap', 'oh', other.url]])
  })
})

describe('holiday emotes first off', () => {
  test('nothing seasonal is offered or asked for, and a plain search pick is added as ever', async () => {
    const w = world({})
    const offered = await tabbed(w)
    expect(offered.map((x) => x.url)).toEqual([SEARCH.url])
    expect(w.rig.asked).toEqual([])
    w.track(offered[0])
    await w.auto('oh')
    expect(w.calls).toEqual([['add', 'oh', SEARCH.url]])
  })
})
