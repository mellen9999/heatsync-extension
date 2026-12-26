import { describe, expect, test } from 'bun:test'
import {
  mcHealEntries,
  mcHealKey,
  mcLegsOffAfterEdit,
  mcMergeLegs,
  mcPruneGhostKick,
  mcSeedAdoptLegs,
  mcWriteLegsOff,
} from '../src/multichat/seed-legs.js'
import { mainSource } from './main-src.js'

const reply =
  (body, ok = true) =>
  async () =>
    ok ? body : null

describe('first-run seed adopts the same-name other leg', () => {
  test('probe says a streamer: twitch seed gains kick', async () => {
    const e = { id: 'x', twitch: 'x', kick: '', youtube: '' }
    expect(await mcSeedAdoptLegs(e, reply({ exists: true, streamer: true }))).toEqual(['kick'])
    expect(e.kick).toBe('x')
  })
  test('probe says live (not exists): kick seed gains twitch', async () => {
    const e = { id: 'x', twitch: '', kick: 'x', youtube: '' }
    await mcSeedAdoptLegs(e, reply({ isLive: true }))
    expect(e.twitch).toBe('x')
  })
  test('negative probe, http error and throw all stay single-leg', async () => {
    for (const f of [
      reply({ exists: false, isLive: false }),
      reply({}, false),
      async () => {
        throw new Error('off')
      },
    ]) {
      const e = { id: 'x', twitch: 'x', kick: '', youtube: '' }
      expect(await mcSeedAdoptLegs(e, f)).toEqual([])
      expect(e.kick).toBe('')
    }
  })
  test('probes the missing platform by name through the background relay path', async () => {
    let seen
    await mcSeedAdoptLegs({ twitch: 'a_b', kick: '' }, async (path) => {
      seen = path
      return null
    })
    expect(seen).toBe('/api/live/info?platform=kick&channel=a_b')
  })
  test('a three-leg entry is never probed', async () => {
    let n = 0
    await mcSeedAdoptLegs({ twitch: 'x', kick: 'x', youtube: 'https://www.youtube.com/@x/live' }, async () => {
      n++
      return { ok: false }
    })
    expect(n).toBe(0)
  })
})

describe('storage merge never loses a leg', () => {
  test('existing two-leg + kick-only incoming stays two-leg', () => {
    const mine = { id: 'x', twitch: '', kick: 'x', youtube: '' }
    mcMergeLegs(mine, { id: 'x', twitch: 'x', kick: 'x', youtube: '' }, null)
    expect(mine.twitch).toBe('x')
  })
  test('a leg another tab added (differs from last persisted) is adopted', () => {
    const mine = { id: 'x', twitch: 'x', kick: '' }
    mcMergeLegs(mine, { twitch: 'x', kick: 'x' }, { twitch: 'x', kick: '' })
    expect(mine.kick).toBe('x')
  })
  test('a leg we removed on purpose stays removed', () => {
    const mine = { id: 'x', twitch: 'x', kick: '' }
    mcMergeLegs(mine, { twitch: 'x', kick: 'x' }, { twitch: 'x', kick: 'x' })
    expect(mine.kick).toBe('')
  })
})

const src = mainSource()

describe('wiring', () => {
  test('seed calls the adopt probe and save merges legs', () => {
    expect(src).toContain('_adoptSeedLegs(config.channels[0])')
    expect(src).toContain('_healAttempted.add(mcHealKey(config.channels[0]))')
    expect(src).toContain('mcMergeLegs(m, c, prevById?.get(k))')
  })
})

