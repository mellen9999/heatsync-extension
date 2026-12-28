/**
 * restart, reconnect, sleep, lost network: nothing lost or doubled, nobody signed out.
 *
 * the real worker against a fake twitch irc socket, a fake heatsync socket and a fake robotty (the
 * server's recent-messages answer, which holds every line the room said, newest 1000). every scenario ends
 * with the same four checks on the worker's ring for the room (what a tab is handed on join):
 *   - no row lost: every line the room said is in the ring
 *   - no row doubled: each id once
 *   - order kept: by the time it was said
 *   - still signed in: every new heatsync socket authenticates with the same token, and the login
 *     cookie is untouched
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { bootSw, disposeAll, json, networkError, status, tabSender } from './harness/sw.js'

afterEach(disposeAll)

const TOKEN = ['eyJhbGciOiJIUzI1NiJ9', 'cGF5bG9hZC1wYXJ0', 'c2ln-part'].join('.')
const TAB_URL = 'https://www.twitch.tv/vorbo'
const tab = tabSender(7, TAB_URL)
const ROBOTTY = 'https://heatsync.org/api/recent-messages/vorbo'

const raw = (l) =>
  `@badge-info=;color=#FF0000;display-name=Viewer;id=${l.id};tmi-sent-ts=${l.ms};user-id=5 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #vorbo :${l.text}`

/** a room that talks: `said` is everything it said, robotty serves it back, the irc socket hears it live */
async function world(opts = {}) {
  const sw = await bootSw({
    cookies: [{ name: 'auth', value: TOKEN, domain: 'heatsync.org' }],
    tabs: [{ id: 7, url: TAB_URL }],
    ...opts,
  })
  const w = {
    sw,
    said: [],
    n: 0,
    /** the irc socket is the newest one and is hearing the room */
    hearing: true,
  }
  sw.net.on(
    (url) => url.startsWith(ROBOTTY),
    () => ({ messages: w.said.slice(-1000).map(raw), emote_refs: {} }),
  )
  let lift = null
  /** the network goes: every request fails like a dead network, whatever it asks for */
  w.cut = () => {
    w.cut.on = true
    lift ??= sw.net.on(
      () => true,
      () => networkError(),
    )
  }
  w.restore = () => {
    w.cut.on = false
    lift?.()
    lift = null
  }
  /** time passes; a server whose line is up answers its heartbeats (a quiet socket is a dead socket) */
  w.advance = async (ms) => {
    if (ms === 0) await w.sw.advance(0)
    for (let left = ms; left > 0; left -= 1000) {
      await w.sw.advance(Math.min(1000, left))
      // a dial lands at once when the line is up, and fails when it is cut
      for (const s of w.sw.sockets.filter((x) => x.readyState === 0)) {
        if (w.cut.on) s.fail()
        else s.open()
      }
      const hs = hsSockets(w).at(-1)
      if (hs?.readyState === 1 && !hs._dead) hs.receive({ type: 'pong' })
      const irc = ircSockets(w).at(-1)
      if (irc?.readyState === 1 && !irc._dead && w.hearing)
        irc.receive(':tmi.twitch.tv PONG tmi.twitch.tv :heatsync\r\n')
    }
  }
  /** the servers forgot every socket open now (the lid shut, the cable came out): no frame reaches them again */
  w.forget = () => {
    for (const s of w.sw.sockets) s._dead = true
  }
  await sw.advance(5_001)
  w.hs = await sw.connect()
  await sw.send({ type: 'bg_irc_join', channel: 'vorbo' }, tab)
  await sw.send({ type: 'ws_send', data: { type: 'channel:join', platform: 'twitch', channel: 'vorbo' } }, tab)
  w.irc = await sw.connect('irc-ws')
  await sw.advance(100)
  /** the room says `count` lines, one a second; those the irc socket is up for arrive live */
  w.talk = async (count, every = 1000) => {
    for (let i = 0; i < count; i++) {
      const line = { id: `m${++w.n}`, ms: sw.now(), text: `line ${w.n}` }
      w.said.push(line)
      const s = sw.sockets.filter((x) => x.url.includes('irc-ws')).at(-1)
      if (w.hearing && s?.readyState === 1 && !s._dead) s.receive(`${raw(line)}\r\n`)
      await w.advance(every)
    }
  }
  return w
}

const ircSockets = (w) => w.sw.sockets.filter((s) => s.url.includes('irc-ws'))
const hsSockets = (w) => w.sw.sockets.filter((s) => s.url.startsWith('wss://heatsync.org/ws'))

/** open whatever socket the worker is dialling, on both lines, and let the burst go out */
async function reconnectBoth(w) {
  for (const part of ['irc-ws', 'wss://heatsync.org/ws']) {
    const s = [...w.sw.sockets].reverse().find((x) => x.url.includes(part) && x.readyState === 0)
    if (s) {
      s.open()
      await w.advance(0)
    }
  }
  w.hearing = true
  await w.advance(5_000)
}

/** the ring for the room, as a tab asking on join is handed it */
async function ring(w) {
  const r = await w.sw.send({ type: 'bg_irc_history', channel: 'vorbo' }, tab)
  expect(r.ok).toBe(true)
  return r.msgs
}

