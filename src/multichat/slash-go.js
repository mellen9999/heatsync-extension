// slash-go.js — /join /part /feed /whispers /mentions /saved /trending: the composer's way to a screen the tab bar
// already has (the terminal and the desktop app word them the same). A tab or the saved list is opened, the add form
// is the answer to a bare /join, and a channel is added and closed by the add form's own functions: the same name
// check, the same duplicate guard, the tab's own "remove". Nothing here draws.
//
// No import/export: concatenated into the multichat bundle (build.js). input.js hands the seven words here.

const SLASH_GO_TABS = { feed: 'feed', whispers: 'whispers', mentions: 'mentions', trending: 'discover' }

// the saved channel tab a typed name means: by tab id, or any platform login (case aside)
function slashChannelTab(q) {
  const n = String(q || '').toLowerCase()
  return config.channels.find((c) => [c.id, c.twitch, c.kick].some((v) => v && String(v).toLowerCase() === n))
}

/**
 * Run one of the go commands.
 * @param {string} cmd one of join part feed whispers mentions saved trending
 * @param {string} rest what was typed after it
 * @param {HTMLElement} input the composer box, cleared once the command ran
 * @returns {true}
 */
function slashGo(cmd, rest, input) {
  if (SLASH_GO_TABS[cmd]) {
    clearInput(input)
    switchTab(SLASH_GO_TABS[cmd])
    return true
  }
  if (cmd === 'saved') {
    clearInput(input)
    openSavedView()
    return true
  }
  if (cmd === 'join') {
    const raw = rest.trim()
    if (!raw) {
      clearInput(input)
      switchTab('add')
      return true
    }
    // kick:name is a kick tab; a name, a link or an @name is twitch's (the add form reads them all)
    const kick = /^kick:/i.test(raw)
    const name = raw.replace(/^(?:kick|twitch):/i, '')
    const { twitchVal, kickVal, err } = mcChannelInputs(kick ? '' : name, kick ? name : '', '')
    // a channel already here is opened, not added twice
    const here = (twitchVal || kickVal) && slashChannelTab(twitchVal || kickVal)
    if (here) {
      clearInput(input)
      switchTab(here.id)
      return true
    }
    if (err) {
      showToast(t(err), 'error')
      return true
    }
    if (addChannelsBulk([{ twitch: twitchVal, kick: kickVal }])) {
      switchTab(config.channels[config.channels.length - 1].id)
    }
    clearInput(input)
    return true
  }
  // part: the tab you name, else the channel tab you are on
  const q = rest
    .trim()
    .replace(/^(?:kick|twitch):/i, '')
    .replace(/^[#@]/, '')
    .toLowerCase()
  const tab = q ? slashChannelTab(q) : getChannelById(currentTab)
  if (!tab) {
    showToast(q ? t('mc_input_tab_unknown', [q]) : t('mc_input_no_channel'), 'error')
    return true
  }
  clearInput(input)
  removeChannel(tab.id)
  return true
}
