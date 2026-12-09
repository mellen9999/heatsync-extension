/**
 * fetchHealth's outgoing query string (chrome/background.js).
 *
 * The surface buffer is only worth anything if it reaches the wire, and this is
 * the contract with server/routes/extension-health.ts: `s` is validated there
 * against /^[a-z]{2,12}(,[a-z]{2,12}){0,4}$/ and each name counted once per
 * install per day. A drift on either side silently produces a counter that
 * reads zero forever, which is the exact failure this whole path exists to
 * stop — so the shape is asserted here rather than assumed.
 *
 * background.js is not part of the src/ build pipeline and registers listeners
 * at the top level, so it cannot be imported; its real source is sliced out and
 * evaluated against stubs, the same harness pattern tests/background-helpers.js
 * uses.
 */

import { describe, expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'

const BG_SRC = bgSource()

// The server's own regex, copied deliberately: this test's job is to catch the
// two sides drifting apart, which a shared constant would hide.
const SERVER_S_RE = /^[a-z]{2,12}(,[a-z]{2,12}){0,4}$/

function sliceBetween(marker, endMarker) {
  const start = BG_SRC.indexOf(marker)
  if (start === -1) throw new Error(`marker not found: ${marker} — background.js drifted`)
  const end = BG_SRC.indexOf(endMarker, start)
  if (end === -1) throw new Error(`end marker not found: ${endMarker} — background.js drifted`)
  return BG_SRC.slice(start, end)
}

// HEALTH_URL through to fetchHealth covers the constants, getInstallId and the
// surface buffer helpers in one slice.
const PRELUDE_SRC = sliceBetween('const HEALTH_URL =', 'async function fetchHealth()')
const FETCH_HEALTH_SRC = sliceBetween('async function fetchHealth()', '\n// A cached kill/disabled')

function makeHarness({
  pending = [],
  follows = [],
  ok = true,
  installType,
  installedDay,
  checkin,
  firefoxGranted,
} = {}) {
  const store = pending.length ? { hs_surfaces_pending: [...pending] } : {}
  if (follows.length) store.hs_follow_outcomes_pending = [...follows]
  if (checkin !== undefined) store.hs_checkin = checkin
  if (installedDay !== undefined) store.hs_installed_day = installedDay
  const urls = []
  const browser = {
    storage: {
      local: {
        get: async (keys) => {
          const out = {}
          for (const k of keys) if (k in store) out[k] = store[k]
          return out
        },
        set: async (obj) => Object.assign(store, obj),
        remove: async (k) => {
          delete store[k]
        },
      },
    },
    runtime: {
      getManifest: () => ({ version: '1.7.64' }),
      ...(firefoxGranted !== undefined && { getBrowserInfo: async () => ({}) }),
    },
    ...(firefoxGranted !== undefined && { permissions: { contains: async () => firefoxGranted } }),
    ...(installType && { management: { getSelf: async () => ({ installType }) } }),
  }
  const fetchWithTimeout = async (url) => {
    urls.push(url)
    return {
      ok,
      json: async () => ({ v: 1, ext_min: '0.0.0', ext_hard_min: null, kill: false, disabled: [], msg: null }),
    }
  }
  const api = new Function(
    'browser',
    'fetchWithTimeout',
    'crypto',
    `${PRELUDE_SRC}\n${FETCH_HEALTH_SRC}\nreturn { fetchHealth, takePendingSurfaces, takePending, FOLLOW_NAMES, noteFollowOutcome, stampInstallDay }`,
  )(browser, fetchWithTimeout, { randomUUID: () => 'install-fixed-id' })
  return { ...api, urls, store, pendingFollows: () => api.takePending('hs_follow_outcomes_pending', api.FOLLOW_NAMES) }
}

describe('fetchHealth — surface names on the wire', () => {
  test('sends pending surfaces as a comma-joined s=, in the shape the server accepts', async () => {
    const h = makeHarness({ pending: ['feed', 'dm'] })
    await h.fetchHealth()
    const q = new URL(h.urls[0]).searchParams
    expect(q.get('id')).toBe('install-fixed-id')
    expect(q.get('v')).toBe('1.7.64')
    expect(q.get('s')).toBe('feed,dm')
    expect(SERVER_S_RE.test(q.get('s'))).toBe(true)
  })

  test('every allowed name at once still passes the server regex', async () => {
    const h = makeHarness({ pending: ['multichat', 'feed', 'dm', 'mentions'] })
    await h.fetchHealth()
    expect(SERVER_S_RE.test(new URL(h.urls[0]).searchParams.get('s'))).toBe(true)
  })

  test('omits s= entirely when nothing was opened', async () => {
    const h = makeHarness()
    await h.fetchHealth()
    expect(new URL(h.urls[0]).searchParams.has('s')).toBe(false)
  })

  test('a counted surface is not sent twice', async () => {
    const h = makeHarness({ pending: ['feed'] })
    await h.fetchHealth()
    await h.fetchHealth()
    expect(new URL(h.urls[1]).searchParams.has('s')).toBe(false)
  })

  // Undercounting the feed is the one direction that would mislead: it reads
  // as "nobody opened it", which is the conclusion being tested for.
  test('a failed poll keeps the names for the next one', async () => {
    const h = makeHarness({ pending: ['feed'], ok: false })
    await h.fetchHealth()
    expect(await h.takePendingSurfaces()).toEqual(['feed'])
  })

  // A dev build or headless fresh profile mints a new id per run; counted, they
  // read as growth. The poll itself must still go out: it carries the kill-switch.
  test('an unpacked install polls but is never counted', async () => {
    const h = makeHarness({ pending: ['feed'], installType: 'development' })
    await h.fetchHealth()
    expect(h.urls).toEqual(['https://heatsync.org/api/extension/health'])
    expect(await h.takePendingSurfaces()).toEqual(['feed'])
  })

  // The settings switch (system > privacy). Chromium has no browser-level
  // data permission, so this is its opt-out; the poll still goes out plain.
  test('the check-in switch off: polls plain, sends no id, keeps the surfaces unsent', async () => {
    const h = makeHarness({ pending: ['feed'], installType: 'normal', checkin: false })
    await h.fetchHealth()
    expect(h.urls).toEqual(['https://heatsync.org/api/extension/health'])
    expect(await h.takePendingSurfaces()).toEqual(['feed'])
  })

  test('the check-in switch on, or never touched, is counted as before', async () => {
    for (const checkin of [true, undefined]) {
      const h = makeHarness({ installType: 'normal', checkin })
      await h.fetchHealth()
      expect(new URL(h.urls[0]).searchParams.get('id')).toBe('install-fixed-id')
    }
  })

  test('firefox: the switch off stops it even with the data permission granted; permission still required with it on', async () => {
    const off = makeHarness({ installType: 'normal', checkin: false, firefoxGranted: true })
    await off.fetchHealth()
    expect(off.urls).toEqual(['https://heatsync.org/api/extension/health'])
    const denied = makeHarness({ installType: 'normal', firefoxGranted: false })
    await denied.fetchHealth()
    expect(denied.urls).toEqual(['https://heatsync.org/api/extension/health'])
    const ok = makeHarness({ installType: 'normal', firefoxGranted: true })
    await ok.fetchHealth()
    expect(new URL(ok.urls[0]).searchParams.get('id')).toBe('install-fixed-id')
  })

  test('a store install is counted', async () => {
    const h = makeHarness({ installType: 'normal' })
    await h.fetchHealth()
    expect(new URL(h.urls[0]).searchParams.get('id')).toBe('install-fixed-id')
  })
})

// The server's own regex for `f` and its closed list (server/lib/funnel-steps.ts EXT_FOLLOW_REPORTS), copied
// deliberately like the one above: this is the test that catches the two sides drifting apart.
const SERVER_F_RE = /^[a-z]{2,16}(,[a-z]{2,16}){0,6}$/
const SERVER_F_NAMES = [
  'twitchok',
  'twitchrefused',
  'twitchqueued',
  'twitchtwofa',
  'kickok',
  'kickrefused',
  'kickqueued',
]

describe('fetchHealth — follow outcomes on the wire', () => {
  test('sends buffered outcomes as f=, in the shape the server accepts, and clears them', async () => {
    const h = makeHarness({ follows: ['twitchrefused', 'kickok'] })
    await h.fetchHealth()
    const f = new URL(h.urls[0]).searchParams.get('f')
    expect(f).toBe('twitchrefused,kickok')
    expect(SERVER_F_RE.test(f)).toBe(true)
    await h.fetchHealth()
    expect(new URL(h.urls[1]).searchParams.has('f')).toBe(false)
  })

  test('every name the server knows survives the buffer, and an unknown one is never buffered', async () => {
    const h = makeHarness()
    for (const n of [...SERVER_F_NAMES, 'evil', 'twitchok2', '']) await h.noteFollowOutcome(n)
    await h.fetchHealth()
    const f = new URL(h.urls[0]).searchParams.get('f')
    expect(f.split(',').sort()).toEqual([...SERVER_F_NAMES].sort())
    expect(SERVER_F_RE.test(f)).toBe(true)
  })

  test('a name noted twice is one name', async () => {
    const h = makeHarness()
    await h.noteFollowOutcome('twitchok')
    await h.noteFollowOutcome('twitchok')
    expect(await h.pendingFollows()).toEqual(['twitchok'])
  })

  test('a failed poll keeps them for the next one', async () => {
    const h = makeHarness({ follows: ['twitchrefused'], ok: false })
    await h.fetchHealth()
    expect(await h.pendingFollows()).toEqual(['twitchrefused'])
  })

  test('never sent without an id: an unpacked install and the switch off send nothing', async () => {
    for (const opts of [{ installType: 'development' }, { installType: 'normal', checkin: false }]) {
      const h = makeHarness({ follows: ['twitchok'], ...opts })
      await h.fetchHealth()
      expect(h.urls).toEqual(['https://heatsync.org/api/extension/health'])
      expect(await h.pendingFollows()).toEqual(['twitchok'])
    }
  })
})

const dayStamp = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10)

