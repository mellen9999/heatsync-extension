// channel add/edit/remove UI — split out of main.js.
// renderAddChannelForm/removeChannel/showEditChannelForm/showEditLivePlatforms +
// applyLivePlatformOverrides. loadConfig/saveConfig, the config/channels state,
// and getLivePlatformNames/save+loadLivePlatformMap (read by the render engine
// and init, not just this UI) stay in main.js.

// the centred column every add/edit form sits in: one string, three forms. `safe`: in a pane shorter than the form the
// top of a plain centred column hangs above the scroll start and no scrolling reaches it (the twitch row of the edit form)
const MC_FORM_PANE_CSS =
  'display:flex;flex-direction:column;align-items:center;justify-content:safe center;height:100%;gap:12px;color:var(--hs-fg);font-size:13px;padding:20px;box-sizing:border-box;'

// Shared dialog button (add/edit/live-platform forms). White border = primary
// action, gray = secondary; hover snaps to white bg + black text, no motion.
function makeMcBtn(text, primary) {
  const btn = document.createElement('button')
  btn.textContent = text
  const base = primary
    ? 'background:transparent;color:var(--hs-fg);border:1px solid var(--hs-fg);'
    : 'background:transparent;color:var(--hs-fg);border:1px solid var(--hs-fg);'
  btn.style.cssText =
    base +
    'padding:6px 22px;border-radius:0;cursor:pointer;font-weight:700;font-size:14px;font-family:inherit;min-width:80px;'
  btn.addEventListener('mouseenter', () => {
    btn.style.background = 'var(--hs-fg)'
    btn.style.color = 'var(--hs-bg)'
  })
  btn.addEventListener('mouseleave', () => {
    btn.style.background = 'transparent'
    btn.style.color = 'var(--hs-fg)'
  })
  return btn
}

/**
 * Why this channel can't be added, as a locale key — or null if it can.
 * Reserved ids come from tab-registry.js: a channel called "live" would shadow the live tab.
 *
 * One copy on purpose. The add form, the follow-import picker and the paste
 * list all have to agree about what a duplicate is; a guard enforced at only
 * one of three entry points is not a guard.
 * @param {{id?: string}|null} [self] the tab being edited, if any
 */
function channelAddError(twitchVal, kickVal, ytVal, self = null) {
  const id = twitchVal || kickVal || ''
  // the edit form checks its own tab against everyone else's — by id: a sync can swap
  // the tab's object under an open panel, and a reference check then finds the tab itself
  const others = self ? config.channels.filter((c) => c.id !== self.id) : config.channels
  if (id && id !== self?.id && mcIsReservedTab(id)) return 'mc_reserved_name'
  if (id && others.some((c) => c.id === id)) return 'mc_channel_exists'
  if (twitchVal && others.some((c) => c.twitch === twitchVal)) return 'mc_twitch_exists'
  if (kickVal && others.some((c) => c.kick === kickVal)) return 'mc_kick_exists'
  // youtube's generated yt-<ts> id is unique every time, so the id check above
  // can never catch a repeat — it needs its own.
  if (ytVal && others.some((c) => c.youtube === ytVal)) return 'mc_channel_exists'
  return null
}

// A name outside the platform's charset can never be a real channel (twitch
// [a-z0-9_], kick adds '-'): a typo or a half-parsed URL would be a silent dead tab.
const MC_TWITCH_LOGIN = /^[a-z0-9_]{1,25}$/
const MC_KICK_SLUG = /^[a-z0-9_-]{1,25}$/
// Site pages that sit where a channel's name does: a pasted twitch.tv/directory or
// kick.com/browse link reads as a channel called "directory". The site's own list
// (client/utils/stream-link.js RESERVED), plus the link prefixes the parsers step over.
const MC_SITE_PATHS = new Set(
  (
    'directory settings p downloads jobs turbo subscriptions inventory wallet drops friends messages search ' +
    'videos video clip clips categories category browse dashboard terms privacy community-guidelines ' +
    'popout embed moderator u'
  ).split(' '),
)
const mcTwitchNameOk = (v) => MC_TWITCH_LOGIN.test(v) && !MC_SITE_PATHS.has(v)
const mcKickNameOk = (v) => MC_KICK_SLUG.test(v) && !MC_SITE_PATHS.has(v)

/**
 * What the add and edit forms save: each field reduced to a clean name (a pasted
 * twitch.tv/kick.com link or an @name works), or the locale key saying why not.
 * @returns {{twitchVal: string, kickVal: string, ytVal: string, err: string|null}}
 */
function mcChannelInputs(twitchRaw, kickRaw, ytRaw, self = null) {
  const twitchVal = parseTwitchLoginValue(twitchRaw)
  const kickVal = parseKickSlugValue(kickRaw)
  const ytVal = (ytRaw || '').trim() ? normalizeYtUrl(ytRaw.trim()) : ''
  let err = null
  if (!twitchVal && !kickVal && !ytVal) err = 'mc_enter_platform'
  else if ((twitchVal && !mcTwitchNameOk(twitchVal)) || (kickVal && !mcKickNameOk(kickVal))) err = 'mc_invalid_name'
  else err = channelAddError(twitchVal, kickVal, ytVal, self)
  return { twitchVal, kickVal, ytVal, err }
}

/**
 * Add many channels under ONE commit.
 *
 * saveConfig() is called once after the whole loop, not once per channel:
 * _saveConfigNow does a cross-tab storage union plus a multichat:sync
 * websocket send every time it runs, so a per-channel save turns a 20-channel
 * import into 20 redundant syncs queued behind each other on the serialized
 * save chain. Skips anything channelAddError rejects — including duplicates
 * created earlier in this same batch, since config.channels grows as we go.
 *
 * @param {Array<{twitch?:string,kick?:string,youtube?:string}>} entries
 * @returns {number} how many were actually added
 */
function addChannelsBulk(entries) {
  let added = 0
  for (const e of entries) {
    const twitchVal = e.twitch || ''
    const kickVal = e.kick || ''
    const ytVal = e.youtube || ''
    if (!twitchVal && !kickVal && !ytVal) continue
    if (channelAddError(twitchVal, kickVal, ytVal)) continue

    const id = twitchVal || kickVal || `yt-${Date.now()}-${added}`
    config.channels.push({ id, twitch: twitchVal, kick: kickVal, youtube: ytVal })

    if (twitchVal) {
      irc?.join(twitchVal)
      joinExtraChannel('twitch', twitchVal)
    }
    if (kickVal) kickChat?.join(kickVal)
    if (ytVal) {
      youtubeLinks.set(id, { url: ytVal, videoId: '', channelName: '' })
      ytSubscribedUrls.set(id, ytVal)
      ytChanLastSeen.set(id, Date.now())
      ytSubscribe(id, ytVal, id)
    }
    added++
  }
  if (added) {
    saveConfig()
    updateTabBar()
  }
  return added
}

/** Small gray text link, used for the cross-links between the three add views. */
function makeMcLink(text) {
  const a = document.createElement('button')
  a.textContent = text
  a.style.cssText =
    'background:none;border:none;padding:0;color:var(--hs-fg);font-size:13px;font-family:inherit;cursor:pointer;text-decoration:underline;'
  a.addEventListener('mouseenter', () => (a.style.color = 'var(--hs-fg)'))
  a.addEventListener('mouseleave', () => (a.style.color = 'var(--hs-fg)'))
  return a
}

