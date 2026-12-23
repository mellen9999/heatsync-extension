// omni-rows.js — ctrl+k search, the pure half: the site's search answer as rows, and the keys over them.
//
// The site's ctrl+k opens its search box, which asks ONE route — GET /api/search?q=…&mode=all — and draws the
// server's ranked groups (channels, people, posts, emotes, chat logs). The server ranks; this file only reads
// the answer. Every word of it is a stranger's: cut to one line, a link built from a checked piece (never taken
// whole), a group and a row capped. The desktop app reads the same answer by the same rules
// (heatsync-chat src/model/omni.rs); both run shared/omni-rows.vectors.json.
//
// No import/export: concatenated into the multichat bundle (build.js).

const OMNI_ORIGIN = 'https://heatsync.org'
const OMNI_KINDS = ['channels', 'profiles', 'posts', 'emotes', 'logs']
const OMNI_PLATFORMS = ['twitch', 'kick', 'youtube']
const OMNI_ROWS_PER_GROUP = 12
const OMNI_NAME = 40
const OMNI_LINE = 140

// one line of a stranger's words: control characters and runs of space become one space, cut to `max`
function omniLine(s, max) {
  return String(s ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u00a0\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

// "3m" "5h" "2d" since a past time; '' when there is none or it is a week or more ago (the site then prints a date)
function omniAgo(iso, now) {
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return ''
  const s = Math.floor((now - then) / 1000)
  if (s < 60) return '1m'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  if (s < 604800) return `${Math.floor(s / 86400)}d`
  return ''
}

const omniSeg = (s, max = 100) => {
  const v = String(s ?? '')
  return v.length >= 1 && v.length <= max && !/[\u0000-\u001f\u007f/\\?#%]/.test(v) ? encodeURIComponent(v) : ''
}
const omniUrl = (path) => (path ? OMNI_ORIGIN + path : '')

/**
 * One group of the answer as rows. A row: { kind, name, sub, line, plat, live, viewers, ago, uses, url }.
 * url is '' when nothing safe could be built: the row shows and opens nothing.
 */
function omniRowOf(kind, r, now) {
  if (!r || typeof r !== 'object') return null
  // a platform letter marks a channel or a chat line, never a person or a post
  const plat = (kind === 'channels' || kind === 'logs') && OMNI_PLATFORMS.includes(r.platform) ? r.platform : ''
  const base = { kind, name: '', sub: '', line: '', plat, live: false, viewers: 0, ago: '', uses: 0, url: '' }
  if (kind === 'channels') {
    const chan = omniSeg(r.channel)
    const name = omniLine(r.label || r.channel, OMNI_NAME)
    if (!plat || !chan || !name) return null
    return {
      ...base,
      name: `#${name}`,
      live: r.isLive === true,
      viewers: Math.max(0, Math.floor(Number(r.viewerCount) || 0)),
      ago: omniAgo(r.lastActive, now),
      url: omniUrl(`/search/logs/${plat}/${chan}`),
    }
  }
  if (kind === 'profiles') {
    const user = omniSeg(r.username, OMNI_NAME)
    const name = omniLine(r.displayName || r.username, OMNI_NAME)
    if (!user || !name) return null
    return { ...base, name, sub: `@${omniLine(r.username, OMNI_NAME)}`, url: omniUrl(`/profile/${user}`) }
  }
  if (kind === 'posts') {
    const id = String(r.base36_id ?? '')
    const line = omniLine(r.content, OMNI_LINE)
    const name = omniLine(r.display_name || r.username, OMNI_NAME)
    if (!/^[0-9a-z]{1,32}$/i.test(id) || !line || !name) return null
    return { ...base, name, line, url: omniUrl(`/thread/${id.replace(/^0+/, '') || '0'}`) }
  }
  if (kind === 'emotes') {
    const hash = String(r.hash ?? '')
    const name = omniLine(r.name, OMNI_NAME)
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(hash) || !name) return null
    return { ...base, name, uses: Math.max(0, Math.floor(Number(r.uses) || 0)), url: omniUrl(`/search/emotes/${hash}`) }
  }
  // logs: a line of the archive, opened by the permalink the server built (only one under /search/logs/)
  const line = omniLine(r.message, OMNI_LINE)
  const chan = omniLine(r.channel, OMNI_NAME)
  const who = omniLine(r.display_name || r.username, OMNI_NAME)
  const link = String(r.permalink ?? '')
  const okLink = /^\/search\/logs\/[A-Za-z0-9_%.\-/]{1,300}$/.test(link) && !link.includes('//') && !link.includes('..')
  if (!line || !chan || !who) return null
  return { ...base, name: `#${chan} · ${who}`, line, url: okLink ? omniUrl(link) : '' }
}

/**
 * The server's answer → [{ kind, degraded, hint, rows }] in the server's own order. A group stays when it has
 * rows, or timed out (silence would read as "nothing here"), or is the unscoped chat-log group with its hint.
 * null = no groups in the answer: a failure, never an empty list.
 */
function omniParse(data, now = Date.now()) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.groups)) return null
  const out = []
  for (const g of data.groups) {
    if (!g || !OMNI_KINDS.includes(g.type) || out.some((o) => o.kind === g.type)) continue
    const list = Array.isArray(g.results) ? g.results : []
    const rows = []
    for (const r of list) {
      if (rows.length >= OMNI_ROWS_PER_GROUP) break
      const row = omniRowOf(g.type, r, now)
      if (row) rows.push(row)
    }
    const degraded = g.degraded === true
    const hint = g.type === 'logs' && g.scoped !== true ? omniLine(g.hint, OMNI_LINE) : ''
    if (rows.length || degraded || hint) out.push({ kind: g.type, degraded, hint, rows })
  }
  return out
}

