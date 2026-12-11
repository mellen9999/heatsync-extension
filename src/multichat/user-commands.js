// user-commands.js — your own slash commands: `/gg` → `good game {1}`.
//
// The rules (names, sizes, the {1} {2+} {input} {channel} {user} placeholders, the loop and length refusals) are
// heatsync.org's shared/user-commands.ts, a byte copy bundled as `hsUserCmds` (scripts/lib/user-commands-bundle.mjs),
// so a command written on the site expands to the same line here. This file only supplies what the panel knows: the
// list, which words are already commands, and who and where you are.
//
// The list is kept on this device (hs_user_commands, a local setting: never synced, like the site's). A built-in's
// name always wins, so nothing here can shadow a real command, and an expansion is plain text handed to the normal
// send: one that starts another command word is refused by the send, never run. slash-registry.js stays the one list
// of the built-ins (the site vendors it byte for byte, so it cannot import anything: this file asks it).
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES) after slash-registry.js.

const HS_UC_KEY = 'hs_user_commands'

/** the saved list; anything that is not a whole valid list reads as none */
function hsUserCmdList() {
  const v = getSetting(HS_UC_KEY)
  return hsUserCmds.validCommands(v) ? v : {}
}

/** @type {Set<string> | null} every built-in name and alias, on any surface */
let hsUcBuiltin = null
/** is this word a command already (any surface, an alias too) or one of an object's own words (`constructor`) */
function hsUserCmdIsBuiltin(name) {
  if (!hsUcBuiltin) {
    hsUcBuiltin = new Set()
    for (const c of SLASH_REGISTRY) {
      hsUcBuiltin.add(c.cmd)
      for (const a of c.alias || []) hsUcBuiltin.add(a)
    }
  }
  return hsUcBuiltin.has(name) || name in {}
}

/** the channel this tab reads, for {channel}: its twitch, kick or youtube name; the live tab's own channel */
function hsUserCmdChannel() {
  if (currentTab === 'live') return getLiveChannel() || ''
  const ch = config.channels.find((c) => c.id === currentTab)
  if (!ch) return ''
  return ch.twitch || ch.kick || (ch.youtube ? hsTabLegs.ytLegKey(ch.youtube) : '') || ''
}

/** your own name, for {user}: the room's platform first, then any other you are known by; null when none */
function hsUserCmdUser() {
  const ch = currentTab === 'live' ? null : config.channels.find((c) => c.id === currentTab)
  const order = ch?.twitch || !ch?.kick ? ['twitch', 'kick', 'youtube'] : ['kick', 'twitch', 'youtube']
  for (const p of order) {
    const n = selfNamesFor(p)[0]
    if (n) return n
  }
  return selfHsAccount || null
}

/** what a typed line becomes if it is one of your commands: `{ text }`, `{ fail, name }`, or null when it is not one */
function hsUserCmdLine(text) {
  const list = hsUserCmdList()
  if (!Object.keys(list).length) return null
  return hsUserCmds.resolveUserCommand(
    text,
    list,
    { channel: hsUserCmdChannel(), user: hsUserCmdUser() },
    hsUserCmdIsBuiltin,
  )
}

/**
 * Your own command at the send (input.js sendMessage): its expansion as text to send, `false` when the line was
 * refused (a ✗ row in the tab, a toast and the red flash say why; the box keeps what was typed, nothing is sent),
 * or null when the line is not one of yours.
 * @returns {string | false | null}
 */
function hsUserCmdSend(text, input) {
  const own = hsUserCmdLine(text)
  if (!own) return null
  if ('fail' in own) {
    const reason = t(own.fail === 'missing' ? 'mc_usercmd_missing' : 'mc_usercmd_bad_result')
    settleCmdReceipt(beginCmdReceipt(text), false, reason)
    showToast(reason, 'error')
    flashInputError(input)
    return false
  }
  return convertEmojiShortcodes(own.text)
}

/** the word being typed after a `/` (the dropdown, Tab): a name of yours may hold digits, `_` and `-` */
const SLASH_WORD_RE = /^\/([a-z0-9_?-]*)$/i

/** autocomplete rows for `/q…`, after the built-ins: your commands whose name starts with q */
function hsUserCmdSuggest(q) {
  const out = []
  for (const [name, text] of Object.entries(hsUserCmdList())) {
    if (!name.startsWith(q) || hsUserCmdIsBuiltin(name)) continue
    const cut = [...text]
    out.push({ cmd: name, desc: cut.length > 48 ? `${cut.slice(0, 47).join('')}…` : text, args: '', user: true })
  }
  return out
}

/** save one: `{ ok }` or `{ fail: 'name' | 'text' | 'full' | 'taken' }` */
function hsUserCmdSave(name, text) {
  const n = String(name || '')
    .trim()
    .replace(/^\//, '')
    .toLowerCase()
  if (hsUserCmdIsBuiltin(n)) return { fail: 'taken' }
  const r = hsUserCmds.withCommand(hsUserCmdList(), name, text)
  if ('fail' in r) return r
  return setSetting(HS_UC_KEY, r.list) ? { ok: true } : { fail: 'full' }
}

function hsUserCmdRemove(name) {
  setSetting(HS_UC_KEY, hsUserCmds.withoutCommand(hsUserCmdList(), name))
}
