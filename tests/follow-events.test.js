/**
 * Which followed channels show their event lines (settings › notifications), two halves:
 *
 *  - the rule: shared/follow-event-filters.ts, the site's file byte for byte, as the multichat bundle carries it
 *    (`hsFollowEvt`). The edit cases are the site's own (tests/unit/follow-event-filters.test.ts there), so a rule that
 *    drifts here fails before it reaches a click.
 *  - the glue (src/multichat/follow-events.js): the rows, what a click sends, one write at a time, a refused write
 *    putting the account's lists back, the follow list's states. Carved out and run against stubbed globals.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const F = globalThis.hsFollowEvt
const { MAX_FOLLOW_EVENT_CHANNELS, MAX_FOLLOW_EVENT_GAMES } = F
const all = (list) => ({ mode: 'all', list })
const only = (list) => ({ mode: 'only', list })

describe('the shared rule: channels', () => {
  test('a channel is shown by the mode: not in the hidden list, or in the shown list', () => {
    expect(F.isChannelShown(all(['a']), 'a')).toBe(false)
    expect(F.isChannelShown(all(['a']), 'b')).toBe(true)
    expect(F.isChannelShown(only(['a']), 'a')).toBe(true)
    expect(F.isChannelShown(only(['a']), 'b')).toBe(false)
  })
  test('one toggle edits the list the current mode keeps', () => {
    expect(F.setChannelsShown(all([]), ['a'], false)).toEqual(all(['a']))
    expect(F.setChannelsShown(all(['a']), ['a'], true)).toEqual(all([]))
    expect(F.setChannelsShown(only([]), ['a'], true)).toEqual(only(['a']))
    expect(F.setChannelsShown(only(['a']), ['a'], false)).toEqual(only([]))
  })
  test('check all / uncheck all with nothing typed switch the mode and empty the list', () => {
    expect(F.setChannelsShown(all(['a', 'kick/b']), [], true, true)).toEqual(all([]))
    expect(F.setChannelsShown(all(['a']), [], false, true)).toEqual(only([]))
    expect(F.setChannelsShown(only(['a']), [], true, true)).toEqual(all([]))
  })
  test('with a search typed they move only what it shows, in the current mode', () => {
    expect(F.setChannelsShown(all(['z']), ['a', 'b'], false)).toEqual(all(['z', 'a', 'b']))
    expect(F.setChannelsShown(all(['z', 'a', 'b']), ['a', 'b'], true)).toEqual(all(['z']))
    expect(F.setChannelsShown(only(['z']), ['a', 'b'], true)).toEqual(only(['z', 'a', 'b']))
  })
  test('a change that would overfill the list is refused', () => {
    const full = all(Array.from({ length: MAX_FOLLOW_EVENT_CHANNELS }, (_, i) => `c${i}`))
    expect(F.setChannelsShown(full, ['one_more'], false)).toBeNull()
    expect(F.setChannelsShown(full, ['c1'], true)).not.toBeNull()
  })
  test('a stored value is cleaned or refused whole', () => {
    expect(F.normalizeFollowEventChannels({ mode: 'all', list: ['KaiCenat', 'kaicenat', 'kick/Trainwreck'] })).toEqual(
      all(['kaicenat', 'kick/trainwreck']),
    )
    for (const bad of [
      null,
      [],
      { mode: 'some', list: [] },
      { mode: 'all' },
      { mode: 'all', list: ['a b'] },
      { mode: 'all', list: [], extra: 1 },
    ]) {
      expect(F.normalizeFollowEventChannels(bad)).toBeNull()
    }
  })
})

describe('the shared rule: games', () => {
  test('a name is added once whatever its case, and removed by name', () => {
    expect(F.withGame(['Chess'], 'chess')).toEqual(['Chess'])
    expect(F.withGame(['Chess'], '  Just  Chatting ')).toEqual(['Chess', 'Just Chatting'])
    expect(F.withoutGame(['Chess', 'Rust'], 'CHESS')).toEqual(['Rust'])
  })
  test('an empty name, a long one and a full list are refused', () => {
    expect(F.withGame([], '   ')).toBeNull()
    expect(F.withGame([], 'x'.repeat(F.MAX_FOLLOW_EVENT_GAME_LEN + 1))).toBeNull()
    expect(
      F.withGame(
        Array.from({ length: MAX_FOLLOW_EVENT_GAMES }, (_, i) => `g${i}`),
        'one more',
      ),
    ).toBeNull()
  })
})

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'follow-events.js'), 'utf8')

/** the glue against a fake server: `answers` maps a path to what apiFetch answers (a function sees the request) */
function rig({ answers = {}, settings = {}, auth = true } = {}) {
  const seen = { calls: [], toasts: [], repaints: 0 }
  const scope = {
    hsFollowEvt: F,
    hsAuthToken: auth,
    log: () => {},
    t: (k) => k,
    showToast: (m, kind) => seen.toasts.push([m, kind]),
    feRepaint: () => {
      seen.repaints++
    },
    apiFetch: async (path, opts = {}) => {
      seen.calls.push([opts.method || 'GET', path, opts.body])
      if (path === '/api/settings' && !opts.method) return { ok: true, data: { settings } }
      const a = answers[`${opts.method || 'GET'} ${path}`]
      return typeof a === 'function' ? a(opts) : (a ?? { ok: true, ts: 1 })
    },
  }
  const api = new Function(
    'scope',
    `with (scope) { ${SRC}\nreturn { feData, feUi, feLoadSettings, feLoadFollows, feLoadCategories, feRows, feFilterRows, feWindow, feToggle, feSetAll, feAddGame, feRemoveGame, feClearGames, feFlush, feOnPush } }`,
  )(scope)
  return { ...api, seen, scope }
}
/** wait out every write in flight (a click starts one and the rest follow on their own) */
const idle = async (r) => {
  for (let i = 0; i < 20 && (r.feData.saving || r.feData.dirty.channels || r.feData.dirty.games); i++) {
    await new Promise((res) => setTimeout(res, 0))
  }
  await new Promise((res) => setTimeout(res, 0))
}
const puts = (r) => r.seen.calls.filter(([m]) => m === 'PUT')
const follows = (...logins) => ({
  ok: true,
  data: { channels: logins.map((l) => ({ login: l, displayName: l[0].toUpperCase() + l.slice(1) })) },
})

