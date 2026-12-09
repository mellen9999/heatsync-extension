import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { t } from './en-t.js'

/**
 * propagateFollow, the real source, with the browser faked at its edges. The rule under test: every
 * leg that fails says so (one honest toast), every leg that is queued says it is queued, and a
 * signed-out follow still reaches twitch/kick when the browser has their login.
 */
const SRC = join(import.meta.dir, '..', 'src', 'multichat')
const read = (f) => readFileSync(join(SRC, f), 'utf8')

function rig({ twitch, kick, settings = {}, twitchSession = true, kickSession = true, resolveId = '777' } = {}) {
  const toasts = []
  const store = {}
  const calls = { twitch: [], kick: [], resolve: [] }
  const api = {
    storage: {
      sync: { get: async () => ({ ui_settings: settings }) },
      local: {
        get: async (k) => ({ [k[0]]: store[k[0]] }),
        set: async (o) => Object.assign(store, o),
      },
    },
  }
  const safeSendMessage = async (m) => {
    if (m.type === 'kick_session_status') return { loggedIn: kickSession }
    if (m.type === 'kick_follow') {
      calls.kick.push(m)
      return kick
    }
    return null
  }
  const env = {
    api,
    safeSendMessage,
    showToast: (msg, kind) => toasts.push({ msg, kind }),
    t,
    getTwitchLoginAsync: async () => ({ loggedIn: twitchSession }),
    followTwitchUserById: async (id, follow) => {
      calls.twitch.push({ id, follow })
      return twitch
    },
    resolveTwitchChannelId: async (login) => {
      calls.resolve.push(login)
      return resolveId
    },
  }
  const names = Object.keys(env)
  const fn = new Function(...names, `${read('cross-follow.js')}\nreturn propagateFollow`)
  return { propagate: fn(...names.map((n) => env[n])), toasts, store, calls }
}

const both = { twitch_id: '42', twitch_username: 'alice', kick_username: 'alice' }

describe('propagateFollow legs', () => {
  test('twitch ok: followed, no toast, nothing queued', async () => {
    const r = rig({ twitch: { ok: true }, kick: { ok: true } })
    const out = await r.propagate(true, both)
    expect(out.twitch.ok).toBe(true)
    expect(r.toasts).toEqual([])
    expect(r.store.hs_pending_follows || []).toEqual([])
  })

  test('twitch refused: one toast names twitch and its reason', async () => {
    const r = rig({ twitch: { error: 'mutation not allowed' }, kick: { ok: true } })
    await r.propagate(true, both)
    expect(r.toasts).toEqual([{ msg: 'followed, but twitch said no: mutation not allowed', kind: 'error' }])
  })

  test('twitch refused on an unfollow says unfollowed', async () => {
    const r = rig({ twitch: { error: 'twitch_hash_stale' }, kick: { ok: true } })
    await r.propagate(false, both)
    expect(r.toasts[0].msg).toBe('unfollowed, but twitch said no: twitch hash stale')
  })

  test('kick not logged in: queued, with the queued toast, not a refusal', async () => {
    const r = rig({ twitch: { ok: true }, kick: { error: 'kick_not_logged_in' } })
    await r.propagate(true, both)
    expect(r.toasts.map((x) => x.msg)).toEqual([t('mc_crossfollow_kick_queued_follow')])
    expect(r.store.hs_pending_follows.map((x) => x.platform)).toEqual(['kick'])
  })

  test('kick error: one toast names kick and its reason', async () => {
    const r = rig({ twitch: { ok: true }, kick: { error: 'HTTP 403' } })
    await r.propagate(true, both)
    expect(r.toasts).toEqual([{ msg: 'followed, but kick said no: http 403', kind: 'error' }])
  })

  test('a twitch leg queued (no twitch tab) keeps its queued toast only', async () => {
    const r = rig({ twitch: { error: 'no_twitch_tab', queueable: true }, kick: { ok: true } })
    await r.propagate(true, both)
    expect(r.toasts.map((x) => x.msg)).toEqual([t('mc_crossfollow_twitch_queued_follow')])
  })

  test('both refuse: one toast each, never a silent leg', async () => {
    const r = rig({ twitch: { error: 'nope' }, kick: { error: 'nah' } })
    await r.propagate(true, both)
    expect(r.toasts).toHaveLength(2)
  })
})

describe('signed out: the browser login carries the follow', () => {
  test('a login with no id is looked up, then followed on twitch and kick', async () => {
    const r = rig({ twitch: { ok: true }, kick: { ok: true } })
    const out = await r.propagate(true, { twitch_username: 'alice', kick_username: 'alice' }, { resolveTwitchId: true })
    expect(r.calls.resolve).toEqual(['alice'])
    expect(r.calls.twitch).toEqual([{ id: '777', follow: true }])
    expect(r.calls.kick).toHaveLength(1)
    expect(out.twitch.ok && out.kick.ok).toBe(true)
  })

  test('without the flag a login alone never triggers a lookup (a signed-in follow keeps a private link private)', async () => {
    const r = rig({ twitch: { ok: true }, kick: { ok: true } })
    await r.propagate(true, { twitch_username: 'alice' })
    expect(r.calls.resolve).toEqual([])
    expect(r.calls.twitch).toEqual([])
  })

  test('the toggles still win, and no session means no lookup', async () => {
    const off = rig({
      twitch: { ok: true },
      kick: { ok: true },
      settings: { crossFollowTwitch: false, crossFollowKick: false },
    })
    await off.propagate(true, { twitch_username: 'alice', kick_username: 'alice' }, { resolveTwitchId: true })
    expect(off.calls.twitch.length + off.calls.kick.length + off.calls.resolve.length).toBe(0)
    const none = rig({ twitch: { ok: true }, kick: { ok: true }, twitchSession: false })
    await none.propagate(true, { twitch_username: 'alice' }, { resolveTwitchId: true })
    expect(none.calls.resolve).toEqual([])
  })

  test('a login twitch cannot resolve is skipped, kick still runs', async () => {
    const r = rig({ twitch: { ok: true }, kick: { ok: true }, resolveId: null })
    await r.propagate(true, { twitch_username: 'ghost', kick_username: 'ghost' }, { resolveTwitchId: true })
    expect(r.calls.twitch).toEqual([])
    expect(r.calls.kick).toHaveLength(1)
  })
})