describe('heal-on-load for existing single-leg entries', () => {
  test('probes exactly the entries missing a leg with a name to ask about, once per session', async () => {
    const entries = [
      { id: 'a', twitch: 'a', kick: '' },
      { id: 'b', twitch: '', kick: 'b' },
      { id: 'c', twitch: 'c', kick: 'c', youtube: 'https://www.youtube.com/@c/live' },
      { id: 'd', twitch: '', kick: '' },
      { id: 'e', twitch: 'e', kick: 'e', youtube: '', legsOff: ['youtube'] },
    ]
    const seen = []
    const attempted = new Set()
    expect(await mcHealEntries(entries, async (e) => seen.push(e.id), attempted)).toBe(2)
    expect(attempted.has(mcHealKey(entries[0]))).toBe(true)
    expect(seen.sort()).toEqual(['a', 'b'])
    expect(await mcHealEntries(entries, async (e) => seen.push(e.id), attempted)).toBe(0)
    expect(seen.length).toBe(2)
  })
  test('never more than 3 probes in flight; one failure does not stop the rest', async () => {
    const entries = Array.from({ length: 8 }, (_, i) => ({ id: `c${i}`, twitch: `c${i}`, kick: '' }))
    let live = 0
    let peak = 0
    let done = 0
    await mcHealEntries(
      entries,
      async (e) => {
        live++
        peak = Math.max(peak, live)
        await new Promise((r) => setTimeout(r, 2))
        live--
        done++
        if (e.id === 'c1') throw new Error('x')
      },
      new Set(),
    )
    expect(peak).toBeLessThanOrEqual(3)
    expect(done).toBe(8)
  })
  test('wired into loadConfig', () => {
    expect(src).toContain('mcHealEntries(config.channels, _adoptSeedLegs, _healAttempted)')
  })
})

describe('a parked kick name is not a leg', () => {
  const info = (map) => async (path) => map[new URL(path, 'https://x').searchParams.get('channel')] ?? null

  test('the seed does not adopt a kick channel that only exists', async () => {
    for (const body of [{ exists: true, streamer: false }, { exists: true }]) {
      const e = { id: 'nl_vorbo', twitch: 'nl_vorbo', kick: '', youtube: '' }
      expect(await mcSeedAdoptLegs(e, reply(body))).toEqual([])
      expect(e.kick).toBe('')
    }
  })
  test('a guessed saved leg on a parked name is dropped once, with its kick send choice', async () => {
    const ghost = { id: 'a', twitch: 'nl_vorbo', kick: 'nl_vorbo', sendTargets: { kick: true, twitch: true } }
    const real = { id: 'b', twitch: 'zq7', kick: 'zq7' }
    const checked = new Set()
    const f = info({ nl_vorbo: { exists: true, streamer: false }, zq7: { exists: true, streamer: true } })
    const dropped = await mcPruneGhostKick([ghost, real], f, checked)
    expect(dropped.map((d) => [d.entry.id, d.kick])).toEqual([['a', 'nl_vorbo']])
    expect(ghost).toMatchObject({ kick: '', sendTargets: { twitch: true } })
    expect(real.kick).toBe('zq7')
    expect(await mcPruneGhostKick([ghost, real], f, checked)).toEqual([])
  })
  test('typed legs, own-name legs and a kick that did not say are kept', async () => {
    const typed = { id: 'a', twitch: 'nl_vorbo', kick: 'nl_vorbo', kickExplicit: true }
    const own = { id: 'b', twitch: 'vorbo', kick: 'nl_vorbo' }
    const maybe = { id: 'c', twitch: 'quiet', kick: 'quiet' }
    const f = info({ nl_vorbo: { streamer: false }, quiet: { exists: true } })
    expect(await mcPruneGhostKick([typed, own, maybe], f, new Set())).toEqual([])
    expect([typed.kick, own.kick, maybe.kick]).toEqual(['nl_vorbo', 'nl_vorbo', 'quiet'])
  })
})

// what /api/live/info said for theburntpeanut on 12-26: all three legs named, on every platform's answer but youtube's
const NAMES = { youtube: 'theburntpeanut', twitch: 'theburntpeanut', kick: 'theburntpeanut' }
const LIVE = { isLive: true, exists: true, platformUsernames: NAMES }
const byPlatform =
  (map, seen = []) =>
  async (path) => {
    const q = new URL(path, 'https://x').searchParams
    seen.push(`${q.get('platform')}:${q.get('channel')}`)
    return map[q.get('platform')] ?? null
  }

