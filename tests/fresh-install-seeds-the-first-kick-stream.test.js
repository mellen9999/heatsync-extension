/**
 * A fresh install saves the first stream it opens, on kick as on twitch: main-storage.js's
 * first-run seed. The nightly s16 said "kick: a fresh install did not save the first stream it
 * opened" on 12-17..12-19, but its kick round started on the twitch round's saved list, so the list
 * was not empty and no seed was due. This runs the real seed block on each site with an empty
 * list, and on a list that is not empty, where it must add nothing.
 */
import { describe, expect, test } from 'bun:test'
import { hsLiveChannelEntry, parseYoutubeChannelType } from '../src/lib/utils.js'
import { mcHealKey } from '../src/multichat/seed-legs.js'

const SRC = await Bun.file(new URL('../src/multichat/main-storage.js', import.meta.url)).text()
const a = SRC.indexOf('    // First-run seed:')
const b = SRC.indexOf('    // Heal saved entries missing')
if (a < 0 || b < a) throw new Error('first-run seed markers moved in main-storage.js')
const SEED = SRC.slice(a, b)

function run(hostname, current, channels = [], where = {}) {
  const config = { channels: [...channels] }
  let saves = 0
  const adopted = []
  new Function(
    'config',
    'location',
    'getCurrentChannel',
    'saveConfig',
    '_adoptSeedLegs',
    'hsLiveChannelEntry',
    'parseYoutubeChannelType',
    '_healAttempted',
    'mcHealKey',
    SEED,
  )(
    config,
    { hostname, pathname: '/', search: '', ...where },
    () => current,
    () => saves++,
    (e) => adopted.push(e.id),
    hsLiveChannelEntry,
    parseYoutubeChannelType,
    new Set(),
    mcHealKey,
  )
  return { channels: config.channels, saves, adopted }
}

describe('a fresh install saves the first stream it opens', () => {
  test('on kick: the stream is saved with its kick leg, and its other legs are asked for', () => {
    const r = run('kick.com', 'somestreamer')
    expect(r.channels).toEqual([{ id: 'somestreamer', twitch: '', kick: 'somestreamer', youtube: '' }])
    expect(r.saves).toBe(1)
    expect(r.adopted).toEqual(['somestreamer'])
  })
  test('on twitch: the same, with its twitch leg', () => {
    const r = run('www.twitch.tv', 'somestreamer')
    expect(r.channels).toEqual([{ id: 'somestreamer', twitch: 'somestreamer', kick: '', youtube: '' }])
    expect(r.saves).toBe(1)
  })
  test('kick and twitch seed the same shape, the leg aside', () => {
    const k = run('kick.com', 'x').channels[0]
    const t = run('www.twitch.tv', 'x').channels[0]
    expect(Object.keys(k).sort()).toEqual(Object.keys(t).sort())
    expect({ ...k, kick: '' }).toEqual({ ...t, twitch: '' })
  })
  test('on a youtube @handle page: the stream is saved with its youtube leg, and its other legs are asked for', () => {
    const r = run('www.youtube.com', 'somestreamer', [], { pathname: '/@SomeStreamer/live' })
    expect(r.channels).toEqual([
      { id: 'somestreamer', twitch: '', kick: '', youtube: 'https://www.youtube.com/@somestreamer/live' },
    ])
    expect(r.saves).toBe(1)
    expect(r.adopted).toEqual(['somestreamer'])
  })
  test('a youtube watch page names a video, not a channel: nothing is seeded', () => {
    const r = run('www.youtube.com', 'dQw4w9WgXcQ', [], { pathname: '/watch', search: '?v=dQw4w9WgXcQ' })
    expect(r.channels).toEqual([])
    expect(r.saves).toBe(0)
  })
  test('not a fresh install (something saved already): nothing is added on either site', () => {
    const saved = [{ id: 'other', twitch: 'other', kick: '', youtube: '' }]
    for (const host of ['kick.com', 'www.twitch.tv', 'www.youtube.com']) {
      const r = run(host, 'somestreamer', saved)
      expect(r.channels).toEqual(saved)
      expect(r.saves).toBe(0)
    }
  })
  test('a page that is not a channel (home, directory) seeds nothing', () => {
    expect(run('kick.com', null).channels).toEqual([])
    expect(run('kick.com', null).saves).toBe(0)
  })
})
