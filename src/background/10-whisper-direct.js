// background part — signed-out twitch whispers. src/lib/whisper-direct.js does the work; this hands it the browser.
// The login is stored encrypted like the heatsync one; a pair in progress sits in session storage (memory only);
// whisper words are never stored. EventSub frames arrive every ~10s: chrome (116+) counts them as activity, and
// keepAwake's api call does the same for firefox's event page.

const WD_GRANT_KEY = 'tw_whisper_grant'
const WD_PAIR_KEY = 'tw_whisper_pair'

const whisperDirect = createWhisperDirect({
  api: API_URL,
  fetch: (url, init) => fetchWithTimeout(url, init),
  WebSocket,
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
  now: () => Date.now(),
  loadGrant: async () => {
    const plain = await decryptToken((await browser.storage.local.get(WD_GRANT_KEY))[WD_GRANT_KEY])
    try {
      return plain ? JSON.parse(plain) : null
    } catch {
      return null
    }
  },
  saveGrant: async (g) => {
    if (!g) return browser.storage.local.remove(WD_GRANT_KEY)
    const sealed = await encryptToken(JSON.stringify(g))
    if (sealed) await browser.storage.local.set({ [WD_GRANT_KEY]: sealed })
  },
  loadPair: async () => (await browser.storage.session?.get(WD_PAIR_KEY))?.[WD_PAIR_KEY] || null,
  savePair: async (p) => {
    if (p) await browser.storage.session?.set({ [WD_PAIR_KEY]: p })
    else await browser.storage.session?.remove(WD_PAIR_KEY)
  },
  hasHsLogin: async () => !!(await getAuthCookie()),
  emit: (m) => broadcastToTabs(m),
  keepAwake: () => {
    browser.runtime.getPlatformInfo?.().catch(() => {})
  },
})

// only the overlay on a twitch / kick / youtube tab may read or send these (never heatsync.org or a subframe)
function handleWhisperDirect(message, sender, sendResponse) {
  if (!twitchSessionSenderOk(sender)) {
    sendResponse({ ok: false, error: 'unauthorized sender' })
    return true
  }
  const run = async () => {
    if (message.op === 'connect') return whisperDirect.connect()
    if (message.op === 'disconnect') return whisperDirect.disconnect()
    if (message.op === 'send') {
      const res = await whisperDirect.send(message.toUserId, message.text, message.toLogin)
      // the other tabs draw the sent line too; the sender already has its own row
      if (res.ok) {
        for (const tab of await getMatchingTabs()) {
          if (tab.id !== sender.tab.id)
            browser.tabs.sendMessage(tab.id, { type: 'whisper_direct', event: 'row', row: res.row }).catch(() => {})
        }
      }
      return res
    }
    return whisperDirect.start()
  }
  run().then(sendResponse, () => sendResponse({ ok: false, error: 'wd_err_unreachable' }))
  return true
}

// a heatsync login appearing stops this path at once; one leaving brings it back
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.auth_token_encrypted) return
  if (changes.auth_token_encrypted.newValue) whisperDirect.standDown()
  else whisperDirect.start().catch(() => {})
})

// a restarted worker picks the reader back up, only for someone who connected it
browser.storage.local
  .get(WD_GRANT_KEY)
  .then((s) => s[WD_GRANT_KEY] && whisperDirect.start())
  .catch(() => {})