describe('fetchHealth — install-age bucket', () => {
  const a = async (installedDay, opts) => {
    const h = makeHarness({ installedDay, ...opts })
    await h.fetchHealth()
    return new URL(h.urls[0]).searchParams.get('a')
  }

  test.each([
    [0, 'd0'],
    [1, 'd1'],
    [6, 'd1'],
    [7, 'd7'],
    [29, 'd7'],
    [30, 'd30'],
    [400, 'd30'],
  ])('%i days since install → a=%s', async (days, bucket) => {
    expect(await a(dayStamp(days))).toBe(bucket)
  })

  test("'pre' is sent as a=pre", async () => {
    expect(await a('pre')).toBe('pre')
  })

  test.each([[undefined], ['garbage'], ['2026-13-99'], [12345], [dayStamp(-1)], [dayStamp(-400)]])(
    'stamp %p sends no a=',
    async (stamp) => {
      expect(await a(stamp)).toBeNull()
    },
  )

  test('an unpacked install sends no id and no a=', async () => {
    const h = makeHarness({ installedDay: dayStamp(0), installType: 'development' })
    await h.fetchHealth()
    expect(h.urls).toEqual(['https://heatsync.org/api/extension/health'])
  })

  test('the poll never writes the stamp', async () => {
    const h = makeHarness()
    await h.fetchHealth()
    expect('hs_installed_day' in h.store).toBe(false)
  })
})

describe('stampInstallDay', () => {
  test('install stamps today as a date only, overwriting', async () => {
    const h = makeHarness({ installedDay: '2020-01-01' })
    await h.stampInstallDay('install')
    expect(h.store.hs_installed_day).toBe(dayStamp(0))
    expect(h.store.hs_installed_day).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  test("update marks 'pre' only when no stamp exists", async () => {
    const h = makeHarness()
    await h.stampInstallDay('update')
    expect(h.store.hs_installed_day).toBe('pre')
  })

  test('update never clobbers a real stamp', async () => {
    const h = makeHarness({ installedDay: '2026-01-02' })
    await h.stampInstallDay('update')
    expect(h.store.hs_installed_day).toBe('2026-01-02')
  })

  test('other reasons write nothing', async () => {
    const h = makeHarness()
    await h.stampInstallDay('chrome_update')
    expect('hs_installed_day' in h.store).toBe(false)
  })
})
