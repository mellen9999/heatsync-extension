// The mod tools with no heatsync account: chat modes, shield mode, shoutouts and blocked terms go straight to
// twitch's helix with a twitch login this device holds (twitch's device code flow). One login asks for everything a
// device login can do, in one consent (TD_ALL_SCOPES: chat, whispers, follows and every mod tool). A login made
// before this holds fewer: it is asked once, with the whole set, when a tool needs a permission it lacks, and the new
// login replaces it only when it is the same person. After the yes the token's own validate answer says what it
// holds, so nothing asks again. The token stays in this browser's extension storage. A renewal goes through
// heatsync's refresh door, which swaps the refresh token and stores nothing (twitch wants the app's secret for it).
// Answers are shaped like heatsync's own /api/mod routes, so the handlers that call them map them as before.

const TD_CLIENT_ID = 'sg83a8lhh4pqoas0u9runkijxmz2ds'
const TD_KEY = 'twitch_device_grant'
const TD_ID = 'https://id.twitch.tv/oauth2'
const TD_HELIX = 'https://api.twitch.tv/helix'
// the table is heatsync's server/auth/twitch-scopes.ts DEVICE_TOOL_SCOPES; the refresh door passes nothing outside it
const TD_TOOL_SCOPES = {
  chat_settings: ['moderator:manage:chat_settings'],
  shield: ['moderator:read:shield_mode', 'moderator:manage:shield_mode'],
  blocked_terms: ['moderator:read:blocked_terms', 'moderator:manage:blocked_terms'],
  shoutouts: ['moderator:manage:shoutouts'],
  raids: ['channel:manage:raids'],
}
// the widest a device login may be, asked whole: chat, the ban and delete scopes, whispers, follows, every mod tool
// (the server's TWITCH_DEVICE_ALL_SCOPES, the same set; the refresh door passes no more). The tools above are listed
// once; the rest of the set is the other tools' permissions.
const TD_ALL_SCOPES = `chat:read chat:edit user:read:emotes moderator:manage:banned_users moderator:manage:chat_messages user:read:moderated_channels user:manage:whispers user:read:follows moderator:manage:announcements channel:manage:polls channel:manage:predictions channel:manage:vips channel:manage:moderators ${Object.values(TD_TOOL_SCOPES).flat().join(' ')}`
const TD_ROUTES = {
  'chat-settings': 'chat_settings',
  shield: 'shield',
  'blocked-terms': 'blocked_terms',
  shoutout: 'shoutouts',
  '/twitch/raid': 'raids', // no heatsync route
}

let tdPending = null

const tdReply = (status, body) => ({ ok: status < 300, status, json: async () => body })
const tdNeed = (tool) => tdReply(401, { relink_required: true, error: 'relink_required', device_tool: tool })

async function tdRead() {
  /** @type {Record<string, any>} */
  const held = await chrome.storage.local.get(TD_KEY)
  const g = held[TD_KEY]
  return g && typeof g.access_token === 'string' && typeof g.refresh_token === 'string' ? g : null
}
const tdSave = (g) => chrome.storage.local.set({ [TD_KEY]: g })
const tdDrop = () => chrome.storage.local.remove(TD_KEY)

/** what a call needs: a read of the chat modes needs no permission, a read of shield or blocked terms only its read one */
function tdNeeds(tool, method) {
  if (method === 'GET' && tool === 'chat_settings') return []
  if (method === 'GET') return TD_TOOL_SCOPES[tool].slice(0, 1)
  return TD_TOOL_SCOPES[tool]
}

/** {scopes, user_id, login} for a token, null when twitch calls it dead */
async function tdValidate(token) {
  const res = await fetchWithTimeout(`${TD_ID}/validate`, { headers: { Authorization: `OAuth ${token}` } })
  if (res.status === 401) return null
  if (!res.ok) throw new Error(`twitch ${res.status}`)
  return res.json()
}