describe('the rows', () => {
  test('every follow, plus a listed channel the follow list lacks, sorted by name', async () => {
    const r = rig({ answers: { 'GET /api/twitch/followed-channels': follows('zed', 'amy', 'bob') } })
    await r.feLoadFollows()
    r.feData.channels = all(['kick/ghost', 'bob'])
    expect(r.feRows().map((x) => x.key)).toEqual(['amy', 'bob', 'kick/ghost', 'zed'])
    expect(r.feRows().find((x) => x.key === 'amy').label).toBe('Amy')
  })
  test('the rows are kept until the follows or the off-list names change', async () => {
    const r = rig({ answers: { 'GET /api/twitch/followed-channels': follows('amy') } })
    await r.feLoadFollows()
    const a = r.feRows()
    expect(r.feRows()).toBe(a)
    r.feData.channels = all(['amy']) // a follow in the list: same rows
    expect(r.feRows()).toBe(a)
    r.feData.channels = all(['kick/new'])
    expect(r.feRows()).not.toBe(a)
  })
  test('a search needs every word in the name or the key', async () => {
    const r = rig({ answers: { 'GET /api/twitch/followed-channels': follows('kaicenat', 'loltyler1', 'caseoh_') } })
    await r.feLoadFollows()
    const rows = r.feRows()
    expect(r.feFilterRows(rows, '').length).toBe(3)
    expect(r.feFilterRows(rows, 'KAI').map((x) => x.key)).toEqual(['kaicenat'])
    expect(r.feFilterRows(rows, 'tyl 1').map((x) => x.key)).toEqual(['loltyler1'])
    expect(r.feFilterRows(rows, 'zzz')).toEqual([])
  })
  test('the window is what the scroll shows plus a few either side, never past the ends', () => {
    const r = rig()
    expect(r.feWindow(0, 240, 24, 2000, 4)).toEqual({ first: 0, last: 14 })
    expect(r.feWindow(2400, 240, 24, 2000, 4)).toEqual({ first: 96, last: 114 })
    expect(r.feWindow(47760, 240, 24, 2000, 4)).toEqual({ first: 1986, last: 2000 })
    expect(r.feWindow(0, 240, 24, 3, 4)).toEqual({ first: 0, last: 3 })
  })
})

