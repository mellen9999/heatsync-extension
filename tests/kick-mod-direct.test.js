/**
 * Kick moderation (ban / timeout / unban / delete / the web.kick.com routes) and
 * chat-mode changes with no kick tab open go straight from the service worker.
 * No kick window opens, ever (it used to be a kick.com/privacy-policy popup).
 * One fetch, never repeated: a 2xx, a 429, a 400, a 5xx and a timeout are the
 * answer; a 401/403/419 is kick's own refusal, handed back in words; a fetch that
 * threw a TypeError (no answer at all) is the plain failure, never the sign-in prompt. The tab's relay and the direct
 * call build the same request from kick-mod-wire.js, so the two cannot drift.
 */

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bgLibSource, bgSource } from './bg-src.js'
import { KICK_SRC, reply, world } from './kick-direct-world.js'

const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const WIRE = read('src', 'lib', 'kick-mod-wire.js').replace(/^export\s+/gm, '')
const wire = new Function(
  `${WIRE}\nreturn { kickModRequest, kickModAnswer, kickModThrown, explainKickMod, kickChatModeRequest, kickChatModeAnswer }`,
)()

const SESSION = { xsrfToken: 'x%20s', sessionToken: 's%20t' }
const msg = (o) => ({ type: 'kick_mod_relay', slug: 'chan', chatroomId: 77, ...SESSION, ...o })
const WEB = {
  method: 'GET',
  url: 'https://web.kick.com/api/v1/channels/668/chat/banned-words',
}

const CASES = {
  ban: msg({ action: 'ban', username: '@Troll', reason: 'spam' }),
  timeout: msg({ action: 'timeout', username: 'troll', durationMin: 5 }),
  unban: msg({ action: 'unban', username: '@Troll' }),
  delete: msg({ action: 'delete', messageId: 'mid 1' }),
  web: msg({ action: 'words_get', web: WEB }),
}

describe('kick mod, no kick tab: straight from the service worker', () => {
  test('ban / timeout / unban / delete / web route: one direct fetch, nothing opened', async () => {
    for (const [name, m] of Object.entries(CASES)) {
      const w = world({ fetchFn: reply(200, { data: { words: [] } }) })
      const r = await w.relayViaKickTab(m, { direct: () => w.kickModDirect(m) })
      expect(r.ok, name).toBe(true)
      expect(w.fetches.length, name).toBe(1)
      expect(w.opened.length, name).toBe(0)
      expect(w.tabMessages.length, name).toBe(0)
    }
  })

  test('the request shapes', async () => {
    const seen = {}
    for (const [name, m] of Object.entries(CASES)) {
      const w = world({ fetchFn: reply(200, {}) })
      await w.relayViaKickTab(m, { direct: () => w.kickModDirect(m) })
      seen[name] = w.fetches[0]
    }
    expect(seen.ban.url).toBe('https://kick.com/api/v2/channels/chan/bans')
    expect(seen.ban.init.method).toBe('POST')
    expect(JSON.parse(seen.ban.init.body)).toEqual({ banned_username: 'Troll', permanent: true, reason: 'spam' })
    expect(JSON.parse(seen.timeout.init.body)).toEqual({ banned_username: 'troll', permanent: false, duration: 5 })
    expect(seen.unban.url).toBe('https://kick.com/api/v2/channels/chan/bans/Troll')
    expect(seen.unban.init.method).toBe('DELETE')
    expect(seen.unban.init.body).toBeUndefined()
    expect(seen.delete.url).toBe('https://kick.com/api/v2/chatrooms/77/messages/mid%201')
    expect(seen.ban.init.credentials).toBe('include')
    expect(seen.ban.init.headers).toEqual({
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-XSRF-TOKEN': 'x s',
      Authorization: 'Bearer s t',
    })
    // web.kick.com: the bearer only, no xsrf, no cookies
    expect(seen.web.url).toBe(WEB.url)
    expect(seen.web.init.credentials).toBeUndefined()
    expect(seen.web.init.headers).toEqual({
      Accept: 'application/json',
      Authorization: 'Bearer s t',
      'x-app-platform': 'web',
    })
  })

  test('no xsrf cookie: no xsrf header', async () => {
    const w = world({ fetchFn: reply(204, '') })
    const m = msg({ action: 'unban', username: 'a', xsrfToken: '' })
    const r = await w.kickModDirect(m)
    expect(r).toEqual({ ok: true })
    expect(Object.keys(w.fetches[0].init.headers)).toEqual(['Accept', 'Content-Type', 'Authorization'])
  })

  test('a web answer carries its data', async () => {
    const w = world({ fetchFn: reply(200, { data: { words: ['x'] } }) })
    expect(await w.kickModDirect(CASES.web)).toEqual({ ok: true, data: { words: ['x'] } })
  })

  test('a request the wire refuses is answered without a fetch', async () => {
    const w = world({ fetchFn: reply(200, {}) })
    expect(await w.kickModDirect(msg({ action: 'nuke' }))).toEqual({ ok: false, error: 'unknown action' })
    expect(await w.kickModDirect(msg({ action: 'delete', messageId: '' }))).toEqual({
      ok: false,
      error: 'missing params',
    })
    expect(await w.kickModDirect(msg({ action: 'words_get', web: WEB, sessionToken: '' }))).toEqual({
      ok: false,
      error: 'kick_not_logged_in',
    })
    for (const bad of [
      'https://evil.example/api/v1/channels/668/chat/banned-words',
      'https://web.kick.com.evil.example/api/v1/channels/668/chat/banned-words',
      'https://web.kick.com/api/v1/channels/668/settings',
      'https://web.kick.com/api/v1/channels/668/chat/banned-words?x=1',
    ]) {
      expect(await w.kickModDirect(msg({ web: { method: 'GET', url: bad } }))).toEqual({
        ok: false,
        error: 'unknown action',
      })
    }
    expect(await w.kickModDirect(msg({ web: { ...WEB, method: 'DELETE' } }))).toEqual({
      ok: false,
      error: 'unknown action',
    })
    expect(w.fetches.length).toBe(0)
  })
})

