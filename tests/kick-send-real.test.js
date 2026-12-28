// kick-send.js, the shipped source run over a fake background: every answer the relay can give
// and what the sender does with it (the one place a kick line can post twice or not at all)
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'kick-send.js'), 'utf8')

// replies: a list of answers (or functions) handed out in order to kick_send_message
function load({ replies = [], resolve = { channelId: 7 }, unkick } = {}) {
  const sent = []
  const waits = []
  const timers = []
  let n = 0
  const g = {
    safeSendMessage: (m) => {
      if (m.type === 'kick_resolve_channel') return Promise.resolve(resolve)
      if (m.type !== 'kick_send_message') return Promise.resolve({ ok: true })
      sent.push(m)
      const r = replies[Math.min(n++, replies.length - 1)]
      if (r === 'sync-throw') throw new Error('extension context invalidated')
      if (r === 'hang') return new Promise(() => {})
      if (r === 'throw') return Promise.reject(new Error('port closed'))
      return Promise.resolve(typeof r === 'function' ? r(m) : r)
    },
    // the 30s sentinel is held for the test to fire; backoffs run at once and are recorded
    setTimeout: (fn, ms) => {
      if (ms >= 30000) {
        const t = { fn, ms }
        timers.push(t)
        return t
      }
      waits.push(ms)
      return globalThis.setTimeout(fn, 0)
    },
    clearTimeout: (t) => {
      const i = timers.indexOf(t)
      if (i >= 0) timers.splice(i, 1)
    },
    log: () => {},
    t: (k) => k,
    fetch: async () => ({ ok: false }),
    _unkickEmotes: unkick,
  }
  const api = new Function(
    ...Object.keys(g),
    `${SRC}\nreturn { sendKickMessage, resolveKickChannelId, kickChatModeBody, kickChatModeMatches, setKickChatMode, kickChannelIdCache }`,
  )(...Object.values(g))
  return { api, sent, waits, timers }
}

describe('kick send answers', () => {
  test('ok posts once', async () => {
    const { api, sent } = load({ replies: [{ ok: true }] })
    expect(await api.sendKickMessage('chan', 'hi')).toBe(true)
    expect(sent.length).toBe(1)
    expect(sent[0]).toMatchObject({ channelId: 7, content: 'hi', reply: null })
  })

  test('no channel id → no_channel and nothing is sent', async () => {
    const { api, sent } = load({ resolve: {}, replies: [{ ok: true }] })
    expect(await api.sendKickMessage('ghost', 'hi')).toBe('no_channel')
    expect(sent.length).toBe(0)
  })

  test('the channel id is looked up once per slug, and the cache is bounded', async () => {
    const { api } = load()
    await api.resolveKickChannelId('a')
    await api.resolveKickChannelId('a')
    await api.resolveKickChannelId('b')
    expect(api.kickChannelIdCache.size).toBe(2)
    for (let i = 0; i < 260; i++) await api.resolveKickChannelId(`s${i}`)
    expect(api.kickChannelIdCache.size).toBeLessThanOrEqual(200)
  })

  for (const err of ['no_channel', 'no_kick_tab', 'kick_bridge_timeout', 'kick_not_logged_in', 'missing params']) {
    test(`${err} is fatal: one attempt, no wait`, async () => {
      const { api, sent, waits } = load({ replies: [{ ok: false, error: err }] })
      expect(await api.sendKickMessage('c', 'hi')).toBe(err)
      expect(sent.length).toBe(1)
      expect(waits).toEqual([])
    })
  }

  test('a 5xx that may have landed is unconfirmed and never resent', async () => {
    const { api, sent } = load({ replies: [{ ok: false, error: 'bad gateway', status: 502 }] })
    expect(await api.sendKickMessage('c', 'hi')).toBe('kick_unconfirmed')
    expect(sent.length).toBe(1)
  })

  test('no status and no network word (worker died mid-answer) is unconfirmed, not resent', async () => {
    const { api, sent } = load({ replies: [{ ok: false, error: 'port closed' }] })
    expect(await api.sendKickMessage('c', 'hi')).toBe('kick_unconfirmed')
    expect(sent.length).toBe(1)
  })

  test('no answer at all counts as no_response → unconfirmed', async () => {
    const { api, sent } = load({ replies: [null] })
    expect(await api.sendKickMessage('c', 'hi')).toBe('kick_unconfirmed')
    expect(sent.length).toBe(1)
  })

  // "Failed to fetch" is also what a connection cut after the request left says, and kick has no idempotency key:
  // a second post could double the line. one post, the plain failure told, no wait
  test('a fetch that threw is told as it is and never retried: one post, no waits', async () => {
    for (const error of ['Failed to fetch', 'NetworkError when attempting to fetch resource.', 'Load failed']) {
      const { api, sent, waits } = load({ replies: [{ ok: false, error }, { ok: true }] })
      expect(await api.sendKickMessage('c', 'hi')).toBe(error)
      expect(sent.length).toBe(1)
      expect(waits).toEqual([])
    }
  })

  test('a refused line (4xx) retries at most 3 times then reports the error', async () => {
    const { api, sent } = load({ replies: [{ ok: false, error: 'slow down', status: 429 }] })
    expect(await api.sendKickMessage('c', 'hi')).toBe('slow down')
    expect(sent.length).toBe(3)
  })

  test('a port that rejects mid-send may have posted: unconfirmed, one attempt', async () => {
    const { api, sent } = load({ replies: ['throw'] })
    expect(await api.sendKickMessage('c', 'hi')).toBe('kick_unconfirmed')
    expect(sent.length).toBe(1)
  })

  test('a send that throws before it starts retries on the backoff, then says send_failed', async () => {
    const { api, sent, waits } = load({ replies: ['sync-throw'] })
    expect(await api.sendKickMessage('c', 'hi')).toBe('send_failed')
    expect(sent.length).toBe(3)
    expect(waits).toEqual([750, 1500])
  })

  test('the 30s sentinel answers unconfirmed and never resends', async () => {
    const { api, sent, timers } = load({ replies: ['hang'] })
    const p = api.sendKickMessage('c', 'hi')
    await new Promise((r) => globalThis.setTimeout(r, 5))
    expect(timers.length).toBe(1)
    timers[0].fn()
    expect(await p).toBe('kick_unconfirmed')
    expect(sent.length).toBe(1)
  })

  test('an answer after the sentinel fired is ignored (no second resolve, no resend)', async () => {
    let late
    const { api, sent, timers } = load({ replies: [() => new Promise((r) => (late = r))] })
    const p = api.sendKickMessage('c', 'hi')
    await new Promise((r) => globalThis.setTimeout(r, 5))
    timers[0].fn()
    expect(await p).toBe('kick_unconfirmed')
    late({ ok: true })
    await new Promise((r) => globalThis.setTimeout(r, 5))
    expect(sent.length).toBe(1)
  })

  test('a reply kick refuses (4xx) goes out flat once, without using a retry', async () => {
    const { api, sent } = load({ replies: [{ ok: false, error: 'bad ref', status: 400 }, { ok: true }] })
    const reply = { id: 'm1' }
    expect(await api.sendKickMessage('c', 'hi', reply)).toBe(true)
    expect(sent.map((s) => s.reply)).toEqual([reply, null])
  })

  test('invalid_emote strips the tokens to bare names and delivers once more', async () => {
    const { api, sent } = load({
      replies: [{ ok: false, error: 'x', code: 'invalid_emote', status: 400 }, { ok: true }],
    })
    expect(await api.sendKickMessage('c', 'a [emote:37226:KEKW] b')).toBe(true)
    expect(sent.map((s) => s.content)).toEqual(['a [emote:37226:KEKW] b', 'a KEKW b'])
  })

  test('invalid_emote on a line with no token is not a loop', async () => {
    const { api, sent } = load({ replies: [{ ok: false, error: 'x', code: 'invalid_emote', status: 400 }] })
    await api.sendKickMessage('c', 'plain')
    expect(sent.length).toBeLessThanOrEqual(3)
  })

  test('the bundle _unkickEmotes is preferred over the fallback strip', async () => {
    const { api, sent } = load({
      replies: [{ ok: false, code: 'invalid_emote', status: 400 }, { ok: true }],
      unkick: () => 'custom',
    })
    await api.sendKickMessage('c', '[emote:1:A]')
    expect(sent[1].content).toBe('custom')
  })
})