// the rows you can step over, in order
const omniFlat = (groups) => groups.flatMap((g) => g.rows)

/**
 * A key over the list. st = { n rows, at selected (-1 none), field (the query box has focus), armedG (ms of a first g), q (the box has words) }.
 * → { at, field, open (row index to open or -1), armedG, took, clear (wipe the words), close } — took false = not ours, the key goes where it was.
 * Arrows move from the box; j/k/g/G only once focus has left it (a letter there is part of the search, so Tab
 * leaves). Enter opens the selected row, or the top hit when none is selected. A held key is a move or nothing.
 */
function omniKey(st, key, now = 0, repeat = false) {
  const none = { at: st.at, field: st.field, open: -1, armedG: 0, took: false, clear: false, close: false }
  const down = key === 'ArrowDown' || (!st.field && key === 'j')
  const up = key === 'ArrowUp' || (!st.field && key === 'k')
  const gg = !st.field && key === 'g' && st.armedG > 0 && now - st.armedG < 1000
  const r = { ...none, took: true }
  // esc, one rule in every app: from the list, back to the box; in the box a first esc clears the words, with none it closes
  if (key === 'Escape') return st.field ? (st.q ? { ...r, clear: true } : { ...r, close: true }) : { ...r, field: true }
  if (gg) return { ...r, at: st.n ? 0 : -1 }
  if (!st.field && key === 'g') return { ...r, armedG: now || 1 }
  if (!st.field && key === 'G') return { ...r, at: st.n - 1 }
  if (down || up) {
    if (!st.n) return r
    const at = st.at < 0 ? (down ? 0 : st.n - 1) : Math.max(0, Math.min(st.n - 1, st.at + (down ? 1 : -1)))
    return { ...r, at }
  }
  if (key === 'Enter') return repeat || !st.n ? r : { ...r, open: st.at >= 0 ? st.at : 0 }
  if (key === 'Tab') return { ...r, field: !st.field }
  if (!st.field && (key === '/' || key === 'i')) return { ...r, field: true }
  return none
}

// ctrl+k, and cmd+k on a mac (the site's rule). Leaves the key to a host page's own
// input: twitch's, kick's and youtube's chat boxes keep their keys; the overlay's own box and the page body open it.
function omniOpensOn(e, targetOk) {
  return e.key === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !e.isComposing && targetOk
}