describe('kick mod: never a window, never a second call', () => {
  for (const status of [401, 403, 419]) {
    test(`${status} → kick's refusal in words, one fetch, nothing opened`, async () => {
      for (const m of [CASES.ban, CASES.web]) {
        const w = world({ fetchFn: reply(status, '{"message":"nope"}') })
        const r = await w.relayViaKickTab(m, { direct: () => w.kickModDirect(m) })
        expect(r.ok).toBe(false)
        expect(r.status).toBe(status)
        expect(r.error).toBe("you're not a mod on kick here (or your kick session expired)")
        expect(w.fetches.length).toBe(1)
        expect(w.opened.length).toBe(0)
      }
    })
  }

  test('fetch threw before any answer (network / cors) → the plain failure, never a sign-in prompt, nothing opened', async () => {
    const w = world({
      fetchFn: async () => {
        throw new TypeError('Failed to fetch')
      },
    })
    const r = await w.relayViaKickTab(CASES.ban, { direct: () => w.kickModDirect(CASES.ban) })
    expect(r).toEqual({ ok: false, error: 'Failed to fetch' })
    expect(w.fetches.length).toBe(1)
    expect(w.opened.length).toBe(0)
  })

  test('a timeout may have landed: named, one fetch, nothing opened', async () => {
    const w = world({
      fetchFn: async () => {
        throw new DOMException('timed out', 'TimeoutError')
      },
    })
    expect(await w.kickModDirect(CASES.ban)).toEqual({ ok: false, error: 'kick request timed out' })
    expect(w.fetches.length).toBe(1)
    expect(w.opened.length).toBe(0)
  })

  for (const [status, text] of [
    [429, 'kick rate limited — wait a moment'],
    [400, 'kick refused it (400)'],
    [404, 'user or message not found on kick'],
    [502, 'kick server error (502)'],
  ]) {
    test(`${status} is final: its words, one fetch, nothing opened`, async () => {
      const w = world({ fetchFn: reply(status, '{"message":"bad"}') })
      expect(await w.kickModDirect(CASES.unban)).toEqual({ ok: false, status, error: text })
      expect(w.fetches.length).toBe(1)
      expect(w.opened.length).toBe(0)
    })
  }
})