/** Shared shell for the add/import/paste views so all three look like one thing. */
function makeAddViewShell(msgsEl, titleText, descText) {
  _clearMessageIndices()
  msgsEl.textContent = ''
  const wrapper = document.createElement('div')
  // the render pass reads this class: a view already up is left alone (main-live.js)
  wrapper.className = 'hs-mc-add-pane'
  wrapper.style.cssText = MC_FORM_PANE_CSS
  const title = document.createElement('div')
  title.textContent = titleText
  title.style.cssText = 'font-size:17px;font-weight:700;color:var(--hs-fg);letter-spacing:.5px;'
  wrapper.appendChild(title)
  const desc = document.createElement('div')
  desc.textContent = descText
  desc.style.cssText = 'font-size:13px;color:var(--hs-fg);margin-bottom:2px;'
  wrapper.appendChild(desc)
  msgsEl.appendChild(wrapper)
  return wrapper
}

// "copy my kick follows": kick has no public follow list, so the desktop and terminal apps learn them from the one
// line this puts on the clipboard (`/kickfollows a b c`, taken on enter there). the names are the picker's own read of
// this browser's kick login; they go nowhere but the clipboard
const KICK_SLUG_RE = /^[a-z0-9_-]{1,25}$/
const KICK_FOLLOWS_LINE_MAX = 2000
function kickFollowsLine(logins) {
  const seen = new Set()
  for (const l of logins) {
    const s = String(l).toLowerCase()
    if (KICK_SLUG_RE.test(s)) seen.add(s)
    if (seen.size >= KICK_FOLLOWS_LINE_MAX) break
  }
  return seen.size ? { line: `/kickfollows ${[...seen].join(' ')}`, count: seen.size } : null
}
// `known`: the list the picker already read. with none, kick is asked once more (a sign-in made since)
async function copyMyKickFollows(known) {
  let logins = known
  if (!logins.length) {
    let r = null
    try {
      r = await browser.runtime.sendMessage({ type: 'get_kick_followed_channels' })
    } catch {}
    if (r?.signedOut) return showToast(t('mc_kick_follows_signin'), 'error')
    logins = Array.isArray(r?.channels) ? r.channels.map((c) => c.login) : []
  }
  const got = kickFollowsLine(logins)
  if (!got) return showToast(t('mc_kick_follows_none'), 'info')
  if (!(await window.HS.copyText(got.line))) return showToast(t('common_clipboard_blocked'), 'error')
  showToast(t('mc_kick_follows_copied', [String(got.count)]), 'info')
}

/**
 * "import twitch follows" — pick from the channels you already follow on twitch,
 * instead of typing them in one at a time.
 *
 * Twitch and kick. Twitch follows come from the server's linked grant, or with no
 * heatsync account from the browser's own twitch session (needs twitch.tv signed in
 * here); kick has no public follow-list api, so the service worker reads them with
 * the browser's own kick session (needs kick.com signed in here). There is no youtube oauth,
 * so youtube stays out. An imported channel is one platform; the per-channel
 * autofill is how it picks up a counterpart afterwards.
 */
async function renderFollowImportPicker(msgsEl) {
  const wrapper = makeAddViewShell(msgsEl, t('mc_fill_cockpit'), t('mc_fill_cockpit_desc'))

  const status = document.createElement('div')
  status.style.cssText = 'font-size:13px;color:var(--hs-fg);font-family:monospace;'
  status.textContent = t('mc_fill_cockpit_loading')
  wrapper.appendChild(status)

  const backRow = document.createElement('div')
  backRow.style.cssText = 'display:flex;gap:12px;margin-top:4px;'
  const manualLink = makeMcLink(t('mc_add_manually'))
  manualLink.addEventListener('click', () => renderAddChannelForm(msgsEl))
  backRow.appendChild(manualLink)
  // the one place the kick follows are offered as a line to carry to the other apps
  let kickFollows = []
  const copyLink = makeMcLink(t('mc_kick_follows_copy'))
  copyLink.addEventListener('click', () => copyMyKickFollows(kickFollows.map((f) => f.login)))
  backRow.appendChild(copyLink)
  wrapper.appendChild(backRow)

  let resp
  try {
    resp = await browser.runtime.sendMessage({ type: 'get_twitch_followed_channels' })
  } catch {
    resp = { error: 'twitch_unavailable' }
  }
  // Kick follows ride along; none (signed out of kick, or kick down) is just an empty list.
  try {
    const kr = await browser.runtime.sendMessage({ type: 'get_kick_followed_channels' })
    if (Array.isArray(kr?.channels)) kickFollows = kr.channels
  } catch {}

  // Three failures, three sentences. "you follow nobody", "you're signed out"
  // and "your twitch link is dead" are different problems with different fixes,
  // and showing one message for all three is how someone ends up re-authorising
  // an account that was working fine.
  if ((!resp || resp.error) && !kickFollows.length) {
    const err = resp?.error || 'twitch_unavailable'
    status.style.color = 'var(--hs-fg)'
    if (err === 'login_required') {
      status.textContent = t('mc_fill_cockpit_login')
      const link = document.createElement('a')
      link.href = HS_LOGIN_URL
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      link.textContent = t('mc_sign_in')
      link.style.cssText = 'color:var(--hs-fg);font-size:13px;'
      wrapper.insertBefore(link, backRow)
    } else if (err === 'twitch_login') {
      // no heatsync account: the follows come from twitch itself, so the login that matters is twitch's
      status.textContent = t('mc_fill_cockpit_twitch_login')
      const link = document.createElement('a')
      link.href = 'https://www.twitch.tv/login'
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      link.textContent = t('mc_sign_in')
      link.style.cssText = 'color:var(--hs-fg);font-size:13px;'
      wrapper.insertBefore(link, backRow)
    } else if (err === 'relink_required') {
      // A grant that never included follows is not an expired one — telling
      // someone their working link "expired" sends them hunting for a break
      // that isn't there. The server says which; 'scope' gets its own sentence.
      status.textContent = t(resp?.reason === 'scope' ? 'mc_fill_cockpit_relink_scope' : 'mc_fill_cockpit_relink')
      const link = document.createElement('a')
      link.href = 'https://heatsync.org/settings'
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      link.textContent = t('mc_reconnect_twitch')
      link.style.cssText = 'color:var(--hs-fg);font-size:13px;'
      wrapper.insertBefore(link, backRow)
    } else {
      status.textContent = t('mc_fill_cockpit_unavailable')
    }
    return
  }

  // one row per (platform, login): the same name on twitch and kick is two channels
  const follows = [
    ...(Array.isArray(resp?.channels) ? resp.channels : []).map((f) => ({ ...f, plat: 'twitch' })),
    ...kickFollows.map((f) => ({ ...f, plat: 'kick' })),
  ]
  if (!follows.length) {
    status.textContent = t('mc_no_twitch_follows')
    return
  }

  // Live-sorting costs nothing extra: /api/platform/live-status is already
  // public and already proxied for the tab dots, so this reuses that exact
  // path rather than asking the server for a second opinion.
  let liveSet = new Set()
  try {
    // 20 names a platform a call, through the one door the live dots use (main-live.js)
    const live = await fetchLiveStatusBatched(
      follows.filter((f) => f.plat === 'twitch').map((f) => f.login),
      follows.filter((f) => f.plat === 'kick').map((f) => f.login),
    )
    if (Array.isArray(live?.live)) for (const c of live.live) liveSet.add(`twitch:${c.toLowerCase()}`)
    if (Array.isArray(live?.kickLive)) for (const c of live.kickLive) liveSet.add(`kick:${c.toLowerCase()}`)
  } catch {
    // A failed live check downgrades the sort, it does not fail the import.
  }

  const already = new Set(
    config.channels.flatMap((c) => [
      c.twitch ? `twitch:${String(c.twitch).toLowerCase()}` : '',
      c.kick ? `kick:${String(c.kick).toLowerCase()}` : '',
    ]),
  )
  const keyOf = (f) => `${f.plat}:${String(f.login).toLowerCase()}`
  const rows = follows
    .filter((f) => !already.has(keyOf(f)))
    .sort((a, b) => {
      const la = liveSet.has(keyOf(a)) ? 0 : 1
      const lb = liveSet.has(keyOf(b)) ? 0 : 1
      if (la !== lb) return la - lb
      return a.login.localeCompare(b.login) || a.plat.localeCompare(b.plat)
    })

  if (!rows.length) {
    status.textContent = t('mc_all_follows_added')
    return
  }

  status.textContent = resp.truncated
    ? t('mc_channels_truncated', [String(follows.length)])
    : t('mc_follows_found', [String(rows.length), String(liveSet.size)])

  const list = document.createElement('div')
  list.style.cssText =
    'display:flex;flex-direction:column;gap:2px;width:100%;max-width:320px;max-height:240px;overflow-y:auto;border:1px solid var(--hs-fg);padding:6px;box-sizing:border-box;'

  const boxes = []
  for (const f of rows) {
    const isLive = liveSet.has(keyOf(f))
    const row = document.createElement('label')
    row.style.cssText =
      'display:flex;align-items:center;gap:8px;padding:3px 4px;cursor:pointer;font-size:13px;color:var(--hs-fg);'
    row.addEventListener('mouseenter', () => {
      row.style.background = 'var(--hs-fg)'
      row.style.color = 'var(--hs-bg)'
    })
    row.addEventListener('mouseleave', () => {
      row.style.background = 'transparent'
      row.style.color = 'var(--hs-fg)'
    })
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.checked = isLive
    box.dataset.login = f.login
    box.dataset.plat = f.plat
    box.style.cssText = 'margin:0;accent-color:var(--hs-fg);'
    box.setAttribute('aria-label', f.login)
    const dot = document.createElement('span')
    // The one round thing in here, deliberately — a status dot reads as a dot.
    // Offline rows keep the slot (so names line up) but paint nothing: the old
    // black fill was invisible on the black list and showed up only on hover.
    dot.style.cssText = `width:7px;height:7px;border-radius:50%;flex:0 0 auto;background:${isLive ? 'var(--hs-live, var(--hs-green))' : 'transparent'};`
    const name = document.createElement('span')
    const shown = f.displayName && f.displayName.toLowerCase() !== f.login ? `${f.login} (${f.displayName})` : f.login
    name.textContent = f.plat === 'kick' ? `${shown} · kick` : shown
    name.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:monospace;'
    row.appendChild(box)
    row.appendChild(dot)
    row.appendChild(name)
    list.appendChild(row)
    boxes.push(box)
  }
  wrapper.insertBefore(list, backRow)

  const btnRow = document.createElement('div')
  btnRow.style.cssText = 'display:flex;gap:8px;margin-top:4px;'
  const addBtn = makeMcBtn(t('mc_add_selected'), true)
  const allLiveBtn = makeMcBtn(t('mc_select_all_live'), false)
  const cancelBtn = makeMcBtn(t('mc_mr_cancel'), false)
  btnRow.appendChild(addBtn)
  btnRow.appendChild(allLiveBtn)
  btnRow.appendChild(cancelBtn)
  wrapper.insertBefore(btnRow, backRow)

  allLiveBtn.addEventListener('click', () => {
    for (const b of boxes) b.checked = liveSet.has(`${b.dataset.plat}:${String(b.dataset.login).toLowerCase()}`)
  })
  cancelBtn.addEventListener('click', () => switchTab(liveTarget()))
  addBtn.addEventListener('click', () => {
    const picked = boxes.filter((b) => b.checked).map((b) => ({ [b.dataset.plat]: b.dataset.login }))
    if (!picked.length) {
      status.textContent = t('mc_select_at_least_one')
      return
    }
    const added = addChannelsBulk(picked)
    if (added) switchTab(config.channels[config.channels.length - 1].id)
    else status.textContent = t('mc_nothing_added')
  })
}

