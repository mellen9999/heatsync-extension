/**
 * Cross-tab channel reconciliation in saveConfig — extracted by marker slice
 * from src/multichat/main.js so the test fails loudly if the logic moves.
 */
import { describe, expect, test } from 'bun:test'
import { mcMergeLegs } from '../src/multichat/seed-legs.js'
import { mainSource } from './main-src.js'

const SRC = mainSource()

function slice(startMarker, endMarker) {
  const s = SRC.indexOf(startMarker)
  if (s === -1) throw new Error(`start marker not found: ${startMarker}`)
  const e = SRC.indexOf(endMarker, s)
  if (e === -1) throw new Error(`end marker not found: ${endMarker}`)
  return SRC.slice(s, e)
}

// The union block, lifted verbatim and wrapped in a harness.
const UNION = slice('const stored = (await browser.storage.local.get(STORAGE_KEY))', '\n    } catch {}')

function run({ mine, theirs, lastPersisted }) {
  const persistable = { channels: [...mine] }
  const browser = { storage: { local: { get: async () => ({ cfg: { channels: theirs } }) } } }
  const fn = new Function(
    'persistable',
    'browser',
    'STORAGE_KEY',
    '_lastPersistedChannelKeys',
    '_lastPersistedLegs',
    'mcMergeLegs',
    '_cfgChannelKey',
    `return (async () => { ${UNION} ; return persistable.channels })()`,
  )
  return fn(persistable, browser, 'cfg', lastPersisted, null, mcMergeLegs, key)
}

// the real key, lifted the same way
const key = new Function(`${slice('const _cfgChannelKey =', '\nfunction _rememberPersisted')}\nreturn _cfgChannelKey`)()

describe('saveConfig cross-tab channel union', () => {
  test('adopts a channel another tab added (the lost-update this fixes)', async () => {
    const out = await run({
      mine: [{ id: 'zq7', platform: 'twitch' }],
      theirs: [
        { id: 'zq7', platform: 'twitch' },
        { id: 'st_r7', platform: 'twitch' },
      ],
      lastPersisted: new Set(['twitch:zq7']),
    })
    expect(out.map(key).sort()).toEqual(['twitch:st_r7', 'twitch:zq7'])
  })

  test('a channel WE removed stays removed (no zombie resurrection)', async () => {
    const out = await run({
      mine: [{ id: 'zq7', platform: 'twitch' }],
      theirs: [
        { id: 'zq7', platform: 'twitch' },
        { id: 'st_r7', platform: 'twitch' },
      ],
      lastPersisted: new Set(['twitch:zq7', 'twitch:st_r7']), // we had st_r7, then deleted it
    })
    expect(out.map(key)).toEqual(['twitch:zq7'])
  })

  test('same channel on two platforms is not collapsed', async () => {
    const out = await run({
      mine: [{ id: 'zq7', platform: 'twitch' }],
      theirs: [{ id: 'zq7', platform: 'kick' }],
      lastPersisted: new Set(['twitch:zq7']),
    })
    expect(out.map(key).sort()).toEqual(['kick:zq7', 'twitch:zq7'])
  })

  test('no duplicates when both tabs hold the same list', async () => {
    const same = [
      { id: 'zq7', platform: 'twitch' },
      { id: 'st_r7', platform: 'twitch' },
    ]
    const out = await run({ mine: same, theirs: same, lastPersisted: new Set(same.map(key)) })
    expect(out).toHaveLength(2)
  })

  test('empty storage leaves our list untouched (first-ever write)', async () => {
    const out = await run({ mine: [{ id: 'zq7', platform: 'twitch' }], theirs: [], lastPersisted: null })
    expect(out.map(key)).toEqual(['twitch:zq7'])
  })

  test('null snapshot (first save this session) still adopts their additions', async () => {
    const out = await run({
      mine: [{ id: 'zq7', platform: 'twitch' }],
      theirs: [{ id: 'st_r7', platform: 'twitch' }],
      lastPersisted: null,
    })
    expect(out.map(key).sort()).toEqual(['twitch:st_r7', 'twitch:zq7'])
  })
})