describe('kick mod with a kick tab open: unchanged, the tab does it', () => {
  test('the tab on the channel is asked first; no direct fetch', async () => {
    const asked = []
    const mk = (id, url) => ({
      id,
      url,
      onMessage: () => {
        asked.push(id)
        return { ok: true, via: id }
      },
    })
    const w = world({
      tabs: [mk(7, 'https://kick.com/other'), mk(8, 'https://kick.com/chan')],
      fetchFn: reply(200, {}),
    })
    const m = CASES.ban
    const r = await w.relayViaKickTab(m, {
      prefer: (t) => t.url.includes('/chan'),
      direct: () => w.kickModDirect(m),
    })
    expect(r).toEqual({ ok: true, via: 8 })
    expect(asked).toEqual([8])
    expect(w.fetches.length).toBe(0)
  })

  test('a tab that took the call and failed: no direct call (it may be done), nothing opened', async () => {
    const w = world({
      tabs: [
        {
          id: 7,
          url: 'https://kick.com/chan',
          onMessage: () => {
            throw new Error('The message port closed before a response was received.')
          },
        },
      ],
      fetchFn: reply(200, {}),
    })
    const r = await w.relayViaKickTab(CASES.ban, { direct: () => w.kickModDirect(CASES.ban) })
    expect(r.ok).toBe(false)
    expect(w.fetches.length).toBe(0)
    expect(w.opened.length).toBe(0)
  })

  test('a tab that never saw it (no listener): the direct call takes over', async () => {
    const w = world({
      tabs: [
        {
          id: 7,
          url: 'https://kick.com/chan',
          onMessage: () => {
            throw new Error('Could not establish connection. Receiving end does not exist.')
          },
        },
      ],
      fetchFn: reply(200, {}),
    })
    expect((await w.relayViaKickTab(CASES.ban, { direct: () => w.kickModDirect(CASES.ban) })).ok).toBe(true)
    expect(w.fetches.length).toBe(1)
    expect(w.opened.length).toBe(0)
  })
})

describe('kick chat mode, no kick tab: straight from the service worker', () => {
  test('the PUT, the echoed row, nothing opened', async () => {
    const w = world({ fetchFn: reply(200, { slow_mode: { enabled: true } }) })
    const r = await w.setKickChatModeViaTab(9, { slow_mode: { enabled: true } })
    expect(r).toEqual({ ok: true, row: { slow_mode: { enabled: true } } })
    const { url, init } = w.fetches[0]
    expect(url).toBe('https://kick.com/api/v1/chatrooms/9')
    expect(init.method).toBe('PUT')
    expect(init.headers).toEqual({
      'Content-Type': 'application/json',
      'X-XSRF-TOKEN': 'x s',
      Authorization: 'Bearer s t',
    })
    expect(w.opened.length).toBe(0)
  })

  test('403 / a throw: one fetch, nothing opened', async () => {
    const a = world({ fetchFn: reply(403, 'no') })
    expect(await a.setKickChatModeViaTab(9, { x: 1 })).toEqual({ ok: false, status: 403, error: '403: no' })
    const b = world({
      fetchFn: async () => {
        throw new TypeError('Failed to fetch')
      },
    })
    expect(await b.setKickChatModeViaTab(9, { x: 1 })).toEqual({ ok: false, error: 'Failed to fetch' })
    for (const w of [a, b]) {
      expect(w.fetches.length).toBe(1)
      expect(w.opened.length).toBe(0)
    }
  })

  test('logged out: answered before any fetch', async () => {
    const w = world({ fetchFn: reply(200, {}) })
    w.browser.cookies.get = async () => null
    expect(await w.setKickChatModeViaTab(9, {})).toEqual({ ok: false, error: 'kick_not_logged_in' })
    expect(w.fetches.length).toBe(0)
  })
})