describe('the follow list', () => {
  test('answers in words: ok, no twitch link, a link to redo, a failure', async () => {
    const ok = rig({ answers: { 'GET /api/twitch/followed-channels': follows('amy') } })
    await ok.feLoadFollows()
    expect(ok.feData.followsStatus).toBe('')
    expect(ok.feData.follows.channels).toEqual([{ login: 'amy', displayName: 'Amy' }])
    const status = async (res) => {
      const r = rig({ answers: { 'GET /api/twitch/followed-channels': res } })
      await r.feLoadFollows()
      return r.feData.followsStatus
    }
    expect(await status({ ok: false, status: 401, error: 'login_required' })).toBe('no_twitch')
    expect(await status({ ok: false, status: 401, error: 'relink_required' })).toBe('relink')
    expect(await status({ ok: false, status: 502, error: 'twitch_unavailable' })).toBe('failed')
    expect(await status({ ok: true, data: { channels: 'nope' } })).toBe('failed')
  })
  test('kept five minutes; a retry asks again', async () => {
    const r = rig({ answers: { 'GET /api/twitch/followed-channels': follows('amy') } })
    await r.feLoadFollows()
    await r.feLoadFollows()
    expect(r.seen.calls.filter(([, p]) => p.includes('followed')).length).toBe(1)
    await r.feLoadFollows(true)
    expect(r.seen.calls.filter(([, p]) => p.includes('followed')).length).toBe(2)
  })
})

describe('the account lists', () => {
  test('read from /api/settings, cleaned; none stored means the defaults', async () => {
    const r = rig({ settings: { followEventChannels: { mode: 'only', list: ['Amy'] }, followEventGames: ['Chess'] } })
    expect(await r.feLoadSettings()).toBe(true)
    expect(r.feData.channels).toEqual(only(['amy']))
    expect(r.feData.games).toEqual(['Chess'])
    const none = rig({ settings: {} })
    await none.feLoadSettings()
    expect(none.feData.channels).toEqual(all([]))
    expect(none.feData.games).toEqual([])
  })
  test('a failed read keeps the sign-in or retry state apart', async () => {
    const r = rig({ answers: {} })
    r.scope.apiFetch = async () => ({ ok: false, status: 401, error: 'auth' })
    expect(await r.feLoadSettings()).toBe(true)
    expect(r.feData.loaded).toBe(false)
    expect(r.feData.unauthed).toBe(true)
    expect(r.feData.failedAt).toBeGreaterThan(0)
  })
  test('a change not sent yet is newer than what the account answers', async () => {
    const r = rig({ settings: { followEventChannels: all([]) } })
    await r.feLoadSettings()
    r.feData.dirty.channels = true
    r.feData.channels = all(['mine'])
    await r.feLoadSettings()
    expect(r.feData.channels).toEqual(all(['mine']))
  })
  test('a push from elsewhere is taken as it is, and redraws only when it changed something', async () => {
    const r = rig()
    await r.feLoadSettings()
    r.seen.repaints = 0
    expect(r.feOnPush({ channels: only(['amy']) })).toBe(true)
    expect(r.feData.channels).toEqual(only(['amy']))
    expect(r.feData.games).toEqual([]) // not named in the push: left alone
    expect(r.seen.repaints).toBe(1)
    r.feOnPush({ channels: only(['amy']) }) // our own write coming back
    expect(r.seen.repaints).toBe(1)
  })
  test('a push before the lists were read, or during an unsent change, is not applied', async () => {
    const early = rig()
    expect(early.feOnPush({ channels: only(['amy']) })).toBe(false)
    const busy = rig()
    await busy.feLoadSettings()
    busy.feData.saving = true
    expect(busy.feOnPush({ channels: only(['amy']) })).toBe(false)
    expect(busy.feData.channels).toEqual(all([]))
  })
})

