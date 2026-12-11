// saved-view.js — the posts you bookmarked, newest first: a keyboard list in the pane panel. Port of
// the site's /profile/saved (client/features/bookmarks), over the same GET /api/bookmarks (cursor
// pages of 50). The bookmark toggle itself lives in feed-engage.js.
//
//   <Space>b (vi normal mode)   open · j/k or arrows move (the end loads the next page)
//   enter  open the post   x  unsave (at once; u  puts it back)   r  retry   esc  close
//
// No import/export: concatenated into the multichat bundle (build.js).

const SAVED_MAX = 500
const SAVED_SNIP = 140

// the route's bookmarks → the rows shown: bounded, junk dropped, text on one line
function savedNormalize(list) {
  const out = []
  for (const b of Array.isArray(list) ? list : []) {
    const id = String(b?.base36_id || '')
    if (!id) continue
    out.push({
      id,
      author: String(b.author_username || b.posted_username || b.username || '').slice(0, 40),
      text: String(b.content || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, SAVED_SNIP),
      at: String(b.bookmarked_at || b.created_at || ''),
    })
    if (out.length >= SAVED_MAX) break
  }
  return out
}

function savedAge(at, now = Date.now()) {
  const ms = now - Date.parse(at || '')
  if (!Number.isFinite(ms) || ms < 60000) return ''
  const m = Math.floor(ms / 60000)
  if (m < 60) return `${m}m`
  if (m < 1440) return `${Math.floor(m / 60)}h`
  return `${Math.floor(m / 1440)}d`
}

// which plain-words line a failed load reads as: the answer's status, none at all = offline
function savedErr(r) {
  if (r?.status === 401) return 'mc_social_login_first'
  if (r?.status === 429) return 'mc_saved_err_busy'
  return r?.status ? 'mc_saved_err_load' : 'mc_saved_err_offline'
}

// the rows a signed-out reader sees: the posts' own public rows, fetched by the ids kept on this device
const SAVED_LOCAL_PAGE = 20
const SAVED_LOCAL_PARALLEL = 5

function openSavedView() {
  // null = the login is still being read: asked too early, the account path says so
  const local = hsAuthToken === false
  if (!hsAuthToken && !local) {
    hsNeedsAccountToast()
    return false
  }
  let held = null // the device's ids, read once
  let at = 0
  let rows = []
  let cursor = null
  let busy = false
  let loaded = false
  let alive = true // this panel is still the one open
  let err = ''
  const trail = [] // rows struck so far, the last one first to come back
  const removed = new Set() // ids gone or going: a page that lands late never brings one back
  const inflight = new Set()
  let lp = null

  const more = async () => {
    if (busy || (loaded && !cursor)) return
    busy = true
    err = ''
    const q = cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
    const r = local ? await moreLocal() : await apiFetch(`/api/bookmarks?limit=50${q}`)
    busy = false
    if (!alive) return
    if (!r?.ok) {
      err = savedErr(r)
      if (rows.length) showToast(t(err), 'error')
      return void lp.render()
    }
    const have = new Set(rows.map((x) => x.id))
    const fresh = savedNormalize(r.data?.bookmarks).filter((x) => !have.has(x.id) && !removed.has(x.id))
    rows = rows.concat(fresh).slice(0, SAVED_MAX)
    cursor = r.data?.nextCursor || null
    loaded = true
    lp.render()
  }
  // a page of the device's saved posts, read through the public post route; a post that is gone leaves the list
  const moreLocal = async () => {
    held ??= await savedLocalRead()
    const ids = held.slice(at, at + SAVED_LOCAL_PAGE)
    at += ids.length
    const bookmarks = []
    let offline = false
    for (let i = 0; i < ids.length; i += SAVED_LOCAL_PARALLEL) {
      const got = await Promise.all(
        ids
          .slice(i, i + SAVED_LOCAL_PARALLEL)
          .map((id) => apiFetch(`/api/messages/${encodeURIComponent(id)}`, { auth: false })),
      )
      got.forEach((g, j) => {
        if (g?.ok && g.data?.base36_id) bookmarks.push(g.data)
        else if (g?.status === 404) savedLocalSet(ids[i + j], false)
        else offline = true
      })
    }
    if (offline && !bookmarks.length) return { ok: false }
    return { ok: true, data: { bookmarks, nextCursor: at < held.length ? String(at) : null } }
  }
  // save / unsave one post: the account's route, or this device's list
  const save = (id, on) =>
    local
      ? savedLocalSet(id, on).then((d) => ({
          ok: d === 'ok',
          error: d === 'full' ? t('mc_saved_local_full') : undefined,
        }))
      : apiFetch(`/api/bookmarks/${encodeURIComponent(id)}`, { method: on ? 'POST' : 'DELETE' })
  // the DELETE goes at once; the row stays struck so u can put it back. A failure puts it back for you.
  const unsave = async (r) => {
    if (!r || r.gone || inflight.has(r.id)) return
    inflight.add(r.id)
    r.gone = true
    r.failed = false
    removed.add(r.id)
    trail.push(r)
    lp.render()
    const res = await save(r.id, false)
    inflight.delete(r.id)
    if (res?.ok) feedBookmarkSet(r.id, false)
    else {
      r.gone = false
      removed.delete(r.id)
      trail.splice(trail.indexOf(r), 1)
      showToast(res?.error || t('mc_feed_action_failed'), 'error')
    }
    if (alive) lp.render()
  }
  // u: the struck row under the cursor, else the last one struck; saved again with the same POST the
  // row menu uses. A failure leaves it struck, saying why
  const undo = async (sel) => {
    const r = sel?.gone ? sel : trail[trail.length - 1]
    if (!r || inflight.has(r.id)) return
    inflight.add(r.id)
    const res = await save(r.id, true)
    inflight.delete(r.id)
    r.failed = !res?.ok
    if (res?.ok) {
      r.gone = false
      removed.delete(r.id)
      trail.splice(trail.indexOf(r), 1)
      feedBookmarkSet(r.id, true)
    }
    if (alive) lp.render()
  }
  lp = hsListPanel({
    title: t(local ? 'mc_saved_title_device' : 'mc_saved_title'),
    hint: t('mc_saved_hint'),
    cls: 'hs-sv',
    rows: () => rows,
    count: () => (loaded ? String(rows.length) : ''),
    note: () => (err ? t(err) : loaded ? t('mc_saved_empty') : ''),
    row: (r) =>
      r.gone
        ? [
            hsListCell('hs-fl-name hs-sv-gone', r.author),
            hsListCell('hs-fl-game', t(r.failed ? 'mc_saved_restore_failed' : 'mc_saved_removed')),
          ]
        : [
            hsListCell('hs-fl-name', r.author),
            hsListCell('hs-fl-game', r.text),
            hsListCell('hs-fl-up', savedAge(r.at)),
          ],
    onEnter: (r) => {
      const url = r.gone ? null : buildPostPermalink(r.id)
      if (url) window.open(url, '_blank', 'noopener,noreferrer')
    },
    onMove: (sel, len) => {
      if (sel >= len - 1) more()
    },
    onKey: (e, r) => {
      if (e.key === 'x') unsave(r)
      else if (e.key === 'u') undo(r)
      else if (e.key === 'r') more()
      else return false
      return true
    },
    onDone: () => {
      alive = false
    },
  })
  if (!lp) return false
  more()
  return true
}
