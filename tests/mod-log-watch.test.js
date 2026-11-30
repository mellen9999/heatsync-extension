/**
 * mod-log-watch.js keeps twitch's mod-log subscriptions alive for the channels you moderate, and offers the
 * permission when the server says it is not granted: it asks only for channels you mod, one channel's failure
 * is that channel's, "needs_pack" stops the sweep and shows the connect button once, and a pushed action is
 * drawn only when the mod log tab is the one on screen. The real file, with the network edge stubbed.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'mod-log-watch.js'), 'utf8')

function make({ channels, self = 'me', mods = [], ids = {}, answers = {}, tab = 'modlog', applied = true } = {}) {
  const asked = []
  const rendered = []
  const opened = []
  const listeners = []
  const timers = []
  const doc = {
    createElement: () => {
      const el = { listeners: {}, addEventListener: (n, f) => (el.listeners[n] = f) }
      return el
    },
  }
  const g = {
    config: { channels },
    automodSelfLogin: async () => self,
    isModFor: async (login) => mods.includes(login),
    resolveAutomodBroadcasterId: async (login) => {
      const v = ids[login]
      if (v instanceof Error) throw v
      return v ?? null
    },
    safeSendMessage: async (m) => {
      asked.push(m)
      const a = answers[m.broadcasterId]
      if (a instanceof Error) throw a
      return a ?? { ok: true }
    },
    renderModLogTab: () => rendered.push('modlog'),
    modLogStore: { applyFrame: (m) => (m.reject ? false : applied) },
    t: (k) => k,
    document: doc,
    window: { open: (...a) => opened.push(a) },
    chrome: { runtime: { onMessage: {} } },
    cleanup: {
      addListener: (_t, fn) => listeners.push(fn),
      setTimeout: (fn, ms) => timers.push(['t', fn, ms]),
      setInterval: (fn, ms) => timers.push(['i', fn, ms]),
    },
  }
  const names = Object.keys(g)
  const api = new Function(
    ...names,
    `let currentTab = ${JSON.stringify(tab)}
     ${SRC}
     return { modlogSweep, modlogConnectRow, initModLogWatch, setTab: (v) => { currentTab = v } }`,
  )(...names.map((n) => g[n]))
  return { ...api, asked, rendered, opened, listeners, timers }
}

describe('the sweep asks only for channels you moderate', () => {
  test('your own channel and channels you mod are watched, others are not asked', async () => {
    const r = make({
      channels: [{ twitch: 'Me' }, { twitch: 'modded' }, { twitch: 'stranger' }],
      mods: ['modded'],
      ids: { me: '1', modded: '2', stranger: '3' },
    })
    await r.modlogSweep()
    expect(r.asked).toEqual([
      { type: 'modlog_watch', broadcasterId: '1' },
      { type: 'modlog_watch', broadcasterId: '2' },
    ])
  })
  test('a channel with no twitch leg, or no id yet, is skipped and the rest still run', async () => {
    const r = make({
      channels: [{ kick: 'k' }, { twitch: 'me' }, { twitch: 'modded' }],
      mods: ['modded'],
      ids: { modded: '2' },
    })
    await r.modlogSweep()
    expect(r.asked).toEqual([{ type: 'modlog_watch', broadcasterId: '2' }])
  })
  test('one channel failing is that channel only', async () => {
    const r = make({
      channels: [{ twitch: 'me' }, { twitch: 'modded' }],
      mods: ['modded'],
      ids: { me: new Error('lookup died'), modded: '2' },
    })
    await r.modlogSweep()
    expect(r.asked).toEqual([{ type: 'modlog_watch', broadcasterId: '2' }])
  })
  test('nothing is asked of someone who mods nowhere, or with no channels at all', async () => {
    const a = make({ channels: [{ twitch: 'x' }], self: 'me', ids: { x: '9' } })
    await a.modlogSweep()
    expect(a.asked).toEqual([])
    const b = make({ channels: undefined })
    await b.modlogSweep()
    expect(b.asked).toEqual([])
  })
})

describe('the permission offer', () => {
  test('no button until the server says the pack is missing', () => {
    expect(make({ channels: [] }).modlogConnectRow()).toBeNull()
  })
  test('needs_pack stops the sweep, redraws the mod log tab and offers the grant once', async () => {
    const r = make({
      channels: [{ twitch: 'me' }, { twitch: 'modded' }],
      mods: ['modded'],
      ids: { me: '1', modded: '2' },
      answers: { 1: { error: 'needs_pack' } },
    })
    await r.modlogSweep()
    expect(r.asked.length).toBe(1)
    expect(r.rendered).toEqual(['modlog'])
    const btn = r.modlogConnectRow()
    expect(btn.textContent).toBe('mc_modlog_connect')
    btn.listeners.click()
    expect(r.opened).toEqual([
      ['https://heatsync.org/api/auth/login?scopes=modlog&return_to=%2Fhome%2Fhot', '_blank', 'noopener'],
    ])
    await r.modlogSweep()
    expect(r.asked.length).toBe(1)
  })
  test('needs_pack off the mod log tab redraws nothing', async () => {
    const r = make({
      channels: [{ twitch: 'me' }],
      ids: { me: '1' },
      answers: { 1: { error: 'needs_pack' } },
      tab: 'chan1',
    })
    await r.modlogSweep()
    expect(r.rendered).toEqual([])
    expect(r.modlogConnectRow()).not.toBeNull()
  })
  test('another kind of refusal is not the missing pack', async () => {
    const r = make({ channels: [{ twitch: 'me' }], ids: { me: '1' }, answers: { 1: { error: 'rate_limited' } } })
    await r.modlogSweep()
    expect(r.modlogConnectRow()).toBeNull()
  })
})

describe('init', () => {
  test('one listener however often it runs; a sweep soon after and then on a timer', () => {
    const r = make({ channels: [] })
    r.initModLogWatch()
    r.initModLogWatch()
    expect(r.listeners.length).toBe(1)
    expect(r.timers.find((x) => x[0] === 't')[2]).toBe(4000)
    expect(r.timers.find((x) => x[0] === 'i')[2]).toBe(25 * 60 * 1000)
  })
  test('a pushed action is drawn only on the mod log tab, and only when the store took it', () => {
    const r = make({ channels: [] })
    r.initModLogWatch()
    const [on] = r.listeners
    on({ type: 'something_else' })
    on({ type: 'modlog_action', reject: true })
    expect(r.rendered).toEqual([])
    on({ type: 'modlog_action' })
    expect(r.rendered).toEqual(['modlog'])
    r.setTab('chan1')
    on({ type: 'modlog_action' })
    expect(r.rendered).toEqual(['modlog'])
  })
})