describe('one wire, two paths: the tab relay and the direct call build the same request', () => {
  const CONTENT = read('src', 'content', 'content.js')

  test('identical url + init for every action, the tab and the worker', async () => {
    const strip = (init) => ({ ...init, signal: typeof init.signal })
    for (const [name, m] of Object.entries(CASES)) {
      const viaTab = wire.kickModRequest(m)
      const w = world({ fetchFn: reply(200, {}) })
      await w.kickModDirect(m)
      expect(w.fetches[0].url, name).toBe(viaTab.url)
      expect(strip(w.fetches[0].init), name).toEqual(strip(viaTab.init))
    }
  })

  test('the page relay builds with the shared helpers, no local copy', () => {
    expect(CONTENT).toContain('kickModRequest(')
    expect(CONTENT).toContain('kickModAnswer(')
    expect(CONTENT).toContain('kickChatModeRequest(')
    expect(CONTENT).not.toContain('function explainKickMod')
    expect(CONTENT).not.toContain('/api/v2/channels/${slug}/bans')
    expect(CONTENT).not.toContain('channels/\\d+/chat')
    expect(CONTENT).not.toContain('chatrooms/${')
  })

  test('the service worker carries the same file, and kick_mod_action hands it the direct call', () => {
    expect(bgLibSource()).toContain('function kickModRequest')
    expect(bgSource()).toContain('direct: () => kickModDirect(relayMessage)')
  })

  test('the wire keeps its web.kick.com whitelist: host, numeric channel, three routes', () => {
    const ok = (url, method = 'GET') => !('error' in wire.kickModRequest(msg({ web: { method, url } })))
    expect(ok('https://web.kick.com/api/v1/channels/668/chat/banned-words')).toBe(true)
    expect(ok('https://web.kick.com/api/v1/channels/668/chat/moderation-rules', 'PUT')).toBe(true)
    expect(ok('https://web.kick.com/api/v1/channels/668/chat/active-chatters')).toBe(true)
    expect(ok('https://web.kick.com/api/v1/channels/abc/chat/active-chatters')).toBe(false)
    expect(ok('https://web.kick.com/api/v1/channels/668/chat/banned-words', 'POST')).toBe(false)
  })

  test('answers: plain words for 401/403/429/5xx, blank for the rest', () => {
    expect(wire.explainKickMod(401)).toContain('not a mod')
    expect(wire.explainKickMod(403)).toContain('not a mod')
    expect(wire.explainKickMod(429)).toContain('rate limited')
    expect(wire.explainKickMod(503)).toContain('server error')
    expect(wire.explainKickMod(400)).toBe('')
  })
})

describe('guard: no kick window or tab can be opened as a bridge', () => {
  const BG = bgSource()
  const body = (name) => {
    const a = BG.indexOf(`async function ${name}(`)
    expect(a, `${name} not found`).toBeGreaterThan(0)
    return BG.slice(a, BG.indexOf('\n}\n', a))
  }

  test('no kick bridge: not built, not named, no ping, no kick bridge url', () => {
    expect(BG).not.toMatch(/kickBridge|KICK_BRIDGE/)
    expect(BG).not.toContain('kick_bridge_ping')
    expect(read('src', 'content', 'content.js')).not.toContain('kick_bridge_ping')
    // youtube's bridge is gone too: nothing builds one, nothing creates a window or tab to send
    expect(BG).not.toMatch(/createTabBridge|BRIDGE_WINDOW/)
    // the only kick privacy-policy mention is the leftover sweep, which can only query + remove
    const spots = [...BG.matchAll(/privacy-policy/g)].length
    expect(spots).toBe(1)
    expect(body('sweepBridgeTabs')).not.toMatch(/\.create\(|\.update\(|deliver|ensure/)
  })

  test('the kick relay and its three callers open nothing', () => {
    for (const fn of [
      'relayViaKickTab',
      'kickFetchDirect',
      'sendKickMessageViaTab',
      'setKickChatModeViaTab',
      'kickModDirect',
    ]) {
      expect(body(fn), fn).not.toMatch(/windows\.|tabs\.create|tabs\.update|\.deliver\(|\.ensure\(|openWindow/)
    }
    expect(KICK_SRC).not.toMatch(/windows\.create|tabs\.create/)
  })

  test('every relayViaKickTab call carries a direct route', () => {
    const calls = [...BG.matchAll(/relayViaKickTab\(/g)].length
    const defs = 1
    const withDirect = [...BG.matchAll(/direct: \(\) => (kickFetchDirect|kickModDirect)\(/g)].length
    expect(calls - defs).toBe(withDirect)
  })

  test('the kick tab bridge never runs for any kick message, whatever the direct call meets', async () => {
    for (const fetchFn of [
      reply(401, 'x'),
      reply(403, 'x'),
      reply(419, 'x'),
      reply(500, 'x'),
      async () => {
        throw new TypeError('Failed to fetch')
      },
      async () => {
        throw new DOMException('t', 'TimeoutError')
      },
    ]) {
      const w = world({ fetchFn })
      await w.sendKickMessageViaTab(1, 'x')
      await w.setKickChatModeViaTab(1, { a: 1 })
      await w.relayViaKickTab(CASES.ban, { direct: () => w.kickModDirect(CASES.ban) })
      await w.relayViaKickTab(CASES.web, { direct: () => w.kickModDirect(CASES.web) })
      expect(w.opened).toEqual([])
    }
  })
})