describe('youtube is adopted when heatsync names it', () => {
  test('a kick-only tab gains twitch and youtube (the 12-26 report)', async () => {
    const e = { id: 'theburntpeanut', twitch: '', kick: 'theburntpeanut', youtube: '' }
    const f = byPlatform({ kick: { ...LIVE, streamer: true }, twitch: LIVE })
    expect(await mcSeedAdoptLegs(e, f)).toEqual(['twitch', 'youtube'])
    expect(e).toMatchObject({ twitch: 'theburntpeanut', youtube: 'https://www.youtube.com/@theburntpeanut/live' })
  })
  test('a twitch-only tab gains kick (a streamer) and youtube', async () => {
    const e = { id: 'x', twitch: 'x', kick: '', youtube: '' }
    const f = byPlatform({
      twitch: { ...LIVE, platformUsernames: { ...NAMES, twitch: 'x', kick: 'x', youtube: 'xyt' } },
      kick: { ...LIVE, streamer: true },
    })
    expect(await mcSeedAdoptLegs(e, f)).toEqual(['kick', 'youtube'])
    expect(e.youtube).toBe('https://www.youtube.com/@xyt/live')
  })
  test('a two-leg tab gains only youtube, from one probe', async () => {
    const e = { id: 'x', twitch: 'x', kick: 'x', youtube: '' }
    const seen = []
    expect(await mcSeedAdoptLegs(e, byPlatform({ twitch: LIVE }, seen))).toEqual(['youtube'])
    expect(seen).toEqual(['twitch:x'])
  })
  test('no youtube name in the answer: no youtube leg, never the twitch name guessed', async () => {
    const e = { id: 'x', twitch: 'x', kick: 'x', youtube: '' }
    expect(await mcSeedAdoptLegs(e, byPlatform({ twitch: { isLive: true, exists: true } }))).toEqual([])
    expect(e.youtube).toBe('')
  })
  test('a youtube name that is not a handle is not taken', async () => {
    const e = { id: 'x', twitch: 'x', kick: 'x', youtube: '' }
    const bad = { ...LIVE, platformUsernames: { ...NAMES, youtube: 'a b\r\nc' } }
    expect(await mcSeedAdoptLegs(e, byPlatform({ twitch: bad }))).toEqual([])
  })
  test('a kick leg named by heatsync still needs a streamer', async () => {
    const e = { id: 'x', twitch: 'x', kick: '', youtube: '' }
    const f = byPlatform({ twitch: LIVE, kick: { exists: true, streamer: false } })
    expect(await mcSeedAdoptLegs(e, f)).toEqual(['youtube'])
    expect(e.kick).toBe('')
  })
})

describe('a youtube page tab adopts twitch and kick', () => {
  const yt = (h) => `https://www.youtube.com/@${h}/live`
  test('a youtube-only @handle tab gains the legs heatsync confirms', async () => {
    const e = { id: 'peanut', twitch: '', kick: '', youtube: yt('peanut') }
    const f = byPlatform({ twitch: LIVE, kick: { ...LIVE, streamer: true } })
    expect(await mcSeedAdoptLegs(e, f)).toEqual(['twitch', 'kick'])
    expect(e).toMatchObject({ twitch: 'theburntpeanut', kick: 'theburntpeanut', youtube: yt('peanut') })
  })
  test('the same-name rule: no answer naming it, the handle is the twitch name only when twitch says it exists', async () => {
    const e = { id: 'h', twitch: '', kick: '', youtube: yt('h') }
    expect(await mcSeedAdoptLegs(e, byPlatform({ twitch: { exists: true }, kick: { exists: true } }))).toEqual([
      'twitch',
    ])
    expect(e.kick).toBe('')
  })
  test('a channel-id youtube tab has no handle to ask about: nothing is probed', async () => {
    const seen = []
    const e = { id: 'u', twitch: '', kick: '', youtube: 'https://www.youtube.com/channel/UCabc/live' }
    expect(await mcSeedAdoptLegs(e, byPlatform({ twitch: LIVE }, seen))).toEqual([])
    expect(seen).toEqual([])
  })
})

describe('a failed probe leaves the tab alone', () => {
  test('null, http error and throw add nothing, on a kick page tab', async () => {
    for (const f of [
      async () => null,
      async () => ({}),
      async () => {
        throw new Error('off')
      },
    ]) {
      const e = { id: 'x', twitch: '', kick: 'x', youtube: '' }
      expect(await mcSeedAdoptLegs(e, f)).toEqual([])
      expect(e).toEqual({ id: 'x', twitch: '', kick: 'x', youtube: '' })
    }
  })
  test('the anchor probe failing still lets a same-name twitch probe confirm', async () => {
    const e = { id: 'x', twitch: '', kick: 'x', youtube: '' }
    const f = async (path) => (path.includes('platform=twitch') ? { exists: true } : null)
    expect(await mcSeedAdoptLegs(e, f)).toEqual(['twitch'])
  })
})

