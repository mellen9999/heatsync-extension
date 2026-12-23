// Twitch whispers with no heatsync account: the device keeps its own twitch login (heatsync's no-account pair, the
// terminal's door at /cli), reads whispers from twitch's EventSub socket and sends them with helix. Whisper words
// stay between this worker and twitch and live in memory only; heatsync sees the sign-in and its renewals.
// Everything outside (fetch, socket, timers, storage) is handed in, so the whole of it runs under test.

const WD_EVENTSUB_URL = 'wss://eventsub.wss.twitch.tv/ws'
const WD_PAIR_URL = 'https://heatsync.org/cli?ask=whispers'
const WD_SCOPE = 'user:manage:whispers'
const WD_ROWS_MAX = 200
const WD_SEEN_MAX = 500
const WD_FRAME_MAX = 32768
const WD_TEXT_MAX = 10000
const WD_BACKOFF_MAX_MS = 60000
const WD_RENEW_EARLY_MS = 5 * 60000

// every string from a frame or an answer: control and bidi-override characters out, length bounded
function wdClean(v, max) {
  if (typeof v !== 'string') return ''
  return v.slice(0, max).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
}
const wdId = (v) => (typeof v === 'string' && /^\d{1,20}$/.test(v) ? v : '')
const wdLogin = (v) => (typeof v === 'string' && /^[A-Za-z0-9_]{1,25}$/.test(v) ? v.toLowerCase() : '')
// twitch's reconnect_url is used as given, but only when it is twitch's own socket host
function wdSocketUrl(v) {
  return typeof v === 'string' && v.startsWith('wss://eventsub.wss.twitch.tv/') && v.length < 2048 ? v : ''
}

// a helix whisper send's refusal, as the key of the plain words for it
function wdSendError(status) {
  if (status === 400) return 'wd_err_rejected'
  if (status === 401) return 'wd_err_phone'
  if (status === 403) return 'wd_err_blocked'
  if (status === 404) return 'wd_err_nouser'
  if (status === 429) return 'wd_err_rate'
  return 'wd_err_unreachable'
}

/**
 * @param {{ fetch: any, WebSocket: any, setTimeout: any, clearTimeout: any, now: () => number, api: string,
 *   loadGrant: () => Promise<any>, saveGrant: (g: any) => Promise<void>, loadPair: () => Promise<any>,
 *   savePair: (p: any) => Promise<void>, hasHsLogin: () => Promise<boolean>, emit: (m: any) => void,
 *   keepAwake: () => void }} deps
 */