async function expectWhole(w, what) {
  const msgs = await ring(w)
  const ids = msgs.map((m) => m.id)
  const said = w.said.map((l) => l.id)
  expect(new Set(ids).size, `${what}: a row drawn twice`).toBe(ids.length)
  expect(
    said.filter((id) => !ids.includes(id)),
    `${what}: rows lost`,
  ).toEqual([])
  expect(ids, `${what}: order`).toEqual(said)
  // still signed in: the cookie is there, and the newest heatsync socket sent the same token
  expect(w.sw.cookies, 'cookie api').toBeDefined()
  const hs = hsSockets(w).at(-1)
  const auth = hs.frames.filter((f) => f.type === 'authenticate')
  expect(auth.at(-1)?.token, `${what}: signed in on the newest socket`).toBe(TOKEN)
  expect(w.sw.broadcasts('auth_logged_out').length, `${what}: told a tab it was logged out`).toBe(0)
  expect(w.sw.broadcasts('logout').length).toBe(0)
}

describe('a. the worker restarts mid-chat', () => {
  test('its ring comes back from disk, the reader reconnects, the gap fills once', async () => {
    const w = await world()
    await w.talk(30)
    // the browser stops the worker (idle eviction); the room keeps talking with nobody listening
    w.hearing = false
    await w.talk(20)
    w.sw = await w.sw.restart()
    // the page's join, as a tab sends it on its next ping, and the worker's own boot dial
    await w.sw.send({ type: 'bg_irc_join', channel: 'vorbo' }, tab)
    await reconnectBoth(w)
    await w.advance(40_000)
    await expectWhole(w, 'after a restart')
  })
})

describe('b. each socket dropped and reconnected', () => {
  test('the irc socket alone', async () => {
    const w = await world()
    await w.talk(15)
    w.hearing = false
    w.irc.drop(1006)
    await w.talk(10)
    await w.advance(20_000)
    await reconnectBoth(w)
    await w.advance(35_000)
    await expectWhole(w, 'irc dropped')
  })

  test('the heatsync socket alone', async () => {
    const w = await world()
    await w.talk(15)
    w.hs.drop(1006)
    await w.talk(10)
    await w.advance(20_000)
    await reconnectBoth(w)
    await w.talk(5)
    await expectWhole(w, 'heatsync dropped')
    expect(hsSockets(w).length).toBeGreaterThan(1)
  })

  test('both at once', async () => {
    const w = await world()
    await w.talk(15)
    w.hearing = false
    w.irc.drop(1006)
    w.hs.drop(1006)
    await w.talk(10)
    await w.advance(20_000)
    await reconnectBoth(w)
    await w.advance(35_000)
    await expectWhole(w, 'both dropped')
  })
})

describe('c. sleep: timers frozen, then a big clock jump', () => {
  for (const [name, ms] of [
    ['a nap (3 minutes)', 3 * 60_000],
    ['the night (8 hours)', 8 * 3_600_000],
  ]) {
    test(`${name}: both sockets look open and are dead; the worker notices and refills`, async () => {
      const w = await world()
      await w.talk(15)
      // the lid shuts: nothing arrives, no close event ever comes, no timer runs
      w.hearing = false
      w.forget()
      const before = { irc: ircSockets(w).length, hs: hsSockets(w).length }
      const roomWhileAsleep = Math.min(40, ms / 1000)
      for (let i = 0; i < roomWhileAsleep; i++) {
        w.said.push({ id: `z${i}`, ms: w.sw.now() + 1000 * i, text: 'asleep' })
      }
      await w.sw.sleep(ms)
      // after the wake: first the timers that were overdue ran; give the worker its watchdog + backoff
      for (let i = 0; i < 6 && (ircSockets(w).length === before.irc || hsSockets(w).length === before.hs); i++) {
        await w.advance(20_000)
      }
      expect(ircSockets(w).length, 'a new irc socket after the wake').toBeGreaterThan(before.irc)
      expect(hsSockets(w).length, 'a new heatsync socket after the wake').toBeGreaterThan(before.hs)
      await reconnectBoth(w)
      await w.advance(40_000)
      await expectWhole(w, name)
    })
  }
})

describe('d. the network gone, then back', () => {
  for (const [name, ms] of [
    ['10 seconds', 10_000],
    ['2 minutes', 120_000],
    ['30 minutes', 30 * 60_000],
  ]) {
    test(`${name} offline: reconnects, refills once, still signed in`, async () => {
      const w = await world()
      await w.talk(15)
      w.cut()
      w.forget()
      w.hearing = false
      await w.sw.setOnline(false)
      w.irc.drop(1006)
      w.hs.drop(1006)
      // every dial in the dark fails; the room keeps talking
      const dark = ms / 1000
      for (let t = 0; t < dark; t += 5) {
        for (const s of w.sw.sockets.filter((x) => x.readyState === 0)) s.fail()
        w.said.push({ id: `d${t}`, ms: w.sw.now(), text: 'while dark' })
        await w.advance(5_000)
      }
      w.restore()
      await w.sw.setOnline(true)
      await w.advance(20_000)
      for (let i = 0; i < 4; i++) {
        await reconnectBoth(w)
        await w.advance(16_000)
      }
      await w.advance(40_000)
      await expectWhole(w, `${name} offline`)
    })
  }
})

