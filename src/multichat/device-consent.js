// The ask for one mod tool's twitch permission, when this device (not a heatsync account) does the work
// (background/06-twitch-device.js). Asked once, in the pane: allow opens twitch with a short code, and the call the
// person made runs when twitch says yes. A no leaves the tool off and says so.
//
//   dcSend(message)      safeSendMessage, plus the ask and one retry when the answer names a missing permission
//   dcAsk(tool, words)   → true once the permission is held

// command words, the same in every language
const DC_WORDS = {
  chat_settings: 'chat modes',
  shield: 'shield mode',
  blocked_terms: 'blocked terms',
  shoutouts: 'shoutout',
  raids: 'raid',
}

async function dcSend(message) {
  const res = await safeSendMessage(message)
  if (!res?.device_tool || !DC_WORDS[res.device_tool]) return res
  const words = DC_WORDS[res.device_tool]
  if (await dcAsk(res.device_tool, words)) return safeSendMessage(message)
  showToast(t('mc_dc_off', [words]), 'error')
  return { ...res, device_tool: undefined, message: t('mc_dc_off', [words]) }
}

/** the allow button of a panel: ask, then open that panel again (the ask took its pane) */
async function dcAllow(tool, reopen) {
  if (await dcAsk(tool, DC_WORDS[tool])) return reopen()
  showToast(t('mc_dc_off', [DC_WORDS[tool]]), 'error')
}

function dcAsk(tool, words) {
  return new Promise((resolve) => {
    const body = document.createElement('div')
    const msg = document.createElement('div')
    msg.className = 'hs-mc-confirm-msg'
    msg.textContent = t('mc_dc_ask', [words])
    body.append(msg)
    const cancel = document.createElement('button')
    cancel.type = 'button'
    cancel.className = 'hs-mc-confirm-cancel'
    cancel.textContent = t('mc_ms_cancel')
    const allow = document.createElement('button')
    allow.type = 'button'
    allow.className = 'hs-mc-confirm-ok'
    allow.textContent = t('mc_dc_allow')
    let timer = 0
    let done = false
    let finishRef = null
    const poll = (ms) => {
      timer = setTimeout(async () => {
        const r = await safeSendMessage({ type: 'device_login_poll' })
        if (done) return
        if (r?.state === 'wait') return poll(ms)
        finishRef?.(r?.state === 'ok', true)
      }, ms)
    }
    allow.addEventListener('click', async () => {
      allow.disabled = true
      const r = await safeSendMessage({ type: 'device_login_start', tool })
      if (done) return
      if (!r?.ok) return finishRef?.(false, true)
      msg.textContent = t('mc_dc_code', [r.code])
      window.open(r.url, '_blank', 'noopener')
      poll(r.interval * 1000)
    })
    cancel.addEventListener('click', () => finishRef?.(false, true))
    const panel = hsPanePanelOpenWith({
      label: t('mc_dc_ask', [words]),
      body,
      buttons: [cancel, allow],
      onDone: (ok) => {
        done = true
        clearTimeout(timer)
        resolve(!!ok)
      },
    })
    if (!panel) return resolve(false)
    finishRef = activePanePanel.finish
    allow.focus()
  })
}