describe('a leg the viewer cleared stays cleared', () => {
  test('a marked leg is not adopted and not even probed for', async () => {
    const e = { id: 'x', twitch: '', kick: 'x', youtube: '', legsOff: ['twitch', 'youtube'] }
    expect(await mcSeedAdoptLegs(e, byPlatform({ kick: { ...LIVE, streamer: true }, twitch: LIVE }))).toEqual([])
    expect(e).toMatchObject({ twitch: '', youtube: '' })
  })
  test('a leg marked while the answer was in flight is not put back', async () => {
    const e = { id: 'x', twitch: 'x', kick: 'x', youtube: '' }
    await mcSeedAdoptLegs(e, async () => {
      e.legsOff = ['youtube']
      return LIVE
    })
    expect(e.youtube).toBe('')
  })
  test('an entry with every leg either present or cleared is not healed', async () => {
    const seen = []
    const entries = [{ id: 'x', twitch: 'x', kick: '', youtube: '', legsOff: ['kick', 'youtube'] }]
    await mcHealEntries(entries, async (e) => seen.push(e.id), new Set())
    expect(seen).toEqual([])
  })
  test('the dialog marks a cleared leg, unmarks a typed one, never marks a leg that was never there', () => {
    const was = { twitch: 'x', kick: '', youtube: 'https://www.youtube.com/@x/live' }
    expect(mcLegsOffAfterEdit(undefined, was, { twitch: 'x', kick: '', youtube: '' })).toEqual(['youtube'])
    expect(
      mcLegsOffAfterEdit(['youtube'], { ...was, youtube: '' }, { ...was, youtube: 'https://www.youtube.com/@x/live' }),
    ).toEqual([])
    expect(mcLegsOffAfterEdit(['kick'], was, was)).toEqual(['kick'])
    expect(mcLegsOffAfterEdit(undefined, was, was)).toEqual([])
  })
  test('the marker is written by the channel dialog and rides the save', () => {
    const cm = Bun.file(new URL('../src/multichat/channel-mgmt.js', import.meta.url))
    return cm.text().then((t) => {
      expect(t).toMatch(/mcLegsOffAfterEdit\(\s*ch\.legsOff/)
      expect(t).toContain('ch.legsOff = legsOff')
    })
  })
})

describe('heal runs again for a list that arrives with fewer legs', () => {
  test('same id, fewer legs = a new question; the same list again is not', async () => {
    const attempted = new Set()
    const seen = []
    const run = (e) => mcHealEntries([e], async (x) => seen.push(x.id), attempted)
    expect(await run({ id: 'x', twitch: 'x', kick: '', youtube: '' })).toBe(1)
    expect(await run({ id: 'x', twitch: 'x', kick: '', youtube: '' })).toBe(0)
    expect(await run({ id: 'x', twitch: '', kick: 'x', youtube: '' })).toBe(1)
  })
  test('the sync handler asks again after the list is replaced', () => {
    const i = src.indexOf('reconcileLegs() // the tabs')
    expect(src.slice(i, i + 400)).toContain('mcHealEntries(config.channels, _adoptSeedLegs, _healAttempted)')
  })
})

describe('legsOff is always written, as the synced list needs', () => {
  test('every entry gets it, [] when empty, in twitch/kick/youtube order', () => {
    const list = [
      { id: 'a', twitch: 'a' },
      { id: 'b', kick: 'b', legsOff: ['youtube', 'twitch'] },
      { id: 'c', legsOff: 'twitch' },
      { id: 'd', legsOff: ['twitch', 'bogus'] },
    ]
    mcWriteLegsOff(list)
    expect(list.map((e) => e.legsOff)).toEqual([[], ['twitch', 'youtube'], [], ['twitch']])
  })
  test('a list that is not a list, and entries that are not objects, are left alone', () => {
    expect(mcWriteLegsOff(null)).toBe(null)
    expect(() => mcWriteLegsOff([null, 'x', 3])).not.toThrow()
  })
  test('saveConfig writes it before it syncs, and the dialog writes [] rather than deleting', async () => {
    const i = src.indexOf('function saveConfig()')
    expect(src.slice(i, i + 200)).toContain('mcWriteLegsOff(config.channels)')
    const t = await Bun.file(new URL('../src/multichat/channel-mgmt.js', import.meta.url)).text()
    expect(t).toContain('ch.legsOff = legsOff')
    expect(t).not.toContain('delete ch.legsOff')
  })
})