/**
 * Paste-a-list bulk add — the logged-out path to a populated cockpit.
 *
 * Three boxes rather than one with a `kick:name` prefix syntax: the add form
 * already trained one twitch/kick/youtube shape, and inventing a second one
 * here would be a thing to learn for no gain. Bad lines are reported and
 * skipped, never an all-or-nothing failure — one typo in twenty must not throw
 * the other nineteen away.
 */
function renderPasteListForm(msgsEl) {
  const wrapper = makeAddViewShell(msgsEl, t('mc_paste_list'), t('mc_paste_list_desc'))

  const makeBox = (label, ph) => {
    const row = document.createElement('div')
    row.style.cssText = 'display:flex;flex-direction:column;gap:3px;width:100%;max-width:300px;'
    const lbl = document.createElement('span')
    lbl.textContent = label
    lbl.style.cssText = 'font-size:13px;font-weight:700;color:var(--hs-fg);text-transform:lowercase;'
    const ta = document.createElement('textarea')
    ta.rows = 3
    ta.placeholder = ph
    ta.setAttribute('aria-label', label)
    ta.style.cssText =
      'background:var(--hs-bg);color:var(--hs-fg);border:1px solid var(--hs-fg);padding:6px 10px;border-radius:0;font-size:13px;outline:none;font-family:monospace;resize:vertical;'
    ta.addEventListener('keydown', (e) => e.stopPropagation())
    row.appendChild(lbl)
    row.appendChild(ta)
    wrapper.appendChild(row)
    return ta
  }
  const twitchTa = makeBox('twitch', t('mc_paste_list_ph'))
  const kickTa = makeBox('kick', t('mc_paste_list_ph'))
  const ytTa = makeBox('youtube', t('mc_username_url_placeholder'))

  const errEl = document.createElement('div')
  errEl.style.cssText = 'font-size:13px;color:var(--hs-danger);display:none;text-align:center;max-width:300px;'
  errEl.setAttribute('role', 'alert')
  wrapper.appendChild(errEl)

  const btnRow = document.createElement('div')
  btnRow.style.cssText = 'display:flex;gap:8px;margin-top:4px;'
  const addBtn = makeMcBtn(t('mc_bt_add'), true)
  const cancelBtn = makeMcBtn(t('mc_mr_cancel'), false)
  btnRow.appendChild(addBtn)
  btnRow.appendChild(cancelBtn)
  wrapper.appendChild(btnRow)

  const manualLink = makeMcLink(t('mc_add_manually'))
  manualLink.addEventListener('click', () => renderAddChannelForm(msgsEl))
  wrapper.appendChild(manualLink)

  cancelBtn.addEventListener('click', () => switchTab(liveTarget()))

  // Newlines and commas only — NOT spaces. Splitting on every whitespace run
  // turns a pasted sentence into channels: "not a name!" would become three
  // entries, two of which ("not", "a") pass the charset check and become real
  // dead tabs. One line is one channel, and a line with a space in it is a
  // mistake we can report instead of silently half-accepting.
  const splitLines = (v) =>
    (v || '')
      .split(/[\n,]+/)
      .map((x) => x.trim())
      .filter(Boolean)

  addBtn.addEventListener('click', () => {
    errEl.style.display = 'none'
    const bad = []
    const entries = []
    for (const raw of splitLines(twitchTa.value)) {
      const v = parseTwitchLoginValue(raw)
      if (!mcTwitchNameOk(v)) bad.push(raw)
      else entries.push({ twitch: v })
    }
    for (const raw of splitLines(kickTa.value)) {
      const v = parseKickSlugValue(raw)
      if (!mcKickNameOk(v)) bad.push(raw)
      else entries.push({ kick: v })
    }
    for (const raw of splitLines(ytTa.value)) {
      const v = normalizeYtUrl(raw)
      if (!v) bad.push(raw)
      else entries.push({ youtube: v })
    }

    if (!entries.length && !bad.length) {
      errEl.textContent = t('mc_enter_platform')
      errEl.style.display = 'block'
      return
    }

    const added = addChannelsBulk(entries)
    const skipped = entries.length - added
    if (bad.length || skipped) {
      errEl.textContent = t('mc_paste_list_result', [String(added), String(skipped + bad.length)])
      errEl.style.display = 'block'
    }
    if (added) {
      updateTabBar()
      switchTab(config.channels[config.channels.length - 1].id)
    }
  })
}