describe("a tab's extra channels through the union", () => {
  const key1 = 'twitch:zq7'
  test("another tab's extras are taken by a tab that has no list of its own", async () => {
    const out = await run({
      mine: [{ id: 'zq7', platform: 'twitch' }],
      theirs: [{ id: 'zq7', platform: 'twitch', more: [{ twitch: 'poke' }] }],
      lastPersisted: new Set([key1]),
    })
    expect(out[0].more).toEqual([{ twitch: 'poke' }])
  })
  test('a list we hold stays ours, an empty one (extras removed on purpose) included', async () => {
    const out = await run({
      mine: [{ id: 'zq7', platform: 'twitch', more: [] }],
      theirs: [{ id: 'zq7', platform: 'twitch', more: [{ twitch: 'poke' }] }],
      lastPersisted: new Set([key1]),
    })
    expect(out[0].more).toEqual([])
    const kept = await run({
      mine: [{ id: 'zq7', platform: 'twitch', more: [{ kick: 'a' }] }],
      theirs: [{ id: 'zq7', platform: 'twitch', more: [{ twitch: 'poke' }] }],
      lastPersisted: new Set([key1]),
    })
    expect(kept[0].more).toEqual([{ kick: 'a' }])
  })
  test('a tab nobody gave extras keeps none', async () => {
    const out = await run({
      mine: [{ id: 'zq7', platform: 'twitch' }],
      theirs: [{ id: 'zq7', platform: 'twitch' }],
      lastPersisted: new Set([key1]),
    })
    expect('more' in out[0]).toBe(false)
  })
})

describe('what the tab knew before its first write', () => {
  // _rememberPersisted lifted with its key: the snapshot loadConfig / onChanged take
  const remember = new Function(
    `let _lastPersistedLegs = null, _lastPersistedChannelKeys = null
     ${slice('const _cfgChannelKey =', '\nasync function _saveConfigNow')}
     return (list) => { _rememberPersisted(list); return _lastPersistedChannelKeys }`,
  )()
  const both = [
    { id: 'zq7', twitch: 'zq7' },
    { id: 'st_r7', twitch: 'st_r7' },
  ]

  test('a tab that never saved removes a channel: it stays removed', async () => {
    const known = remember(both) // loaded at boot
    const out = await run({ mine: [both[0]], theirs: both, lastPersisted: known })
    expect(out.map(key)).toEqual(['twitch:zq7'])
  })

  test("another tab's add it heard about, then removed here: stays removed", async () => {
    remember([both[0]]) // loaded with zq7
    const known = remember(both) // heard st_r7 arrive from another tab
    const out = await run({ mine: [both[0]], theirs: both, lastPersisted: known })
    expect(out.map(key)).toEqual(['twitch:zq7'])
  })

  test('an add it never heard about is still adopted', async () => {
    const known = remember([both[0]])
    const out = await run({ mine: [both[0]], theirs: both, lastPersisted: known })
    expect(out.map(key).sort()).toEqual(['twitch:st_r7', 'twitch:zq7'])
  })

  test('loadConfig and the cross-tab handler both take the snapshot', () => {
    const load = slice('async function loadConfig()', 'config = {')
    expect(load).toContain('_rememberPersisted(_raw?.channels)')
    expect(slice('config.channels = mcKeepChannelObjects', 'updateTabBar()')).toContain(
      '_rememberPersisted(newChannels)',
    )
  })
})

describe('our own write coming back is told apart by content', () => {
  const echo = new Function(
    `${slice('const OWN_WRITES_KEPT', '// What this tab last knew storage to hold')}
     return { wrote: (v) => _noteOwnWrite(JSON.stringify(v)), is: _isOwnConfigEcho }`,
  )()
  const a = { enabled: true, channels: [{ id: 'zq7', twitch: 'zq7' }] }
  const b = { enabled: true, channels: [] }

  test('our write is our echo; another tab’s is not', () => {
    echo.wrote(a)
    expect(echo.is(structuredClone(a))).toBe(true)
    expect(echo.is(b)).toBe(false)
    expect(echo.is(undefined)).toBe(false)
  })

  test('a save that changed nothing does not swallow the next real change', () => {
    echo.wrote(a)
    echo.wrote(a) // no-op save: chrome fires no onChanged for it
    expect(echo.is(b)).toBe(false) // the other tab's removal still applies
  })

  test('no skip-next flag is left in the handler', () => {
    expect(SRC).not.toContain('_skipNextConfigSync')
    expect(SRC).toContain('if (!_isOwnConfigEcho(changes.heatsync_multichat.newValue))')
  })
})