describe('kick chat modes', () => {
  const { api } = load()
  test('body is flat booleans; twitch -1 means off', () => {
    expect(api.kickChatModeBody('slow', 30)).toEqual({ slow_mode: true, message_interval: 30 })
    expect(api.kickChatModeBody('slow', -1)).toEqual({ slow_mode: false, message_interval: 0 })
    expect(api.kickChatModeBody('followers', 0)).toEqual({ followers_mode: true })
    expect(api.kickChatModeBody('followers', -1)).toEqual({ followers_mode: false })
    expect(api.kickChatModeBody('emoteonly', true)).toEqual({ emotes_mode: true })
    expect(api.kickChatModeBody('subscribers', false)).toEqual({ subscribers_mode: false })
    expect(api.kickChatModeBody('nope', 1)).toBeNull()
  })
  test('matches reads only the flag off the echoed row', () => {
    expect(api.kickChatModeMatches('slow', 10, { slow_mode: true })).toBe(true)
    expect(api.kickChatModeMatches('slow', 10, { slow_mode: false })).toBe(false)
    expect(api.kickChatModeMatches('slow', 10, {})).toBe(false)
    expect(api.kickChatModeMatches('slow', 10, null)).toBe(false)
  })
  test('unknown mode, no chatroom, refused, not applied, applied', async () => {
    const mk = (msgs, fetchOk = false) => {
      const g = {
        safeSendMessage: async (m) => msgs[m.type]?.(m) ?? {},
        log: () => {},
        t: (k) => `T:${k}`,
        fetch: async () => ({ ok: fetchOk, json: async () => ({ id: 9 }) }),
      }
      return new Function(...Object.keys(g), `${SRC}\nreturn setKickChatMode`)(...Object.values(g))
    }
    expect(await mk({})('s', 'nope', 1)).toEqual({ ok: false, error: 'kick has no such chat mode' })
    expect(await mk({})('s', 'slow', 5)).toEqual({ ok: false, error: 'kick chatroom not found' })
    const base = { kick_chatroom_id: () => ({ id: 3 }) }
    expect(
      (await mk({ ...base, kick_set_chat_mode: () => ({ ok: false, error: 'kick_not_logged_in' }) })('s', 'slow', 5))
        .error,
    ).toBe('T:mc_notif_r_kick_not_logged_in')
    expect(
      (await mk({ ...base, kick_set_chat_mode: () => ({ ok: true, row: { slow_mode: false } }) })('s', 'slow', 5))
        .error,
    ).toMatch(/did not apply/)
    expect(
      await mk({ ...base, kick_set_chat_mode: () => ({ ok: true, row: { slow_mode: true } }) })('s', 'slow', 5),
    ).toEqual({ ok: true })
    // the public read is the fallback when the worker has no id; a mod PUT carries the chatroom id
    let put
    const f = mk(
      {
        kick_set_chat_mode: (m) => {
          put = m
          return { ok: true, row: { emotes_mode: true } }
        },
      },
      true,
    )
    expect(await f('s', 'emoteonly', true)).toEqual({ ok: true })
    expect(put.chatroomId).toBe(9)
  })
})
