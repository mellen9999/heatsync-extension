/**
 * A post an admin pins, unpins or restores changes in the panel at once.
 *
 * message-pinned / message-unpinned / message:unhidden reached the worker and were dropped, so the pinned list
 * moved only at its next 20s read (or never, off screen) and a restored post stayed missing from the feed until
 * the list went stale by itself. (message:hidden was already heard: it ends the post like a delete.)
 * Worker half: the real service worker. Panel half: the shipped lines over stubbed state.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bootSw, disposeAll } from './harness/sw.js'

afterEach(disposeAll)

const AUTH = { name: 'auth', value: 'tok-1', domain: 'heatsync.org' }
const got = async (frame, type) => {
  const sw = await bootSw({ cookies: [AUTH], tabs: [{ id: 7, url: 'https://www.twitch.tv/vorbo' }], sockets: 'open' })
  sw.socket().receive(frame)
  await sw.settle()
  return sw.broadcasts(type).map((m) => m.message)
}

describe('worker', () => {
  test('message-pinned and message-unpinned reach the tabs as one pin change, with the post id', async () => {
    expect(
      await got({ type: 'message-pinned', message_id: 'abc12', pinned_at: 'x', pinned_by: '1' }, 'message_pin_changed'),
    ).toEqual([{ type: 'message_pin_changed', id: 'abc12' }])
    expect(await got({ type: 'message-unpinned', message_id: 'abc12' }, 'message_pin_changed')).toEqual([
      { type: 'message_pin_changed', id: 'abc12' },
    ])
  })
  test('message:unhidden reaches the tabs with the post id, flat or wrapped', async () => {
    expect(await got({ type: 'message:unhidden', id: 'zz9' }, 'message_unhidden')).toEqual([
      { type: 'message_unhidden', id: 'zz9' },
    ])
    expect(await got({ type: 'message:unhidden', data: { id: 'zz9' } }, 'message_unhidden')).toEqual([
      { type: 'message_unhidden', id: 'zz9' },
    ])
  })
})

describe('panel', () => {
  const MOD = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'feed-live-frames.js'), 'utf8')

  function rig({ tab = 'chan', pinnedLoaded = true, feedLoaded = true, gate = true } = {}) {
    const g = { pinLoads: 0, renders: 0 }
    let handler = null
    const api = new Function(
      'g',
      'tab',
      'pinnedLoaded',
      'feedLoadedIn',
      'gate',
      'capture',
      `let currentTab = tab
       let feedLoaded = feedLoadedIn
       let feedLastFetch = 12345
       const cleanup = { addListener: (_t, f) => capture(f) }
       const chrome = { runtime: { onMessage: {} } }
       const gateAtBoot = () => gate
       const pinnedList = { loaded: pinnedLoaded, load: () => { g.pinLoads++ } }
       const renderFeed = () => { g.renders++ }
       ${MOD}
       return { stale: () => feedLastFetch === 0 }`,
    )(g, tab, pinnedLoaded, feedLoaded, gate, (f) => {
      handler = f
    })
    return { ...api, g, go: (msg) => handler(msg) }
  }

  test('a pin change reads the pinned list again when it is loaded or on screen, and not before', () => {
    const loaded = rig()
    loaded.go({ type: 'message_pin_changed', id: 'a' })
    expect(loaded.g.pinLoads).toBe(1)
    const open = rig({ tab: 'pinned', pinnedLoaded: false })
    open.go({ type: 'message_pin_changed', id: 'a' })
    expect(open.g.pinLoads).toBe(1)
    const never = rig({ pinnedLoaded: false })
    never.go({ type: 'message_pin_changed', id: 'a' })
    expect(never.g.pinLoads).toBe(0)
  })
  test('a restored post makes the loaded feed stale, and the open feed reads behind its rows now', () => {
    const away = rig()
    away.go({ type: 'message_unhidden', id: 'a' })
    expect(away.stale()).toBe(true)
    expect(away.g.renders).toBe(0)
    const open = rig({ tab: 'feed' })
    open.go({ type: 'message_unhidden', id: 'a' })
    expect(open.stale()).toBe(true)
    expect(open.g.renders).toBe(1)
  })
  test('a feed that was never loaded has nothing to refresh', () => {
    const r = rig({ feedLoaded: false, tab: 'feed' })
    r.go({ type: 'message_unhidden', id: 'a' })
    expect(r.stale()).toBe(false)
    expect(r.g.renders).toBe(0)
  })
  test('the feed switch off silences both; other frames are none of its business', () => {
    const r = rig({ gate: false, tab: 'feed' })
    r.go({ type: 'message_unhidden', id: 'a' })
    r.go({ type: 'message_pin_changed', id: 'a' })
    expect(r.g.renders + r.g.pinLoads).toBe(0)
    const x = rig({ tab: 'feed' })
    x.go({ type: 'seen_update' })
    expect(x.g.renders + x.g.pinLoads).toBe(0)
  })
  test('the module is in the bundle, after social.js', () => {
    const b = readFileSync(join(import.meta.dir, '..', 'build.js'), 'utf8')
    expect(b).toMatch(/'social\.js',\s*'feed-live-frames\.js'/)
  })
})
