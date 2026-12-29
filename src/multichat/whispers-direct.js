// Twitch whispers on the browser's own twitch login (no heatsync account), the panel's half. No import/export: concatenated into the multichat bundle after
// whispers.js, whose timeline and chokepoint it feeds. The background owns the twitch login and the socket
// (src/lib/whisper-direct.js); this draws its rows, its state line, and asks it to send.

let wdPhase = '' // '' = not asked yet
let wdNote = ''
let wdCode = ''
let wdUrl = ''
let wdListening = false
let wdAsked = false // a send found no way to whisper: the connect box shows even for a heatsync login

const wdLive = () => wdPhase === 'live'
// a login this device holds sends through it, whether or not the socket is up this second
const wdCanSend = () => wdPhase === 'live' || wdPhase === 'connecting'

function wdTake(res) {
  if (!res?.phase) return
  wdPhase = res.phase
  wdNote = res.note || ''
  wdCode = res.code || ''
  wdUrl = res.url || wdUrl
  if (currentTab === 'whispers') {
    renderWhispersTab()
    updateInputPlaceholder() // the box's usage line names /w once this device can send one
  }
}

function wdRow(row) {
  if (!row?.text) return
  if (!row.self) {
    handleIncomingWhisper({
      user: row.name,
      login: row.login,
      userId: row.userId,
      text: row.text,
      color: '',
      time: row.time,
      id: row.id,
      src: 'eventsub',
      direct: true,
    })
    return
  }
  // sent from another tab (or before this page loaded)
  if (_whisperMarkSeen(_whisperDedupKey('twitch-sent', row.id))) return
  let key = row.login ? `twitch:${row.login}` : ''
  if (!key) for (const [k, u] of whisperUsers) if (String(u.userId) === row.userId) key = k
  if (!key) return
  if (!whisperUsers.has(key)) {
    whisperUsersSet(key, { platform: 'twitch', userId: row.userId, displayName: row.name, color: '' })
  }
  whisperTimeline.push({
    user: 'you',
    text: row.text,
    color: '',
    time: row.time,
    self: true,
    platform: 'twitch',
    key,
    status: 'sent',
    id: row.id,
    direct: true,
  })
  whisperTimeline.sort((a, b) => a.time - b.time)
  trimWhisperTimeline()
  if (currentTab === 'whispers') renderWhispersTab()
}

function wdOnMessage(msg) {
  if (msg?.type !== 'whisper_direct') return
  if (msg.event === 'row') wdRow(msg.row)
  else if (msg.event === 'state') wdTake(msg)
}

async function wdAsk(op) {
  const res = await safeSendMessage({ type: 'whisper_direct', op })
  wdTake(res)
  for (const row of res?.rows || []) wdRow(row)
}

/** listen, and ask the background once what it holds */
function wdSync() {
  if (wdPhase || gateAtBoot('whispers') === false) return
  if (!wdListening) {
    wdListening = true
    const reg = /** @type {any} */ (cleanup)
    reg.addListener(chrome.runtime?.onMessage, wdOnMessage)
  }
  wdPhase = 'asking'
  wdAsk('state').catch((e) => {
    wdPhase = ''
    log('[whispers] direct state failed:', e?.message || e)
  })
}

async function wdSend(toUserId, message, key) {
  const res = await safeSendMessage({
    type: 'whisper_direct',
    op: 'send',
    toUserId: String(toUserId),
    toLogin: key.startsWith('twitch:') ? key.slice(7) : '',
    text: message,
  })
  if (res?.ok) return { ok: true, id: res.row?.id || '' }
  // the add-on was updated under this open page: the worker answers nobody here until the page is reloaded
  // (said so, not "could not reach twitch")
  const error = t(
    res?.error === 'context invalidated'
      ? 'common_extension_updated'
      : String(res?.error || '').startsWith('wd_')
        ? res.error
        : 'wd_err_unreachable',
  )
  showToast(t('mc_whisper_failed', [error]), 'error')
  return { ok: false, error }
}

function wdButton(label, onClick) {
  const b = document.createElement('button')
  b.className = 'hs-wd-btn'
  b.textContent = label
  b.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    onClick()
  })
  return b
}

/** a send found nothing to whisper with: the whispers tab shows the connect box (a heatsync login with no twitch route too) */
function wdNeedConnect() {
  wdAsked = true
  if (currentTab === 'whispers') renderWhispersTab()
}

/** the lines above the whispers list: what is missing and the button that fixes it, or null. Signed out it is always there; with a heatsync login only once a send needed it, or once connected */
function wdStatusEl() {
  if (!wdPhase || wdPhase === 'asking') return null
  if (hsAuthToken && !wdAsked && wdPhase === 'need_login') return null
  const box = document.createElement('div')
  box.className = 'hs-wd-status'
  const line = (text) => {
    const p = document.createElement('div')
    p.textContent = text
    box.appendChild(p)
  }
  if (wdNote) line(t(wdNote))
  const connect = () => wdAsk('connect')
  if (wdPhase === 'need_login' || wdPhase === 'revoked' || wdPhase === 'need_scope') {
    line(t(wdPhase === 'need_scope' ? 'wd_more' : wdPhase === 'revoked' ? 'wd_revoked' : 'wd_need'))
    box.appendChild(wdButton(t('wd_connect'), connect))
  } else if (wdPhase === 'pairing') {
    line(t('wd_steps'))
    const code = document.createElement('div')
    code.className = 'hs-wd-code'
    code.textContent = wdCode
    box.appendChild(code)
    box.appendChild(wdButton(t('wd_copy'), () => navigator.clipboard?.writeText(wdCode)))
    box.appendChild(wdButton(t('wd_open'), () => window.open(wdUrl, '_blank', 'noopener')))
  } else if (wdPhase === 'connecting') {
    line(t('wd_connecting'))
  } else {
    line(t('wd_history'))
  }
  if (wdPhase !== 'need_login') box.appendChild(wdButton(t('wd_disconnect'), () => wdAsk('disconnect')))
  return box
}
