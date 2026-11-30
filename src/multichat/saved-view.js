// saved-view.js — the posts you bookmarked, newest first: a keyboard list in the pane panel. Port of
// the site's /profile/saved (client/features/bookmarks), over the same GET /api/bookmarks (cursor
// pages of 50). The bookmark toggle itself lives in feed-engage.js.
//
//   <Space>b (vi normal mode) or Alt+B   open · j/k or arrows move (the end loads the next page)
//   enter  open the post   x  unsave   esc  close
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
      author: String(b.author_username || b.posted_username || '').slice(0, 40),
      text: String(b.content || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, SAVED_SNIP),
      at: String(b.bookmarked_at || ''),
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

function openSavedView() {
  if (!hsAuthToken) {
    showToast(t('mc_social_login_first'), 'error')
    return false
  }
  const page = document.createElement('div')
  page.className = 'hs-fl hs-sv'
  const head = document.createElement('div')
  head.className = 'hs-fl-head'
  const title = document.createElement('span')
  title.className = 'hs-fl-title'
  title.textContent = t('mc_saved_title')
  const count = document.createElement('span')
  count.className = 'hs-fl-count'
  head.append(title, count)
  const list = document.createElement('div')
  list.className = 'hs-fl-list'
  const hint = document.createElement('div')
  hint.className = 'hs-fl-hint'
  hint.textContent = t('mc_saved_hint')
  page.append(head, list, hint)

  let rows = []
  let cursor = null
  let busy = false
  let loaded = false
  let sel = 0
  const cell = (cls, text) => {
    const s = document.createElement('span')
    s.className = cls
    s.textContent = text
    return s
  }
  const render = () => {
    count.textContent = loaded ? String(rows.length) : ''
    sel = Math.min(sel, Math.max(0, rows.length - 1))
    if (!rows.length) {
      list.replaceChildren(cell('hs-fl-note', loaded ? t('mc_saved_empty') : ''))
      return
    }
    list.replaceChildren(
      ...rows.map((r, i) => {
        const row = document.createElement('div')
        row.className = `hs-fl-row${i === sel ? ' hs-fl-sel' : ''}`
        row.append(cell('hs-fl-name', r.author), cell('hs-fl-game', r.text), cell('hs-fl-up', savedAge(r.at)))
        row.addEventListener('click', () => {
          if (i === sel) return openIt(r)
          sel = i
          render()
        })
        return row
      }),
    )
    list.children[sel]?.scrollIntoView?.({ block: 'nearest' })
  }
  const more = async () => {
    if (busy || (loaded && !cursor)) return
    busy = true
    const q = cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
    const r = await apiFetch(`/api/bookmarks?limit=50${q}`)
    busy = false
    if (!activePanePanel) return
    if (!r?.ok)
      return void showToast(r?.status === 401 ? t('mc_social_login_first') : t('mc_feed_action_failed'), 'error')
    const have = new Set(rows.map((x) => x.id))
    rows = rows.concat(savedNormalize(r.data?.bookmarks).filter((x) => !have.has(x.id))).slice(0, SAVED_MAX)
    cursor = r.data?.nextCursor || null
    loaded = true
    render()
  }
  const openIt = (r) => {
    const url = buildPostPermalink(r.id)
    if (url) window.open(url, '_blank', 'noopener,noreferrer')
  }
  const unsave = async (r) => {
    const res = await apiFetch(`/api/bookmarks/${encodeURIComponent(r.id)}`, { method: 'DELETE' })
    if (!res?.ok) return void showToast(res?.error || t('mc_feed_action_failed'), 'error')
    feedBookmarkSet(r.id, false)
    rows = rows.filter((x) => x.id !== r.id)
    render()
  }
  const onKey = (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return
    const move = e.key === 'j' || e.key === 'ArrowDown' ? 1 : e.key === 'k' || e.key === 'ArrowUp' ? -1 : 0
    if (move) {
      sel = Math.max(0, Math.min(rows.length - 1, sel + move))
      render()
      if (sel >= rows.length - 1) more()
    } else if (e.key === 'Enter' && rows[sel]) openIt(rows[sel])
    else if (e.key === 'x' && rows[sel]) unsave(rows[sel])
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  if (!hsPanePanelOpenWith({ label: t('mc_saved_title'), body: page, buttons: [], onKey, onDone: null })) return false
  render()
  more()
  return true
}

function savedKeyHandler(e) {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.key.toLowerCase() !== 'b') return
  const a = /** @type {any} */ (document.activeElement)
  if (a && a.id !== 'hs-mc-input' && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable)) return
  if (!document.getElementById('hs-mc-messages')) return
  e.preventDefault()
  e.stopPropagation()
  openSavedView()
}