// Module-scope copies of the two parsers the add form defines inline, so the
// paste list and the picker can reuse them without reaching into a closure.
// A link gives the name in it. The links people have are not all the channel page: a
// popped-out chat (twitch.tv/popout/name/chat, kick.com/popout/name/chat), an embed, the
// mod view, the dashboard (dashboard.twitch.tv/u/name/...), the bare player
// (player.twitch.tv/?channel=name). The word before the name is stepped over; kick's
// popout link used to save a channel called "popout".
function parseTwitchLoginValue(raw) {
  let v = (raw || '').trim().replace(/^@/, '')
  const m =
    v.match(/player\.twitch\.tv\/?\?(?:[^#\s]*&)?channel=([^&#\s]+)/i) ||
    v.match(/twitch\.tv\/(?:(?:popout|embed|moderator|u)\/)?([^/?#\s]+)/i)
  if (m) v = m[1]
  return v.toLowerCase()
}
function parseKickSlugValue(raw) {
  let v = (raw || '').trim().replace(/^@/, '')
  const m = v.match(/kick\.com\/(?:(?:popout|embed)\/)?([^/?#\s]+)/i)
  if (m) v = m[1]
  return v.toLowerCase()
}

/** The caret goes to a form's first field one frame after the form is drawn, unless the reader
 *  is already in the form. A frame can be long (a busy page, a tab in the background): by then
 *  they may be typing in another field, and what they type next must not land in this one. */
function cmgFocusFirst(wrapper, input) {
  cleanup.raf(() => {
    if (!wrapper.contains(document.activeElement)) input.focus()
  })
}

// One "<platform> [username]" row of the add / edit channel forms.
function cmgPlatformRow(label, placeholder, value) {
  const row = document.createElement('div')
  row.style.cssText = 'display:flex;align-items:center;gap:8px;width:100%;max-width:300px;'
  const lbl = document.createElement('span')
  lbl.textContent = label
  lbl.style.cssText = 'font-size:13px;font-weight:700;flex:0 0 84px;color:var(--hs-fg);text-transform:lowercase;'
  const input = document.createElement('input')
  input.type = 'text'
  input.className = 'hs-mc-ch-input'
  input.placeholder = placeholder
  input.value = value || ''
  // The visible label is a separate <span>, so the input itself is unlabeled
  // to assistive tech — name it explicitly (label is 'twitch'/'kick'/'youtube').
  input.setAttribute('aria-label', label)
  input.style.cssText =
    'flex:1;min-width:0;background:var(--hs-bg);color:var(--hs-fg);border:1px solid var(--hs-fg);padding:6px 10px;border-radius:0;font-size:14px;outline:none;font-family:inherit;'
  // Stop YouTube/Kick keyboard shortcuts from stealing keystrokes
  input.addEventListener('keydown', (e) => e.stopPropagation())
  row.appendChild(lbl)
  row.appendChild(input)
  return { row, input }
}

function renderAddChannelForm(msgsEl) {
  const wrapper = makeAddViewShell(msgsEl, t('mc_add_channel'), t('mc_enter_platform'))

  const twitch = cmgPlatformRow('twitch', t('mc_username_placeholder'))
  const kick = cmgPlatformRow('kick', t('mc_username_placeholder'))
  const yt = cmgPlatformRow('youtube', t('mc_username_url_placeholder'))

  wrapper.appendChild(twitch.row)
  wrapper.appendChild(kick.row)
  wrapper.appendChild(yt.row)

  // Error message (between inputs and buttons)
  const errEl = document.createElement('div')
  errEl.style.cssText = 'font-size:13px;color:var(--hs-danger);display:none;'
  errEl.setAttribute('role', 'alert')
  wrapper.appendChild(errEl)

  const btnRow = document.createElement('div')
  btnRow.style.cssText = 'display:flex;gap:8px;margin-top:4px;'

  const addBtn = makeMcBtn(t('mc_bt_add'), true)
  const cancelBtn = makeMcBtn(t('mc_mr_cancel'), false)

  btnRow.appendChild(addBtn)
  btnRow.appendChild(cancelBtn)
  wrapper.appendChild(btnRow)

  // Two ways out of typing channels in one at a time. Both are links rather
  // than buttons because adding one specific channel is still the common case
  // and should keep the primary action.
  const bulkRow = document.createElement('div')
  bulkRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:12px;margin-top:2px;'
  // the hottest streams live now (hot-streams.js): the site's live list, one tap from a tab
  const hotLink = makeMcLink(t('mc_hot_live'))
  hotLink.addEventListener('click', () => renderHotPicker(msgsEl))
  const importLink = makeMcLink(t('mc_import_from_twitch'))
  importLink.addEventListener('click', () => renderFollowImportPicker(msgsEl))
  const pasteLink = makeMcLink(t('mc_paste_list'))
  pasteLink.addEventListener('click', () => renderPasteListForm(msgsEl))
  bulkRow.appendChild(hotLink)
  bulkRow.appendChild(importLink)
  bulkRow.appendChild(pasteLink)
  wrapper.appendChild(bulkRow)

  cancelBtn.addEventListener('click', () => switchTab(liveTarget()))

  const showErr = (msg) => {
    errEl.textContent = msg
    errEl.style.display = 'block'
  }

  // One rule set for the add and edit forms (mcChannelInputs): a pasted link
  // reduces to its name, a name no platform allows is refused (Bug #9), and
  // reserved ids / duplicates come from channelAddError.
  const doAdd = () => {
    errEl.style.display = 'none'
    const { twitchVal, kickVal, ytVal, err } = mcChannelInputs(twitch.input.value, kick.input.value, yt.input.value)
    if (err) {
      showErr(t(err))
      return
    }
    const id = twitchVal || kickVal || `yt-${Date.now()}`
    const channel = { id, twitch: twitchVal, kick: kickVal, youtube: ytVal }
    config.channels.push(channel)
    saveConfig()

    if (twitchVal) {
      irc?.join(twitchVal)
      joinExtraChannel('twitch', twitchVal)
    }
    if (kickVal) {
      kickChat?.join(kickVal)
    }
    if (ytVal) {
      youtubeLinks.set(id, { url: ytVal, videoId: '', channelName: '' })
      ytSubscribedUrls.set(id, ytVal)
      ytChanLastSeen.set(id, Date.now())
      // 7TV/BTTV YouTube channel emotes ride along — the emote channelId is a
      // hint (the typed url/handle); background.js resolves the real UC... id.
      ytSubscribe(id, ytVal, id)
    }

    updateTabBar()
    switchTab(id)
  }

  addBtn.addEventListener('click', doAdd)
  // Tab cycles inputs, Enter submits, Escape cancels
  const inputs = [twitch.input, kick.input, yt.input]
  inputs.forEach((inp, i) => {
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault()
        inputs[(i + (e.shiftKey ? inputs.length - 1 : 1)) % inputs.length].focus()
      }
      if (e.key === 'Enter') doAdd()
      if (e.key === 'Escape') switchTab(liveTarget())
    })
    // Track user edits per-field so autofill never overwrites typed input
    inp.addEventListener('input', () => {
      inp.dataset.userEdited = '1'
    })
  })

  // Heatsync linkage status indicator (between rows and error)
  const linkStatus = document.createElement('div')
  linkStatus.style.cssText = 'font-size:13px;color:var(--hs-fg);min-height:14px;font-family:monospace;'
  wrapper.insertBefore(linkStatus, errEl)

  // Debounced autofill — when user types in any field, look up that name on
  // heatsync and prefill the OTHER fields if they haven't been edited.
  let _autofillGen = 0
  let _autofillTimer = null
  const _autofillCancelable = (handler) => {
    if (_autofillTimer) cleanup.clearTimeout(_autofillTimer)
    _autofillTimer = cleanup.setTimeout(handler, 500)
  }

  async function autofillFromName(name, sourcePlatform) {
    if (!name) {
      linkStatus.textContent = ''
      return
    }
    const gen = ++_autofillGen
    linkStatus.textContent = t('mc_cmg_checking')
    linkStatus.style.color = 'var(--hs-fg)'
    const res =
      typeof resolveIdentity === 'function' ? await resolveIdentity(name, { platform: sourcePlatform }) : { ok: false }
    if (gen !== _autofillGen) return
    if (!res?.ok) {
      linkStatus.textContent = res?.notFound ? t('mc_cmg_no_profile') : t('mc_cmg_unreachable')
      linkStatus.style.color = 'var(--hs-fg)'
      return
    }
    const id = res.identity
    const platforms = []
    // Fill ONLY empty + non-user-edited fields
    const fillIfBlank = (input, value, label) => {
      if (!value) return
      if (input.dataset.userEdited === '1' && input.value.trim()) return
      if (input.value.trim()) return
      input.value = value
      platforms.push(label)
    }
    fillIfBlank(twitch.input, id.twitch, 't')
    fillIfBlank(kick.input, id.kick, 'k')
    fillIfBlank(yt.input, id.youtube, 'yt')
    const linkedLabels = []
    if (id.twitch) linkedLabels.push('t')
    if (id.kick) linkedLabels.push('k')
    if (id.youtube) linkedLabels.push('yt')
    const liveLabels = res.liveOn?.length
      ? ` · ${t('mc_cmg_live_on', [res.liveOn.map((p) => (p === 'twitch' ? 't' : p === 'kick' ? 'k' : p)).join(',')])}`
      : ''
    linkStatus.style.color = 'var(--hs-plat-kick)'
    linkStatus.textContent = `✓ ${t('mc_cmg_matched', [id.heatsync || name, linkedLabels.join(',') || t('mc_set_fmt_none')])}${liveLabels}${platforms.length ? ` · ${t('mc_cmg_autofilled', [platforms.join(',')])}` : ''}`
  }

  twitch.input.addEventListener('input', () => {
    const v = twitch.input.value.trim().replace(/^@/, '')
    if (v.length >= 2) _autofillCancelable(() => autofillFromName(v, 'twitch'))
  })
  kick.input.addEventListener('input', () => {
    const v = kick.input.value.trim().replace(/^@/, '')
    if (v.length >= 2) _autofillCancelable(() => autofillFromName(v, 'kick'))
  })

  // Auto-focus twitch input
  cmgFocusFirst(wrapper, twitch.input)
}

/**
 * Move a channel one slot up or down in the strip. THE one reorder: tab mode's
 * J/K and the tab's right-click "move" items both call it. There was no reorder
 * path at all before tab mode, drag or otherwise, so the order you added
 * channels in was the order you were stuck with.
 *
 * Refuses at the ends rather than wrapping: the strip also holds the fixed
 * surfaces (feed/mentions/live), so wrapping would look like a channel jumping
 * across them.
 *
 * @param {string} tabId
 * @param {number} delta -1 up, 1 down
 * @returns {boolean} whether it actually moved
 */
function moveChannelOrder(tabId, delta) {
  const list = config?.channels
  if (!Array.isArray(list)) return false
  const from = list.findIndex((c) => c.id === tabId)
  const to = from + delta
  if (from < 0 || to < 0 || to >= list.length) return false
  const [moved] = list.splice(from, 1)
  list.splice(to, 0, moved)
  saveConfig()
  updateTabBar()
  return true
}

/**
 * The "move" items for a channel tab's right-click menu: one per direction that
 * is open (a channel at an end of the list has nowhere to go that way), named
 * for where the strip really runs. Earlier in the list is left in a horizontal
 * strip, right in a right-to-left one and up in a column (tabs docked left or
 * right). Each item's `delta` is what moveChannelOrder takes.
 * @param {string} tabId
 * @param {{vertical?: boolean, rtl?: boolean}} [layout]
 * @returns {{label: string, delta: number}[]}
 */
function channelMoveOptions(tabId, { vertical = false, rtl = false } = {}) {
  const list = config?.channels
  const at = Array.isArray(list) ? list.findIndex((c) => c.id === tabId) : -1
  if (at < 0) return []
  const earlier = vertical ? 'mc_ctx_move_up' : rtl ? 'mc_ctx_move_right' : 'mc_ctx_move_left'
  const later = vertical ? 'mc_ctx_move_down' : rtl ? 'mc_ctx_move_left' : 'mc_ctx_move_right'
  const out = []
  if (at > 0) out.push({ label: t(earlier), delta: -1 })
  if (at < list.length - 1) out.push({ label: t(later), delta: 1 })
  return out
}

/**
 * Leave a twitch or kick room no tab names any more. Kept while another tab in `channels`
 * still names it, or the stream on this page reads it: removing (or re-pointing) the saved
 * tab of the stream being watched parted the live tab's own chat, which then sat empty
 * until a rejoin (kick: never by itself; twitch: up to the 15s tick).
 * @param {'twitch'|'kick'} platform
 * @param {string} name
 * @param {object[]} channels the tabs that stay
 */
function mcLeaveUnshown(platform, name, channels) {
  if (!name) return
  // the live tab reads its page's channel plus the linked legs (same name, or the identity)
  const live = getLivePlatformNames()
  const page = hostPlatform === platform ? getLiveChannel() : ''
  if (platform === 'twitch') {
    if (mcTwitchStillShown(name, channels, [live.twitch, page])) return
    irc?.part(name)
    leaveExtraChannel('twitch', name)
  } else if (!mcKickStillShown(name, channels, [live.kick, page])) kickChat?.part(name)
}

function removeChannel(tabId) {
  const ch = getChannelById(tabId)
  config.channels = config.channels.filter((c) => c.id !== tabId)
  saveConfig()
  _dropTabCache(tabId)
  // Drop the tab's unread/heat state too — otherwise re-adding the same
  // channel later inherits a stale count from before it was removed.
  dropTabActivity(tabId)

  const twitchName = ch?.twitch
  const kickName = ch?.kick
  mcLeaveUnshown('twitch', twitchName, config.channels)
  mcLeaveUnshown('kick', kickName, config.channels)

  // Clean up per-channel sub tenure data to prevent stale map growth
  if (twitchName) subTenureMap.delete(twitchName.toLowerCase())
  if (kickName) subTenureMap.delete(kickName.toLowerCase())

  // Unsubscribe per-channel YouTube (pass URL as fallback if videoId not yet received)
  if (ch?.youtube) {
    const link = youtubeLinks.get(tabId)
    chrome.runtime
      .sendMessage({
        type: 'youtube_ws_unsubscribe',
        videoId: link?.videoId || '',
        url: ch.youtube,
        channelId: tabId,
      })
      .catch(() => {})
    clearYtPace(tabId)
    youtubeLinks.delete(tabId)
    channelYtMessages.delete(tabId)
    // Clear YT watchdog state too — otherwise the 180s rejoin loop resurrects
    // a removed channel forever and periodically force-reconnects the shared
    // WS that every channel rides on.
    ytChanLastSeen.delete(tabId)
    ytChanRejoinAttempts.delete(tabId)
    ytSubscribedUrls.delete(tabId)
  }

  updateTabBar()
  if (currentTab === tabId) switchTab(liveTarget())
}

// Apply live platform overrides — join the correct channels on each platform
function applyLivePlatformOverrides() {
  const names = getLivePlatformNames()
  if (names.twitch) irc?.join(names.twitch)
  if (names.kick) kickChat?.join(names.kick)
  if (names.youtube) {
    ytSubscribedUrls.set('__live_yt_auto__', names.youtube)
    ytChanLastSeen.set('__live_yt_auto__', Date.now())
    ytSubscribe('__live_yt_auto__', names.youtube)
  }
  autoResolveLiveIdentity() // verified twitch↔kick handle + zero-config [Y] (social.js)
  renderMessages(currentTab)
}

// Shortcut to the live tab's platforms cell (also reachable from the live
// picker dropdown and the live tab's right-click).
function showEditLivePlatforms() {
  if (!getCurrentChannel()) return
  switchTab('live', 'platforms')
}

// The platforms cell's pane: which twitch/kick/youtube this live channel means.
function renderLivePlatformsPane(pane) {
  const urlCh = getCurrentChannel()?.toLowerCase()
  if (!urlCh) return
  const names = getLivePlatformNames()
  const home = () => switchTab('live', 'chat')

  const wrapper = document.createElement('div')
  wrapper.style.cssText = MC_FORM_PANE_CSS

  const title = document.createElement('div')
  title.textContent = t('mc_cmg_edit_live', [urlCh])
  title.style.cssText = 'font-size:17px;font-weight:700;color:var(--hs-fg);letter-spacing:.5px;'
  wrapper.appendChild(title)

  const twitch = cmgPlatformRow('twitch', t('mc_username_placeholder'), names.twitch)
  const kick = cmgPlatformRow('kick', t('mc_username_placeholder'), names.kick)
  const yt = cmgPlatformRow('youtube', t('mc_username_url_placeholder'), names.youtube)
  wrapper.appendChild(twitch.row)
  wrapper.appendChild(kick.row)
  wrapper.appendChild(yt.row)

  const errEl = document.createElement('div')
  errEl.style.cssText = 'font-size:13px;color:var(--hs-danger);display:none;'
  errEl.setAttribute('role', 'alert')
  wrapper.appendChild(errEl)

  const btnRow = document.createElement('div')
  btnRow.style.cssText = 'display:flex;gap:8px;margin-top:4px;'

  const saveBtn = makeMcBtn(t('mc_mr_save'), true)
  const cancelBtn = makeMcBtn(t('mc_mr_cancel'), false)
  const resetBtn = makeMcBtn(t('mc_ch_reset'), false)
  btnRow.appendChild(saveBtn)
  btnRow.appendChild(cancelBtn)
  btnRow.appendChild(resetBtn)
  wrapper.appendChild(btnRow)
  pane.appendChild(wrapper)

  cancelBtn.addEventListener('click', home)

  resetBtn.addEventListener('click', () => {
    delete livePlatformMap[urlCh]
    saveLivePlatformMap(urlCh)
    home()
    applyLivePlatformOverrides()
  })

  const doSave = () => {
    // a blank field means no chat from that platform; anything else must be a name
    // (a pasted link reduces to its name, as in the add and edit forms)
    const tw = parseTwitchLoginValue(twitch.input.value)
    const ki = parseKickSlugValue(kick.input.value)
    const ytVal = yt.input.value.trim() ? normalizeYtUrl(yt.input.value.trim()) : ''
    if ((tw && !mcTwitchNameOk(tw)) || (ki && !mcKickNameOk(ki))) {
      errEl.textContent = t('mc_invalid_name')
      errEl.style.display = 'block'
      return
    }
    const was = getLivePlatformNames()
    livePlatformMap[urlCh] = { twitch: tw, kick: ki, youtube: ytVal }
    saveLivePlatformMap(urlCh)
    // the room the live tab read before goes, unless something else still shows it
    if (was.twitch !== tw) mcLeaveUnshown('twitch', was.twitch, config.channels)
    if (was.kick !== ki) mcLeaveUnshown('kick', was.kick, config.channels)
    home()
    applyLivePlatformOverrides()
  }

  saveBtn.addEventListener('click', doSave)
  // Enter in any input saves; Esc is the shared cell Esc (main.js)
  ;[twitch.input, kick.input, yt.input].forEach((inp) => {
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        doSave()
      }
    })
  })
  twitch.input.focus()
}

// One T/K/Y toggle per linked platform: where a message typed in this
// channel's tab gets sent. Only shown with 2+ linked platforms (nothing to
// choose otherwise). Persists on click, like every other chat toggle.
function makeSendTargetsRow(ch) {
  const linked = { twitch: !!ch.twitch, kick: !!ch.kick, youtube: !!ch.youtube }
  if (Object.values(linked).filter(Boolean).length < 2) return null
  const row = document.createElement('div')
  row.style.cssText = 'display:flex;align-items:center;gap:8px;width:100%;max-width:300px;'
  const lbl = document.createElement('span')
  lbl.textContent = t('mc_cfg_send_to')
  lbl.style.cssText = 'font-size:13px;font-weight:700;flex:0 0 84px;color:var(--hs-fg);text-transform:lowercase;'
  row.appendChild(lbl)
  const group = document.createElement('span')
  group.style.cssText = 'display:flex;gap:2px;'
  row.appendChild(group)
  const render = () => {
    group.textContent = ''
    const resolved = resolveSendTargets(ch.sendTargets, linked, { skip: legsSkipFor(ch), live: liveLegsOf(ch) })
    for (const [key, label] of [
      ['twitch', 'T'],
      ['kick', 'K'],
      ['youtube', 'Y'],
    ]) {
      if (!linked[key]) continue
      const on = resolved[key]
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = `hs-mc-st-btn hs-mc-st-${key}`
      btn.classList.toggle('off', !on)
      btn.textContent = on ? label : label.toLowerCase() // on = a solid capital, off = an outlined lower case letter
      btn.title = t('mc_cfg_send_to_title', [key, t(on ? 'mc_cm_on' : 'mc_cm_off')])
      btn.addEventListener('click', () => {
        const next = flipSendLeg(ch, key, legsSkipFor(ch), liveLegsOf(ch))
        if (!next) return // refuse to disable the last active target
        ch.sendTargets = next
        saveConfig()
        render()
      })
      group.appendChild(btn)
    }
  }
  render()
  return row
}

// "show" row: which linked platforms' messages this tab displays. A view
// filter, so nothing is deleted. Same T/K/Y squares as send to; refuses to
// hide the last visible platform (an empty tab reads as broken).
function makePlatformFilterRow(ch) {
  const tabId = ch.id
  const linked = { twitch: !!ch.twitch, kick: !!ch.kick, youtube: !!ch.youtube }
  if (Object.values(linked).filter(Boolean).length < 2) return null
  const row = document.createElement('div')
  row.style.cssText = 'display:flex;align-items:center;gap:8px;width:100%;max-width:300px;'
  const lbl = document.createElement('span')
  lbl.textContent = t('mc_cfg_show')
  lbl.style.cssText = 'font-size:13px;font-weight:700;flex:0 0 84px;color:var(--hs-fg);text-transform:lowercase;'
  row.appendChild(lbl)
  const group = document.createElement('span')
  group.style.cssText = 'display:flex;gap:2px;'
  row.appendChild(group)
  const render = () => {
    group.textContent = ''
    const f = getPlatformFilter(tabId)
    for (const [key, label] of [
      ['twitch', 'T'],
      ['kick', 'K'],
      ['youtube', 'Y'],
    ]) {
      if (!linked[key]) continue
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = `hs-mc-st-btn hs-mc-st-${key}`
      btn.classList.toggle('off', !f[key])
      btn.textContent = f[key] ? label : label.toLowerCase()
      btn.title = t('mc_cfg_show_title', [key, t(f[key] ? 'mc_cm_on' : 'mc_cm_off')])
      btn.addEventListener('click', () => {
        const cur = getPlatformFilter(tabId)
        const stillOn = ['twitch', 'kick', 'youtube'].filter((p) => linked[p] && cur[p] && p !== key)
        if (cur[key] && !stillOn.length) return // never hide every platform
        togglePlatformFilter(tabId, key)
        render()
        renderMessages(tabId)
      })
      group.appendChild(btn)
    }
  }
  render()
  return row
}

// "move" row: the reorder buttons the tab menu used to carry (the menu is edit + remove only).
// One button per open direction; the same moveChannelOrder tab mode's J/K calls.
function makeMoveRow(ch) {
  const tabId = ch.id
  const strip = { vertical: tabPosition === 'left' || tabPosition === 'right', rtl: HS_DIR() === 'rtl' }
  if (!channelMoveOptions(tabId, strip).length) return null
  const row = document.createElement('div')
  row.style.cssText = 'display:flex;align-items:center;gap:8px;width:100%;max-width:300px;'
  const lbl = document.createElement('span')
  lbl.textContent = t('mc_cfg_move')
  lbl.style.cssText = 'font-size:13px;font-weight:700;flex:0 0 84px;color:var(--hs-fg);text-transform:lowercase;'
  row.appendChild(lbl)
  const group = document.createElement('span')
  group.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;'
  row.appendChild(group)
  const render = () => {
    group.textContent = ''
    for (const mv of channelMoveOptions(tabId, strip)) {
      const b = makeMcBtn(mv.label, false)
      b.style.padding = '4px 10px'
      b.style.minWidth = '0'
      b.style.fontSize = '13px'
      b.addEventListener('click', () => {
        if (moveChannelOrder(tabId, mv.delta)) render()
      })
      group.appendChild(b)
    }
  }
  render()
  return row
}

// The keys a tab's went-live pick covers: one per leg, "platform/login" as the site's picks are.
function goLiveKeysForTab(ch) {
  const keys = []
  const tw = String(ch.twitch || '').toLowerCase()
  const ki = String(ch.kick || '').toLowerCase()
  const yt = tabYtHandle(ch)
  if (tw) keys.push(`twitch/${tw}`)
  if (ki) keys.push(`kick/${ki}`)
  if (yt) keys.push(`youtube/${yt}`)
  if (!keys.length && ch.id) keys.push(`twitch/${String(ch.id).toLowerCase()}`)
  return keys
}

// "go-live toast" row: is this channel one of the picked ones? Only matters while settings
// says "only picked channels", but it can be set any time. Saved to the account through the
// background (the site's own picks), so it shows on the site and in the server push too.
function makeGoLiveRow(ch) {
  const keys = goLiveKeysForTab(ch)
  if (!keys.length) return null
  const row = document.createElement('div')
  row.style.cssText = 'display:flex;align-items:center;gap:8px;width:100%;max-width:300px;'
  const lbl = document.createElement('span')
  lbl.textContent = t('mc_cfg_golive')
  lbl.style.cssText = 'font-size:13px;font-weight:700;flex:0 0 84px;color:var(--hs-fg);text-transform:lowercase;'
  row.appendChild(lbl)
  const btn = makeMcBtn(t('mc_cfg_golive_off'), false)
  btn.style.padding = '4px 10px'
  btn.style.minWidth = '0'
  btn.style.fontSize = '13px'
  row.appendChild(btn)
  let picked = new Set()
  const paint = () => {
    const on = keys.every((k) => picked.has(k))
    btn.textContent = t(on ? 'mc_cfg_golive_on' : 'mc_cfg_golive_off')
  }
  paint()
  browser.storage.local
    .get('hs_golive_picks')
    .then((d) => {
      picked = new Set(Array.isArray(d.hs_golive_picks) ? d.hs_golive_picks : [])
      paint()
    })
    .catch(() => {})
  btn.addEventListener('click', async () => {
    const on = !keys.every((k) => picked.has(k))
    btn.disabled = true
    const r = await safeSendMessage({ type: 'golive_pick', keys, on }).catch(() => null)
    btn.disabled = false
    if (!r?.ok) {
      showToast(t(r?.error === 'auth_required' ? 'mc_main_cw_signin' : 'mc_set_alert_failed'), 'error')
      return
    }
    for (const k of keys) {
      if (on) picked.add(k)
      else picked.delete(k)
    }
    paint()
  })
  return row
}

// "mute sound and alerts here": this tab's @s and word alerts still land in mentions and highlight, but make
// no sound, title flash or desktop notice (ping-mute.js). Saved on the tab, so it follows the synced tab list.
function makePingMuteRow(ch) {
  const row = document.createElement('div')
  row.style.cssText = 'display:flex;align-items:center;gap:8px;width:100%;max-width:300px;'
  const lbl = document.createElement('span')
  lbl.textContent = t('mc_cfg_ping_mute')
  lbl.style.cssText = 'font-size:13px;font-weight:700;flex:0 0 84px;color:var(--hs-fg);text-transform:lowercase;'
  row.appendChild(lbl)
  const btn = makeMcBtn(t('mc_cm_off'), false)
  btn.style.padding = '4px 10px'
  btn.style.minWidth = '0'
  btn.style.fontSize = '13px'
  const paint = () => {
    btn.textContent = t(ch.pingMuted === true ? 'mc_cm_on' : 'mc_cm_off')
    btn.setAttribute('aria-label', t('mc_cfg_ping_mute'))
    btn.setAttribute('aria-pressed', ch.pingMuted === true ? 'true' : 'false')
  }
  paint()
  btn.addEventListener('click', () => {
    ch.pingMuted = ch.pingMuted !== true
    saveConfig()
    paint()
  })
  row.appendChild(btn)
  return row
}

// One button per sub link (twitch / kick / youtube sub pages) — they lived in
// the tab menu; the menu is edit + remove now.
function makeSubLinksRow(ch) {
  const links = channelSubLinks(ch)
  if (!links.length) return null
  const row = document.createElement('div')
  row.style.cssText = 'display:flex;flex-wrap:wrap;justify-content:center;gap:6px;'
  for (const l of links) {
    const b = makeMcBtn(l.label, false)
    b.style.padding = '4px 10px'
    b.style.minWidth = '0'
    b.style.fontSize = '13px'
    b.addEventListener('click', () => window.open(l.url, '_blank', 'noopener'))
    row.appendChild(b)
  }
  return row
}

function showEditChannelForm(tabId) {
  const ch = getChannelById(tabId)
  if (!ch) return
  editingChannel = true

  const msgsEl = document.getElementById('hs-mc-messages')
  if (!msgsEl) return
  _clearMessageIndices()
  msgsEl.textContent = ''

  const wrapper = document.createElement('div')
  wrapper.className = 'hs-mc-chform'
  wrapper.style.cssText = MC_FORM_PANE_CSS

  const title = document.createElement('div')
  title.textContent = t('mc_edit_channel', [tabId])
  title.style.cssText = 'font-size:17px;font-weight:700;color:var(--hs-fg);letter-spacing:.5px;'
  wrapper.appendChild(title)

  const twitch = cmgPlatformRow('twitch', t('mc_username_placeholder'), ch.twitch)
  const kick = cmgPlatformRow('kick', t('mc_username_placeholder'), ch.kick)
  const yt = cmgPlatformRow('youtube', t('mc_username_url_placeholder'), ch.youtube)
  wrapper.appendChild(twitch.row)
  wrapper.appendChild(kick.row)
  wrapper.appendChild(yt.row)
  // under each field, the tab's extra channels of that platform and a + to add one (edit-legs.js)
  const legs = mountEditLegs(ch, { twitch, kick, youtube: yt })
  const showRow = makePlatformFilterRow(ch)
  if (showRow) wrapper.appendChild(showRow)
  // a tab with extra channels chooses its send channels on the strip above the box (send-strip.js), not here
  const sendRow = tabExtraLegs(ch).length ? null : makeSendTargetsRow(ch)
  if (sendRow) wrapper.appendChild(sendRow)
  const moveRow = makeMoveRow(ch)
  if (moveRow) wrapper.appendChild(moveRow)
  const goLiveRow = makeGoLiveRow(ch)
  if (goLiveRow) wrapper.appendChild(goLiveRow)
  wrapper.appendChild(makePingMuteRow(ch))
  const subRow = makeSubLinksRow(ch)
  if (subRow) wrapper.appendChild(subRow)

  const errEl = document.createElement('div')
  errEl.style.cssText = 'font-size:13px;color:var(--hs-danger);display:none;'
  errEl.setAttribute('role', 'alert')
  wrapper.appendChild(errEl)

  const btnRow = document.createElement('div')
  btnRow.style.cssText = 'display:flex;gap:8px;margin-top:4px;'

  const saveBtn = makeMcBtn(t('mc_mr_save'), true)
  const cancelBtn = makeMcBtn(t('mc_mr_cancel'), false)
  btnRow.appendChild(saveBtn)
  btnRow.appendChild(cancelBtn)
  wrapper.appendChild(btnRow)
  msgsEl.appendChild(wrapper)

  cancelBtn.addEventListener('click', () => switchTab(tabId))
  const showErr = (msg) => {
    errEl.textContent = msg
    errEl.style.display = 'block'
  }

  const doSave = () => {
    errEl.style.display = 'none'
    // removed by a sync while the panel was open: nothing left to save into
    if (!getChannelById(tabId)) {
      switchTab(liveTarget())
      return
    }
    // the add form's rules, checked against every tab but this one: a pasted link
    // saved as-is was a dead tab, and a new name could take a reserved or used id
    const { twitchVal, kickVal, ytVal, err } = mcChannelInputs(twitch.input.value, kick.input.value, yt.input.value, ch)
    if (err) {
      showErr(t(err))
      return
    }

    // the extra channels: each a channel of its platform, none a repeat of a primary (a repeat is dropped, as a sync would)
    const legsRead = legs.more()
    if ('bad' in legsRead) {
      showErr(t('mc_invalid_name'))
      legsRead.bad.focus()
      return
    }
    const more = hsTabLegs.cleanMore({ twitch: twitchVal, kick: kickVal, youtube: ytVal, more: legsRead.more })

    // Part old channels if changed
    const oldTwitch = ch.twitch
    const oldKick = ch.kick
    const oldYt = ch.youtube

    // the tab still holds its old names here: judge by the others
    const others = config.channels.filter((c) => c !== ch)
    if (oldTwitch && oldTwitch !== twitchVal) mcLeaveUnshown('twitch', oldTwitch, others)
    if (oldKick && oldKick !== kickVal) mcLeaveUnshown('kick', oldKick, others)

    // Unsubscribe old YouTube if changed
    if (oldYt && oldYt !== ytVal) {
      const oldLink = youtubeLinks.get(tabId)
      chrome.runtime
        .sendMessage({
          type: 'youtube_ws_unsubscribe',
          videoId: oldLink?.videoId || '',
          url: oldYt,
          channelId: tabId,
        })
        .catch(() => {})
      clearYtPace(tabId)
      youtubeLinks.delete(tabId)
      channelYtMessages.delete(tabId)
      ytChanLastSeen.delete(tabId)
      ytChanRejoinAttempts.delete(tabId)
      ytSubscribedUrls.delete(tabId)
    }

    // Update channel config
    ch.twitch = twitchVal
    ch.kick = kickVal
    ch.youtube = ytVal
    // always an array once the tab has held extras: [] says "none", an absent list would let a sync bring them back
    const moreWas = JSON.stringify(ch.more || [])
    if (more.length || Array.isArray(ch.more)) ch.more = more
    if (JSON.stringify(ch.more || []) !== moreWas) _dropTabCache(tabId) // its rows now come from other channels too
    // the send choice keeps to the channels the tab still has (a channel that left takes its place in it with it)
    ch.sendTargets = tabKeepChoice(ch.sendTargets, tabJoinedLegs(ch))
    if (!ch.sendTargets) delete ch.sendTargets
    // a leg cleared in the form stays cleared: heal does not adopt it back (seed-legs.js)
    const legsOff = mcLegsOffAfterEdit(
      ch.legsOff,
      { twitch: oldTwitch, kick: oldKick, youtube: oldYt },
      { twitch: twitchVal, kick: kickVal, youtube: ytVal },
    )
    ch.legsOff = legsOff // always written, [] when none: a save without the key reads as "did not look" (seed-legs.js)
    // a kick leg typed into the form is asked for, not guessed (shared/kick-leg.vectors.json)
    if (!kickVal) delete ch.kickExplicit
    else if (kickVal !== oldKick) ch.kickExplicit = true

    // Update id to match primary platform
    const newId = twitchVal || kickVal || ch.id
    if (newId !== ch.id) {
      // Migrate maps keyed by old id
      const ytData = youtubeLinks.get(tabId)
      const ytMsgs = channelYtMessages.get(tabId)
      if (ytData) {
        youtubeLinks.delete(tabId)
        youtubeLinks.set(newId, ytData)
      }
      if (ytMsgs) {
        channelYtMessages.delete(tabId)
        channelYtMessages.set(newId, ytMsgs)
      }
      for (const map of [ytChanLastSeen, ytChanRejoinAttempts, ytSubscribedUrls]) {
        if (map.has(tabId)) {
          map.set(newId, map.get(tabId))
          map.delete(tabId)
        }
      }
      if (ytVal && ytVal === oldYt) {
        chrome.runtime
          .sendMessage({
            type: 'youtube_ws_unsubscribe',
            videoId: ytData?.videoId || '',
            url: ytVal,
            channelId: tabId,
          })
          .catch(() => {})
        // Pacer state is keyed by channelId — the old key is orphaned by the
        // id migration, so its queued drip would never flush.
        clearYtPace(tabId)
        ytSubscribe(newId, ytVal)
      }
      _dropTabCache(tabId)
      ch.id = newId
    }
    saveConfig()

    // Join new channels if changed
    if (twitchVal && twitchVal !== oldTwitch) {
      irc?.join(twitchVal)
      joinExtraChannel('twitch', twitchVal)
    }
    if (kickVal && kickVal !== oldKick) kickChat?.join(kickVal)
    if (ytVal && ytVal !== oldYt) {
      youtubeLinks.set(newId, { url: ytVal, videoId: '', channelName: '' })
      ytSubscribedUrls.set(newId, ytVal)
      ytChanLastSeen.set(newId, Date.now())
      ytSubscribe(newId, ytVal, newId)
    }

    updateTabBar()
    switchTab(newId)
  }

  saveBtn.addEventListener('click', doSave)
  const inputs = [twitch.input, kick.input, yt.input]
  inputs.forEach((inp, i) => {
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault()
        inputs[(i + (e.shiftKey ? inputs.length - 1 : 1)) % inputs.length].focus()
      }
      if (e.key === 'Enter') doSave()
      if (e.key === 'Escape') switchTab(tabId)
    })
  })
  cmgFocusFirst(wrapper, twitch.input)
}