describe('the edits', () => {
  test('a toggle shows at once and is sent as the whole channel setting', async () => {
    const r = rig()
    await r.feLoadSettings()
    expect(r.feToggle('amy')).toBe(true)
    expect(r.feData.channels).toEqual(all(['amy']))
    await idle(r)
    expect(puts(r)).toEqual([['PUT', '/api/settings', { patches: { followEventChannels: all(['amy']) } }]])
  })
  test('a run of clicks is a few writes and the last word wins', async () => {
    const r = rig()
    await r.feLoadSettings()
    r.feToggle('a')
    r.feToggle('b')
    r.feToggle('c')
    await idle(r)
    const sent = puts(r).map(([, , b]) => b.patches.followEventChannels.list)
    expect(sent.at(-1)).toEqual(['a', 'b', 'c'])
    expect(sent.length).toBeLessThanOrEqual(2)
    expect(r.feData.dirty).toEqual({ channels: false, games: false })
  })
  test('check all with nothing typed is the plain mode and an empty list', async () => {
    const r = rig({ settings: { followEventChannels: all(['a', 'b']) } })
    await r.feLoadSettings()
    r.feSetAll(['x', 'y'], false, true)
    expect(r.feData.channels).toEqual(only([]))
    r.feSetAll(['x'], true, true)
    expect(r.feData.channels).toEqual(all([]))
  })
  test('with a search typed they move the rows it shows; no rows is no write', async () => {
    const r = rig({ settings: { followEventChannels: only(['z']) } })
    await r.feLoadSettings()
    r.feSetAll(['a', 'b'], true, false)
    expect(r.feData.channels).toEqual(only(['z', 'a', 'b']))
    const before = r.seen.calls.length
    r.feSetAll([], true, false)
    await idle(r)
    expect(r.seen.calls.length).toBe(before) // the empty search sent nothing
  })
  test('a change that would overfill the list says so and sends nothing', async () => {
    const full = Array.from({ length: MAX_FOLLOW_EVENT_CHANNELS }, (_, i) => `c${i}`)
    const r = rig({ settings: { followEventChannels: all(full) } })
    await r.feLoadSettings()
    expect(r.feToggle('one_more')).toBe(false)
    expect(r.feData.note).toBe('full')
    expect(puts(r).length).toBe(0)
    expect(r.feToggle('c1')).toBe(true)
    expect(r.feData.note).toBe('')
  })
  test('games: added once whatever the case, removed, cleared; sent as the whole list', async () => {
    const r = rig()
    await r.feLoadSettings()
    expect(r.feAddGame('Chess')).toBe(true)
    expect(r.feAddGame('chess')).toBe(true) // already there: nothing to send
    expect(r.feAddGame('  Just  Chatting ')).toBe(true)
    expect(r.feData.games).toEqual(['Chess', 'Just Chatting'])
    r.feRemoveGame('CHESS')
    await idle(r)
    expect(puts(r).at(-1)[2]).toEqual({ patches: { followEventGames: ['Just Chatting'] } })
    r.feClearGames()
    await idle(r)
    expect(puts(r).at(-1)[2]).toEqual({ patches: { followEventGames: [] } })
  })
  test('a blank game adds nothing; a full list says so', async () => {
    const full = Array.from({ length: MAX_FOLLOW_EVENT_GAMES }, (_, i) => `g${i}`)
    const r = rig({ settings: { followEventGames: full } })
    await r.feLoadSettings()
    expect(r.feAddGame('   ')).toBe(false)
    expect(r.feData.gamesNote).toBe('')
    expect(r.feAddGame('one more')).toBe(false)
    expect(r.feData.gamesNote).toBe('full')
  })
})

describe('a write the server does not take', () => {
  test('puts the account lists back on screen and says so', async () => {
    const r = rig({
      settings: { followEventChannels: all(['kept']) },
      answers: { 'PUT /api/settings': { ok: false, status: 400, error: 'not a valid list' } },
    })
    await r.feLoadSettings()
    r.feToggle('amy')
    expect(r.feData.channels).toEqual(all(['kept', 'amy']))
    await idle(r)
    expect(r.seen.toasts).toEqual([['mc_feed_action_failed', 'error']])
    expect(r.feData.channels).toEqual(all(['kept']))
    expect(r.seen.repaints).toBe(1)
    expect(r.feData.dirty).toEqual({ channels: false, games: false })
  })
  test('an answer with no timestamp is not a save: a server that does not know the setting yet', async () => {
    const r = rig({ answers: { 'PUT /api/settings': { ok: true } } })
    await r.feLoadSettings()
    r.feToggle('amy')
    await idle(r)
    expect(r.seen.toasts.length).toBe(1)
  })
})