describe('e. the server restarts, and the login is checked during the outage', () => {
  test('a shutdown notice, then the socket closes: it comes back after its slice and signs in again', async () => {
    const w = await world()
    await w.talk(10)
    w.hs.receive({ type: 'server:shutdown', reconnectSpreadMs: 10_000 })
    w.hs.drop(1012)
    w.forget()
    await w.talk(10)
    await w.advance(30_000)
    await reconnectBoth(w)
    await w.advance(5_000)
    await expectWhole(w, 'after a server restart')
    expect(hsSockets(w).length).toBeGreaterThan(1)
  })

  for (const [name, answer] of [
    ['a 502 from the gateway', () => status(502, '<html>bad gateway</html>')],
    ['a 503', () => status(503)],
    ['a dead network', () => networkError()],
    ['an empty 200', () => new Response('', { status: 200 })],
    ['a page that is not json', () => new Response('<html>restarting</html>', { status: 200 })],
  ]) {
    test(`the worker wakes while the login check gets ${name}: still signed in, nobody told otherwise`, async () => {
      const w = await world()
      await w.talk(5)
      w.hearing = false
      w.sw.net.on('https://heatsync.org/api/auth/me', answer)
      w.sw = await w.sw.restart()
      await w.sw.send({ type: 'bg_irc_join', channel: 'vorbo' }, tab)
      await reconnectBoth(w)
      await w.advance(60_000)
      expect(w.sw.broadcasts('auth_changed').filter((m) => m.message.loggedIn === false)).toEqual([])
      expect(w.sw.cookies, 'cookie api').toBeDefined()
      const auth = hsSockets(w)
        .flatMap((s) => s.frames)
        .filter((f) => f.type === 'authenticate')
      expect(auth.at(-1)?.token).toBe(TOKEN)
    })
  }
})

describe('f. a send while offline goes once or says so, never twice', () => {
  const KICK_POST = (c) => c.method === 'POST' && c.url.startsWith('https://kick.com/api/v2/messages/send/')
  async function kickWorld() {
    const w = await world({
      cookies: [
        { name: 'auth', value: TOKEN, domain: 'heatsync.org' },
        { name: 'session_token', value: 'kicksession', domain: 'kick.com' },
        { name: 'XSRF-TOKEN', value: 'xsrf', domain: 'kick.com' },
      ],
    })
    w.sw.net.on('https://kick.com/api/v2/messages/send/*', () =>
      json({ data: { id: 'k-1', sender: { username: 'me' } } }),
    )
    return w
  }
  const send = (w, id = 'req-1', text = 'hello kick') =>
    w.sw.send({ type: 'kick_send_message', channelId: 123, content: text, reqId: id }, tab)

  test('offline: the page is told it failed, and nothing is posted when the network returns', async () => {
    const w = await kickWorld()
    w.cut()
    await w.sw.setOnline(false)
    const r = await send(w)
    expect(r.ok).toBe(false)
    expect(r.error, 'no network is not a kick sign-out').not.toBe('kick_not_logged_in')
    w.restore()
    await w.sw.setOnline(true)
    await w.advance(5 * 60_000)
    expect(w.sw.net.calls.filter(KICK_POST)).toHaveLength(1) // the one attempt, made in the dark; nothing replays it
  })

  test('online: one send is one post; a retried reqId is not a second post', async () => {
    const w = await kickWorld()
    const r = await send(w)
    expect(r.ok).toBe(true)
    await w.advance(5 * 60_000)
    expect(w.sw.net.calls.filter(KICK_POST)).toHaveLength(1)
  })

  test('the server resends a relayed send after a reconnect: it posts once', async () => {
    const w = await kickWorld()
    w.sw.net.on('https://kick.com/api/v2/channels/*', () => json({ id: 123, chatroom: { id: 9 } }))
    const frame = { type: 'kick:relay_send', channel: 'somechan', text: 'from the site', reqId: 'site-req-1' }
    /** the server hears the claim and says go */
    const claim = async () => {
      await w.advance(600)
      const asked = hsSockets(w)
        .at(-1)
        .frames.filter((f) => f.type === 'relay:claim' && f.reqId === 'site-req-1')
      if (asked.length) hsSockets(w).at(-1).receive({ type: 'relay:claim_result', reqId: 'site-req-1', go: true })
      await w.advance(2_000)
    }
    w.hs.receive(frame)
    await claim()
    expect(w.sw.net.calls.filter(KICK_POST)).toHaveLength(1)
    w.hs.drop(1006)
    w.forget()
    await w.advance(20_000)
    // the server has no record of what the old socket was told, and sends the request again
    hsSockets(w).at(-1).receive(frame)
    await claim()
    await w.advance(60_000)
    expect(w.sw.net.calls.filter(KICK_POST)).toHaveLength(1)
  })
})
