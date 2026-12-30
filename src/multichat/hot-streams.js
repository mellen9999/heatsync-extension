// hot-streams.js — the hottest live streams, the list the site's live page shows (GET /api/live/top, heat order).
// It is a view of the + tab (channel-mgmt.js links to it from the add form), so it has its navbar address there: a
// stream is one tap from being a tab. Public read: no account, no login, it works signed out.
//
// No imports: the exports are for tests, the bundle strips them. Concatenated into the multichat bundle (build.js MULTICHAT_MODULES);
// apiFetch, t, config, switchTab, addChannelsBulk, makeAddViewShell, makeMcLink, normalizeYtUrl,
// renderAddChannelForm, formatDiscoverCount, formatHeat and hsOwnCwHiddenCat (emotes.js) are bundle globals.

const HOT_ROWS = 40
// the list is read again this often while it is on screen
const HOT_REFRESH_MS = 60000
// the same shapes the add form takes (channel-mgmt.js MC_TWITCH_LOGIN, MC_KICK_SLUG), checked again here
// because these names come off the network
const HOT_TWITCH = /^[a-z0-9_]{1,25}$/
const HOT_KICK = /^[a-z0-9_-]{1,25}$/
const HOT_YT = /^(@?[\w.-]{3,30}|UC[\w-]{20,})$/

/**
 * One /api/live/top answer as the rows the picker draws, and how many adult-flagged streams it left out.
 * Legs come from the grid's own `platformUsernames` (what the site's card click seeds), so a streamer live on
 * several platforms is one row that opens as one tab. A row with no leg the add form would take is dropped.
 * @param {any} streams the `streams` array of the answer
 * @param {{ adultHidden: boolean }} who adult-flagged streams stay out unless the viewer opted in to them
 * @returns {{ rows: Array<{ name: string, legs: { twitch?: string, kick?: string, youtube?: string }, category: string, viewers: number, heat: number }>, hidden: number }}
 */
export function hotRows(streams, { adultHidden }) {
  const rows = []
  const seen = new Set()
  let hidden = 0
  if (!Array.isArray(streams)) return { rows, hidden }
  for (const s of streams) {
    if (rows.length >= HOT_ROWS) break
    if (!s || typeof s !== 'object' || typeof s.username !== 'string') continue
    if (s.matureContent && adultHidden) {
      hidden++
      continue
    }
    const given = s.platformUsernames && typeof s.platformUsernames === 'object' ? s.platformUsernames : {}
    // the row's own platform names it by its username when the merged map does not
    const named = { ...given }
    if (typeof named[s.platform] !== 'string') named[s.platform] = s.username
    const legs = {}
    const twitch = typeof named.twitch === 'string' ? named.twitch.toLowerCase() : ''
    const kick = typeof named.kick === 'string' ? named.kick.toLowerCase() : ''
    // a youtube stream is its handle: the merged map's, else the row's own, else its channel id
    const yt = [given.youtube, s.handle, s.platform === 'youtube' ? s.username : '', s.channelId].find(
      (c) => typeof c === 'string' && HOT_YT.test(c),
    )
    if (HOT_TWITCH.test(twitch)) legs.twitch = twitch
    if (HOT_KICK.test(kick)) legs.kick = kick
    if (yt) legs.youtube = yt
    const key = legs.twitch || legs.kick || legs.youtube
    if (!key || seen.has(key)) continue
    seen.add(key)
    rows.push({
      name: String(s.displayName || s.username).slice(0, 40),
      legs,
      category: typeof s.category === 'string' ? s.category.slice(0, 60) : '',
      viewers: Math.max(0, Number(s.viewerCount) || 0),
      heat: Math.max(0, Number(s.heat) || 0),
    })
  }
  return { rows, hidden }
}

/** the tab this row already is, if any: any leg of the row matches a leg of a tab you have */
function hotTabOf(row) {
  return (
    config.channels.find(
      (c) =>
        (row.legs.twitch && c.twitch === row.legs.twitch) ||
        (row.legs.kick && c.kick === row.legs.kick) ||
        (row.legs.youtube && c.youtube && c.youtube === normalizeYtUrl(row.legs.youtube)),
    ) || null
  )
}