let tdRenewing = null
function tdRenew(g) {
  tdRenewing ||= (async () => {
    const res = await fetchWithTimeout(`${API_URL}/api/cli/platform/refresh`, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform: 'twitch', refresh_token: g.refresh_token }),
    })
    const body = await res.json().catch(() => null)
    if (res.ok && typeof body?.access_token === 'string') {
      const next = {
        ...g,
        access_token: body.access_token,
        refresh_token:
          typeof body.refresh_token === 'string' && body.refresh_token ? body.refresh_token : g.refresh_token,
        expires_at: Date.now() + (Number(body.expires_in) || 3600) * 1000,
      }
      await tdSave(next)
      return next
    }
    // only twitch refusing the login ends it; anything else keeps it for later
    if (res.status === 401 && body?.error_code === 'refresh_refused') {
      await tdDrop()
      return null
    }
    throw new Error('twitch did not answer')
  })().finally(() => {
    tdRenewing = null
  })
  return tdRenewing
}

async function tdGrant() {
  const g = await tdRead()
  if (!g) return null
  return g.expires_at - Date.now() > 5 * 60_000 ? g : tdRenew(g)
}

async function tdHelix(g, path, method = 'GET', body) {
  return fetchWithTimeout(`${TD_HELIX}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${g.access_token}`,
      'Client-Id': TD_CLIENT_ID,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
}

async function tdId(g, login) {
  const name = String(login || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
  if (!name) return null
  const res = await tdHelix(g, `/users?login=${name}`)
  if (!res.ok) throw new Error(`twitch ${res.status}`)
  return (await res.json()).data?.[0]?.id || null
}

async function tdFail(res) {
  const body = await res.json().catch(() => null)
  return tdReply(res.status, { error: String(body?.message || `twitch ${res.status}`).slice(0, 160) })
}

async function tdRun(tool, method, p, g, bid) {
  if (tool === 'raids') {
    const to = await tdId(g, p.to_user)
    if (!to) return tdReply(404, { error: 'no twitch channel by that name' })
    const res = await tdHelix(g, `/raids?from_broadcaster_id=${bid}&to_broadcaster_id=${to}`, 'POST')
    return res.ok ? tdReply(200, { success: true }) : tdFail(res)
  }
  const who = `broadcaster_id=${bid}&moderator_id=${encodeURIComponent(g.user_id)}`
  if (tool === 'chat_settings') {
    const path = `/chat/settings?${who}`
    if (method === 'GET') {
      const res = await tdHelix(g, path)
      return res.ok ? tdReply(200, (await res.json()).data?.[0] || {}) : tdFail(res)
    }
    const res = await tdHelix(g, path, 'PATCH', p.settings)
    return res.ok ? tdReply(200, { success: true }) : tdFail(res)
  }
  if (tool === 'shield') {
    const path = `/moderation/shield_mode?${who}`
    const res = method === 'GET' ? await tdHelix(g, path) : await tdHelix(g, path, 'PUT', { is_active: !!p.is_active })
    if (!res.ok) return tdFail(res)
    const row = (await res.json()).data?.[0]
    return tdReply(200, { success: true, is_active: !!row?.is_active, last_activated_at: row?.last_activated_at })
  }
  if (tool === 'shoutouts') {
    const to = await tdId(g, p.to_user)
    if (!to) return tdReply(404, { error: 'no twitch user by that name' })
    const res = await tdHelix(
      g,
      `/chat/shoutouts?from_broadcaster_id=${bid}&to_broadcaster_id=${to}&moderator_id=${encodeURIComponent(g.user_id)}`,
      'POST',
    )
    return res.ok ? tdReply(200, { success: true }) : tdFail(res)
  }
  const base = `/moderation/blocked_terms?${who}`
  if (method === 'GET') {
    const terms = []
    let after = ''
    for (let page = 0; page < 100; page++) {
      const res = await tdHelix(g, `${base}&first=100${after ? `&after=${encodeURIComponent(after)}` : ''}`)
      if (!res.ok) return tdFail(res)
      const body = await res.json()
      terms.push(...(body.data || []))
      after = body.pagination?.cursor || ''
      if (!after) break
    }
    terms.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    return tdReply(200, { terms, truncated: !!after })
  }
  const res =
    method === 'POST'
      ? await tdHelix(g, base, 'POST', { text: String(p.text || '').slice(0, 500) })
      : await tdHelix(g, `${base}&id=${encodeURIComponent(String(p.id || ''))}`, 'DELETE')
  if (!res.ok) return tdFail(res)
  return tdReply(200, method === 'POST' ? { term: (await res.json()).data?.[0] } : { success: true })
}

/**
 * heatsync's /api/mod call `method url body`, done by this device's twitch login. Answers like the route would:
 * 401 with device_tool = this tool's permission is missing (the page asks once), 401 bare = no heatsync account
 * and no twin here.
 */
async function deviceModFetch(method, url, body) {
  const u = new URL(url)
  const tool = TD_ROUTES[u.pathname.replace('/api/mod/', '')]
  if (!tool) return tdReply(401, { error: 'auth_required' })
  let g = await tdGrant()
  if (!g) return tdNeed(tool)
  let info = await tdValidate(g.access_token)
  if (!info) {
    g = await tdRenew(g)
    info = g && (await tdValidate(g.access_token))
    if (!info) return tdNeed(tool)
  }
  const has = new Set(info.scopes || [])
  if (!tdNeeds(tool, method).every((s) => has.has(s))) return tdNeed(tool)
  const p = { ...Object.fromEntries(u.searchParams), ...body }
  const bid = /^\d{1,20}$/.test(String(p.broadcaster_id || '')) ? String(p.broadcaster_id) : await tdId(g, p.channel)
  if (!bid) return tdReply(404, { error: 'no twitch channel by that name' })
  return tdRun(tool, method, p, g, bid)
}

/** a /api/mod call: heatsync with the account's bearer, else this device's own twitch login */
async function modFetch(authToken, url, init = {}) {
  if (authToken)
    return fetchWithTimeout(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${authToken}` } })
  return deviceModFetch(init.method || 'GET', url, init.body ? JSON.parse(init.body) : {})
}

/** Start twitch's device code login for the whole set, whichever tool asked (an unknown tool starts nothing). */
async function deviceLoginStart(tool) {
  if (!TD_TOOL_SCOPES[tool]) return { ok: false }
  const scopes = TD_ALL_SCOPES
  const res = await fetchWithTimeout(`${TD_ID}/device`, {
    method: 'POST',
    body: new URLSearchParams({ client_id: TD_CLIENT_ID, scopes }),
  })
  const d = await res.json().catch(() => null)
  const url = String(d?.verification_uri || '')
  if (!res.ok || !d?.device_code || !url.startsWith('https://www.twitch.tv/')) return { ok: false }
  tdPending = { device_code: d.device_code, scopes, until: Date.now() + (Number(d.expires_in) || 600) * 1000 }
  return { ok: true, code: String(d.user_code), url, interval: Math.max(5, Number(d.interval) || 5) }
}

/** end a login nobody keeps (another person's): twitch is told, the answer does not matter */
const tdRevoke = (token) =>
  fetchWithTimeout(`${TD_ID}/revoke`, {
    method: 'POST',
    body: new URLSearchParams({ client_id: TD_CLIENT_ID, token }),
  }).catch(() => null)

/**
 * One poll of the pending login: {state: 'ok' | 'wait' | 'no' | 'other'}. A login already held is replaced only by
 * the same person's; another person's is ended at twitch and the held one stays exactly as it was ('other').
 */
async function deviceLoginPoll() {
  if (!tdPending || Date.now() > tdPending.until) return { state: 'no' }
  const res = await fetchWithTimeout(`${TD_ID}/token`, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: TD_CLIENT_ID,
      scopes: tdPending.scopes,
      device_code: tdPending.device_code,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    }),
  })
  const d = await res.json().catch(() => null)
  if (!res.ok) {
    if (/pending|slow_down/.test(String(d?.message || ''))) return { state: 'wait' }
    tdPending = null
    return { state: 'no' }
  }
  const who = await tdValidate(d.access_token)
  if (!who?.user_id || !d.refresh_token) return { state: 'no' }
  const held = await tdRead()
  if (held && String(held.user_id) !== String(who.user_id)) {
    tdPending = null
    await tdRevoke(d.access_token)
    return { state: 'other' }
  }
  await tdSave({
    access_token: d.access_token,
    refresh_token: d.refresh_token,
    expires_at: Date.now() + (Number(d.expires_in) || 3600) * 1000,
    user_id: String(who.user_id),
    login: String(who.login || ''),
  })
  tdPending = null
  return { state: 'ok' }
}