function createWhisperDirect(deps) {
  // phase: off (a heatsync login has whispers) | need_login | pairing | need_scope | connecting | live | revoked
  let phase = 'need_login'
  let grant = null
  let me = null // { userId, login, clientId }
  let pair = null // { deviceCode, userCode, expiresAt, interval }
  let note = ''
  const rows = []
  const seen = new Set()
  let ws = null
  let next = null // the socket session_reconnect named, until its welcome
  let aliveTimer = null
  let retryTimer = null
  let pollTimer = null
  let backoff = 1000
  let keepaliveMs = 13000
  let epoch = 0 // bumped by every stop: an await from before it must not act after it

  const state = () => ({
    ok: true,
    phase,
    note,
    code: phase === 'pairing' && pair ? pair.userCode : '',
    url: WD_PAIR_URL,
    me: me ? { userId: me.userId, login: me.login } : null,
    rows: phase === 'off' ? [] : rows.slice(),
  })

  function setPhase(p, why = '') {
    if (p === phase && why === note) return
    phase = p
    note = why
    deps.emit({ type: 'whisper_direct', event: 'state', phase, note, code: state().code, url: WD_PAIR_URL })
  }

  function addRow(row) {
    rows.push(row)
    if (rows.length > WD_ROWS_MAX) rows.shift()
  }

  function seenBefore(id) {
    if (!id) return false
    if (seen.has(id)) return true
    seen.add(id)
    if (seen.size > WD_SEEN_MAX) seen.delete(seen.values().next().value)
    return false
  }

  function dropSocket(sock) {
    if (!sock) return
    sock.onmessage = sock.onclose = sock.onerror = null
    try {
      sock.close()
    } catch {}
  }

  function stopReader() {
    epoch++
    deps.clearTimeout(aliveTimer)
    deps.clearTimeout(retryTimer)
    aliveTimer = retryTimer = null
    dropSocket(ws)
    dropSocket(next)
    ws = next = null
  }

  async function forget() {
    grant = null
    me = null
    await deps.saveGrant(null)
  }

  async function json(res) {
    try {
      return await res.json()
    } catch {
      return null
    }
  }

  // ---- the login: start a pair, the person types its code on /cli, poll until the grant arrives

  async function connect() {
    if (await deps.hasHsLogin()) return state()
    deps.clearTimeout(pollTimer)
    pollTimer = null
    stopReader()
    try {
      const res = await deps.fetch(`${deps.api}/api/cli/pair/start`, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: 'browser extension', grant: 'twitch' }),
      })
      const j = res.ok ? await json(res) : null
      const userCode = wdClean(j?.user_code, 16)
      const deviceCode = typeof j?.device_code === 'string' ? j.device_code.slice(0, 100) : ''
      if (!userCode || !deviceCode) throw new Error(`pair start ${res.status}`)
      pair = {
        userCode,
        deviceCode,
        expiresAt: deps.now() + Math.min(Number(j.expires_in) || 600, 900) * 1000,
        interval: Math.min(Math.max(Number(j.interval) || 5, 2), 30) * 1000,
      }
      await deps.savePair(pair)
      setPhase('pairing')
      pollLater(pair.interval)
    } catch {
      setPhase('need_login', 'wd_err_heatsync')
    }
    return state()
  }

  function pollLater(ms) {
    deps.clearTimeout(pollTimer)
    pollTimer = deps.setTimeout(poll, ms)
  }

  async function endPair(p, why) {
    pollTimer = null
    pair = null
    await deps.savePair(null)
    setPhase(p, why)
  }

  async function poll() {
    const p = pair
    if (!p) return
    deps.keepAwake()
    if (deps.now() > p.expiresAt) return endPair('need_login', 'wd_err_code')
    let res = null
    try {
      res = await deps.fetch(`${deps.api}/api/cli/pair/poll`, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_code: p.deviceCode }),
      })
    } catch {}
    const j = res ? await json(res) : null
    if (pair !== p) return
    if (res?.status === 410) return endPair('need_login', 'wd_err_code')
    const g = res?.ok && j?.status === 'grant' ? j.grant : null
    if (g?.platform !== 'twitch' || typeof g.access_token !== 'string' || !g.access_token) {
      return pollLater(res?.status === 429 ? p.interval * 2 : p.interval)
    }
    pair = null
    await deps.savePair(null)
    if (await deps.hasHsLogin()) return
    grant = {
      access: g.access_token,
      refresh: typeof g.refresh_token === 'string' ? g.refresh_token : '',
      expiresAt: deps.now() + (Number(g.expires_in) || 3600) * 1000,
    }
    await deps.saveGrant(grant)
    await start()
  }

  // ---- the token

  // 'ok' | 'gone' (twitch refused the login: sign in again) | 'later' (no answer: keep it)
  async function renew() {
    const g = grant
    if (!g?.refresh) return 'gone'
    try {
      const res = await deps.fetch(`${deps.api}/api/cli/platform/refresh`, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: 'twitch', refresh_token: g.refresh }),
      })
      const j = await json(res)
      if (grant !== g) return 'later'
      if (res.ok && typeof j?.access_token === 'string' && j.access_token) {
        grant = {
          access: j.access_token,
          refresh: typeof j.refresh_token === 'string' && j.refresh_token ? j.refresh_token : g.refresh,
          expiresAt: deps.now() + (Number(j.expires_in) || 3600) * 1000,
        }
        await deps.saveGrant(grant)
        return 'ok'
      }
      return res.status === 401 && j?.error_code === 'refresh_refused' ? 'gone' : 'later'
    } catch {
      return 'later'
    }
  }

  // who the token is and what it may do, asked of twitch itself
  async function validate(retried = false) {
    if (grant.expiresAt - deps.now() < WD_RENEW_EARLY_MS && (await renew()) === 'gone') return 'gone'
    const res = await deps.fetch('https://id.twitch.tv/oauth2/validate', {
      credentials: 'omit',
      headers: { Authorization: `OAuth ${grant.access}` },
    })
    if (res.status === 401) {
      if (retried) return 'gone'
      const r = await renew()
      return r === 'ok' ? validate(true) : r
    }
    const j = res.ok ? await json(res) : null
    const userId = wdId(j?.user_id)
    const clientId = typeof j?.client_id === 'string' ? j.client_id.slice(0, 64) : ''
    if (!userId || !clientId) return 'later'
    me = { userId, clientId, login: wdLogin(j.login) }
    return Array.isArray(j.scopes) && j.scopes.includes(WD_SCOPE) ? 'ok' : 'scope'
  }

  async function helix(path, init = {}, retried = false) {
    const res = await deps.fetch(`https://api.twitch.tv/helix/${path}`, {
      ...init,
      credentials: 'omit',
      headers: { Authorization: `Bearer ${grant.access}`, 'Client-Id': me.clientId, ...init.headers },
    })
    if (res.status === 401 && !retried && (await renew()) === 'ok') return helix(path, init, true)
    return res
  }

  // ---- the reader

  function retry() {
    if (retryTimer || !grant) return
    setPhase('connecting', 'wd_err_unreachable')
    retryTimer = deps.setTimeout(() => {
      retryTimer = null
      start()
    }, backoff)
    backoff = Math.min(backoff * 2, WD_BACKOFF_MAX_MS)
  }

  async function lost() {
    stopReader()
    await forget()
    setPhase('need_login', 'wd_err_expired')
  }

  /** read whispers if there is a login to read them with; safe to call any time */
  async function start() {
    if (await deps.hasHsLogin()) return standDown()
    if (ws || (pollTimer && pair)) return state()
    if (!grant) grant = await deps.loadGrant()
    if (!grant) {
      pair = pair || (await deps.loadPair())
      if (pair) {
        setPhase('pairing')
        pollLater(0)
      } else if (phase !== 'revoked') setPhase('need_login', note)
      return state()
    }
    deps.clearTimeout(retryTimer)
    retryTimer = null
    const at = ++epoch
    setPhase('connecting')
    let v = 'later'
    try {
      v = await validate()
    } catch {}
    if (at !== epoch) return state()
    if (v === 'gone') await lost()
    else if (v === 'scope') setPhase('need_scope')
    else if (v === 'later') retry()
    else ws = open(WD_EVENTSUB_URL)
    return state()
  }

  function alive() {
    deps.clearTimeout(aliveTimer)
    // silence past twitch's own keepalive = a dead socket
    aliveTimer = deps.setTimeout(() => {
      stopReader()
      retry()
    }, keepaliveMs)
  }

  function open(url) {
    const sock = new deps.WebSocket(url)
    sock.onmessage = (e) => frame(sock, e?.data).catch(() => {})
    sock.onclose = sock.onerror = () => {
      if (sock === next) {
        dropSocket(next)
        next = null
      } else if (sock === ws) {
        stopReader()
        retry()
      }
    }
    alive()
    return sock
  }

  async function subscribe(sessionId) {
    const at = epoch
    let status = 0
    try {
      const res = await helix('eventsub/subscriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'user.whisper.message',
          version: '1',
          condition: { user_id: me.userId },
          transport: { method: 'websocket', session_id: sessionId },
        }),
      })
      status = res.status
    } catch {}
    if (at !== epoch) return
    if (status === 202 || status === 409) {
      backoff = 1000
      setPhase('live')
      return
    }
    if (status === 401) return lost()
    stopReader()
    if (status === 403) setPhase('need_scope')
    else retry()
  }

  async function frame(sock, data) {
    if (sock !== ws && sock !== next) return
    if (typeof data !== 'string' || data.length > WD_FRAME_MAX) return
    let f
    try {
      f = JSON.parse(data)
    } catch {
      return
    }
    const type = f?.metadata?.message_type
    if (typeof type !== 'string') return
    deps.keepAwake()
    alive()
    const session = f.payload?.session
    if (type === 'session_welcome') {
      const secs = Number(session?.keepalive_timeout_seconds)
      keepaliveMs = (secs > 0 && secs <= 600 ? secs : 10) * 1000 + 3000
      alive()
      if (sock === next) {
        // the subscription moved with the session: the old socket goes now, nothing is asked again
        dropSocket(ws)
        ws = next
        next = null
        setPhase('live')
      } else if (typeof session?.id === 'string' && session.id) await subscribe(session.id.slice(0, 200))
      return
    }
    if (type === 'session_reconnect') {
      const url = wdSocketUrl(session?.reconnect_url)
      if (url && !next) next = open(url)
      return
    }
    if (type === 'revocation') {
      stopReader()
      await forget()
      setPhase('revoked')
      return
    }
    if (type !== 'notification') return
    if (f.metadata.subscription_type !== 'user.whisper.message') return
    const ev = f.payload?.event
    const fromId = wdId(ev?.from_user_id)
    const login = wdLogin(ev?.from_user_login)
    const text = wdClean(ev?.whisper?.text, WD_TEXT_MAX)
    if (!fromId || !login || !text || ev.to_user_id !== me?.userId) return
    const id = wdClean(ev.whisper_id, 80)
    const mid = wdClean(f.metadata.message_id, 80)
    // a redelivery repeats the message id; the whisper id is the line itself
    if ((mid && seenBefore(`m:${mid}`)) || (id && seenBefore(`w:${id}`))) return
    const row = {
      self: false,
      userId: fromId,
      login,
      name: wdClean(ev.from_user_name, 50) || login,
      text,
      id,
      time: Date.parse(f.metadata.message_timestamp) || deps.now(),
    }
    addRow(row)
    deps.emit({ type: 'whisper_direct', event: 'row', row })
  }

  // ---- sending

  /** @returns {Promise<{ ok: true, row: any } | { ok: false, error: string }>} error = a message key */
  async function send(toUserId, text, toLogin = '') {
    if (await deps.hasHsLogin()) return { ok: false, error: 'wd_err_connect' }
    if (!grant || !me) await start()
    if (!grant || !me || phase === 'need_scope') return { ok: false, error: 'wd_err_connect' }
    const to = wdId(String(toUserId ?? ''))
    const message = typeof text === 'string' ? text.slice(0, WD_TEXT_MAX) : ''
    if (!to) return { ok: false, error: 'wd_err_nouser' }
    if (!message.trim() || to === me.userId) return { ok: false, error: 'wd_err_rejected' }
    let res
    try {
      res = await helix(`whispers?from_user_id=${me.userId}&to_user_id=${to}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message }),
      })
    } catch {
      return { ok: false, error: 'wd_err_unreachable' }
    }
    if (res.status !== 204) return { ok: false, error: wdSendError(res.status) }
    const row = {
      self: true,
      userId: to,
      login: wdLogin(toLogin),
      name: wdLogin(toLogin),
      text: message,
      id: `out-${deps.now()}-${rows.length}`,
      time: deps.now(),
    }
    addRow(row)
    return { ok: true, row }
  }

  /** a heatsync login carries whispers: this path stops and holds nothing on screen */
  function standDown() {
    stopReader()
    deps.clearTimeout(pollTimer)
    pollTimer = null
    pair = null
    deps.savePair(null)
    rows.length = 0
    setPhase('off')
    return state()
  }

  /** the person's own disconnect: the login is revoked at twitch and forgotten here */
  async function disconnect() {
    stopReader()
    deps.clearTimeout(pollTimer)
    pollTimer = null
    pair = null
    await deps.savePair(null)
    if (!grant) grant = await deps.loadGrant()
    if (grant && me) {
      deps
        .fetch('https://id.twitch.tv/oauth2/revoke', {
          method: 'POST',
          credentials: 'omit',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ client_id: me.clientId, token: grant.access }).toString(),
        })
        .catch(() => {})
    }
    await forget()
    rows.length = 0
    setPhase('need_login')
    return state()
  }

  return { start, connect, disconnect, send, standDown, state }
}

export { createWhisperDirect, WD_PAIR_URL, wdSendError }