/** one row of the list: the stream, and what a tap does (open the tab you have, or add it) */
function hotRowEl(r, status) {
  const have = hotTabOf(r)
  const row = document.createElement('button')
  row.type = 'button'
  row.className = 'hs-hot-row'
  row.style.cssText =
    'display:flex;align-items:center;gap:8px;padding:3px 4px;cursor:pointer;font-size:13px;font-family:monospace;color:var(--hs-fg);background:transparent;border:0;border-radius:0;text-align:left;width:100%;'
  row.addEventListener('mouseenter', () => {
    row.style.background = 'var(--hs-fg)'
    row.style.color = 'var(--hs-bg)'
  })
  row.addEventListener('mouseleave', () => {
    row.style.background = 'transparent'
    row.style.color = 'var(--hs-fg)'
  })
  const dot = document.createElement('span')
  // the one round thing in here: a status dot reads as a dot
  dot.style.cssText = 'width:7px;height:7px;border-radius:50%;flex:0 0 auto;background:var(--hs-live, var(--hs-green));'
  const name = document.createElement('span')
  const marks = [r.legs.twitch ? 't' : '', r.legs.kick ? 'k' : '', r.legs.youtube ? 'y' : ''].join('')
  name.textContent = `${have ? '✓ ' : ''}${r.name} · ${marks}`
  name.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'
  const cat = document.createElement('span')
  cat.textContent = r.category
  cat.style.cssText = 'flex:0 1 90px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'
  const views = document.createElement('span')
  views.textContent = formatDiscoverCount(r.viewers)
  views.title = t(r.viewers === 1 ? 'mc_social_live_viewer' : 'mc_social_live_viewers', [r.viewers.toLocaleString()])
  views.style.cssText = 'flex:0 0 auto;font-variant-numeric:tabular-nums;'
  row.append(dot, name, cat, views)
  if (r.heat > 0) {
    const heat = document.createElement('span')
    heat.textContent = `${formatHeat(r.heat)}${r.heat >= 10 ? '°' : ''}`
    heat.style.cssText = 'flex:0 0 auto;font-variant-numeric:tabular-nums;'
    row.appendChild(heat)
  }
  row.addEventListener('click', () => {
    if (have) {
      switchTab(have.id)
      return
    }
    const added = addChannelsBulk([
      {
        twitch: r.legs.twitch || '',
        kick: r.legs.kick || '',
        youtube: r.legs.youtube ? normalizeYtUrl(r.legs.youtube) : '',
      },
    ])
    if (added) switchTab(config.channels[config.channels.length - 1].id)
    else {
      status.style.display = ''
      status.textContent = t('mc_nothing_added')
    }
  })
  return row
}

/** "the hottest live" view of the + tab: one row per stream, a tap adds it (or opens the tab you already have) */
export async function renderHotPicker(msgsEl) {
  const wrapper = makeAddViewShell(msgsEl, t('mc_hot_live'), t('mc_hot_desc'))

  const status = document.createElement('div')
  status.style.cssText = 'font-size:13px;color:var(--hs-fg);font-family:monospace;'
  status.textContent = t('mc_hot_loading')
  wrapper.appendChild(status)

  const backRow = document.createElement('div')
  backRow.style.cssText = 'display:flex;gap:12px;margin-top:4px;'
  const manualLink = makeMcLink(t('mc_add_manually'))
  manualLink.addEventListener('click', () => renderAddChannelForm(msgsEl))
  backRow.appendChild(manualLink)
  wrapper.appendChild(backRow)

  const resp = await apiFetch(`/api/live/top?limit=${HOT_ROWS}`, { auth: false })
  // the pane moved on while the list was on the wire
  if (!wrapper.isConnected) return
  const streams = resp?.ok ? (resp.data?.streams ?? resp.streams) : null
  if (!Array.isArray(streams) || resp.data?.error) {
    status.textContent = ''
    const retry = makeMcLink(t('mc_pcard_retry'))
    retry.addEventListener('click', () => renderHotPicker(msgsEl))
    status.appendChild(retry)
    return
  }
  // the content-warning law: adult-flagged streams stay out until the viewer opted in to the sexual category
  const { rows, hidden } = hotRows(streams, { adultHidden: hsOwnCwHiddenCat({ cwCats: ['sexual'] }) !== '' })
  if (!rows.length) {
    status.textContent = t('mc_hot_none')
    return
  }
  status.textContent = hidden ? t('mc_hot_adult', [String(hidden)]) : ''
  status.style.display = hidden ? '' : 'none'

  const list = document.createElement('div')
  list.style.cssText =
    'display:flex;flex-direction:column;gap:2px;width:100%;max-width:320px;max-height:240px;overflow-y:auto;border:1px solid var(--hs-fg);padding:6px;box-sizing:border-box;'
  list.append(...rows.map((r) => hotRowEl(r, status)))
  wrapper.insertBefore(list, backRow)
  // it stays true while it is on screen: read again every minute, the rows replaced where they stand. a row that has
  // the keyboard, or an open pane that moved on, is left alone (the next minute tries again)
  const again = () => cleanup.setTimeout(refresh, HOT_REFRESH_MS)
  const refresh = async () => {
    if (!wrapper.isConnected) return
    const next = await apiFetch(`/api/live/top?limit=${HOT_ROWS}`, { auth: false })
    if (!wrapper.isConnected) return
    const more = next?.ok ? (next.data?.streams ?? next.streams) : null
    if (Array.isArray(more) && !next.data?.error && !list.contains(document.activeElement)) {
      const got = hotRows(more, { adultHidden: hsOwnCwHiddenCat({ cwCats: ['sexual'] }) !== '' })
      if (got.rows.length) {
        const top = list.scrollTop
        list.replaceChildren(...got.rows.map((r) => hotRowEl(r, status)))
        list.scrollTop = top
        status.textContent = got.hidden ? t('mc_hot_adult', [String(got.hidden)]) : ''
        status.style.display = got.hidden ? '' : 'none'
      }
    }
    again()
  }
  again()
}
