// send-tag.js — the "[TKY]" tag before the composer on a merged channel tab: which platforms a send reaches, and
// the switch for each (a click on a letter flips that leg for this tab).
//
// No import/export: concatenated into the multichat bundle after send-targets.js (build.js MULTICHAT_MODULES);
// config, currentTab, quoteState, saveConfig, legsKnownUnlinked are bundle globals.

// "[TKY] " before the input on a merged channel tab: which platforms a send
// reaches. Letters come from sendTagLegs (resolveSendTargets underneath,
// same as sendMessage). Channel tabs only; nothing elsewhere. DOM setters only.
function updateSendTag() {
  updateSendStrip()
  const tag = document.getElementById('hs-mc-send-tag')
  if (!tag) return
  // a tab with extra channels has the strip above the box instead: one place says where the line goes
  const ch = sendStripTab() ? null : quoteState ? null : config.channels.find((c) => c.id === currentTab)
  const linked = ch ? { twitch: !!ch.twitch, kick: !!ch.kick, youtube: !!ch.youtube } : {}
  const legs = ch ? sendTagLegs(ch.sendTargets, linked, legsSkipFor(ch), liveLegsOf(ch)) : []
  tag.textContent = ''
  tag.hidden = !legs.length
  if (!legs.length) return
  // each letter switches its leg for this tab (the edit-channel form shows the same state); off reads lower case
  if (!tag.dataset.wired) {
    tag.dataset.wired = '1'
    const legOf = (e) => /** @type {HTMLElement} */ (e.target)?.dataset?.leg
    tag.addEventListener('mousedown', (e) => legOf(e) && e.preventDefault()) // the box keeps focus
    tag.addEventListener('click', (e) => {
      const cur = config.channels.find((c) => c.id === currentTab)
      const leg = legOf(e)
      const next = cur && leg && flipSendLeg(cur, leg, legsSkipFor(cur), liveLegsOf(cur))
      if (!next) return
      cur.sendTargets = next
      saveConfig()
      updateSendTag()
    })
  }
  tag.append('[')
  for (const { platform, on } of legs) {
    const b = document.createElement('span')
    b.textContent = on ? platform[0].toUpperCase() : platform[0]
    b.className = `hs-mc-tag-${platform}`
    b.dataset.leg = platform
    b.title = t('mc_cfg_send_to_title', [platform, t(on ? 'mc_cm_on' : 'mc_cm_off')])
    tag.append(b)
  }
  tag.append(']')
}
