import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { TICKET_LIB } from './ticket-lib.js'

// The real sendMessage + pending tracker (input.js), kick's sendKickMessage, the twitch reconnect queue and the quiet-leg state, carved out and run
// against stubbed bundle globals. Shared by the send rigs (send-once-per-submit, send-never-silent).

const MC = join(import.meta.dir, '..', '..', 'src', 'multichat')
export const read = (f) => readFileSync(join(MC, f), 'utf8')
export const INPUT = read('input.js')
export const IRC = read('irc.js')
export const KICK = read('kick-send.js')
export const AUTH = read('auth-irc.js')
// the real quiet-leg state and the real target resolver run inside the rig, not stand-ins
// a tab that chose both legs skips only the known signed out, so its skip set is the quiet-leg state
export const CHOSEN_TAB = { twitch: 'c', kick: 'k', sendTargets: { twitch: true, kick: true } }
const QUIET = `${read('send-targets.js')}\n${read('leg-unlinked.js')}\n${TICKET_LIB}\n${read('emote-ticket-send.js')}`

export function between(src, a, b) {
  const s = src.indexOf(a)
  if (s === -1) throw new Error(`carve start not found: ${a}`)
  const e = src.indexOf(b, s + a.length)
  if (e === -1) throw new Error(`carve end not found: ${b}`)
  return src.slice(s, e)
}
export const fn = (src, name) => {
  const start = src.indexOf(`function ${name}(`)
  if (start === -1) throw new Error(`"${name}" not found`)
  return src.slice(start, src.indexOf('\n}\n', start) + 2)
}

const WORDS = `const DUP_BYPASS_CHAR = '\\u{E0000}'
${fn(IRC, 'stripDupBypass')}
${fn(INPUT, '_unkickEmotes')}
${fn(INPUT, '_echoTextMatches')}
${fn(INPUT, '_notOurLine')}`
const MARK_LEG = fn(read('send-mark.js'), 'markRestLegFailed')
const TRACKER = between(INPUT, 'const pendingSends = new Map()', '// Autocomplete state (Tab-only cycling')
const SEND = between(INPUT, 'async function sendQuoteThread(', '// The exact live video id')

export const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve()
}

/**
 * A channel tab linked to twitch + kick + youtube. results: what each platform
 * answers (true = delivered). Returns the wire counts and the handles the tests
 * drive: submit, Enter, the pending tracker, the notices.
 */
export function rig({
  results = {},
  channel = {
    id: 'chan1',
    twitch: 'chan1',
    kick: 'chan1k',
    youtube: 'https://youtube.com/@chan1',
    sendTargets: { twitch: true, kick: true, youtube: true },
  },
  self = [],
  ytViaApi = false,
} = {}) {
  const wire = { twitch: [], kick: [], youtube: [] }
  const to = [] // [platform, channel] of every send, in order
  const toasts = []
  const tracked = [] // sendId of every trackSentMessage
  const tagged = [] // [text, sendId] of every origin tag
  const notices = []
  const dismissed = []
  const timers = []
  const input = { value: '', style: {}, focus() {} }
  const scope = {
    input,
    document: { getElementById: (id) => (id === 'hs-mc-input' ? input : null) },
    window: {},
    quoteState: null,
    getInputText: () => input.value,
    convertEmojiShortcodes: (s) => s,
    hsUserCmdSend: () => null, // none of your own commands in this rig
    autoAddInputEmotes: () => null,
    currentTab: channel.id,
    tabAcceptsInput: () => true,
    config: { channels: [channel] },
    getLiveChannel: () => null,
    hostPlatform: 'twitch',
    updateSendStrip: () => {},
    safeSendMessage: async () => ({ loggedIn: false }),
    getTwitchLoginAsync: async () => ({ loggedIn: false }),
    getTwitchAuthToken: () => null,
    chatLockFor: () => null,
    chatLockHeld: () => null,
    chatLockHoldsSend: () => false,
    chatLockLabel: () => '',
    currentYoutubeVideoId: () => 'vid12345678',
    warnUnlinkedOwnEmotes: () => {},
    flashInputError: () => {},
    showToast: (m) => void toasts.push(m),
    t: (k, a) => (a ? `${k} ${a.join(' ')}` : k),
    trackSentMessage: (_t, _h, _s, _e, _r, sendId) => tracked.push(sendId),
    hsNewSendId: (() => {
      let n = 0
      return () => `send-${++n}`
    })(),
    hsTagTwitchSend: (text, _ch, sendId) => tagged.push([text, sendId]),
    hsPendingRefsSend: () => {},
    hsSentHistoryRecord: () => {},
    replyState: null,
    clearReplyState: () => {},
    ytReplyText: (s) => s,
    rememberOwnReply: () => {},
    lawShip: (text) => ({ wire: { kick: text }, refs: undefined }),
    lawNoteSent: () => {},
    lawStored: (refs) => refs,
    lawYtKey: () => '',
    endComposerPicks: () => {},
    wysiwygEnabled: false,
    pendingMessage: '',
    updateCharCount: () => {},
    settleComposerAfterSend: () => {},
    getTwitchAuthTokenAsync: async () => ({ token: 'tok', username: 'me' }),
    authState: { ws: { readyState: 1 }, ready: true, sendQueue: [] },
    log: () => {},
    sendIrcMessage: (ch, text) => {
      wire.twitch.push(text)
      to.push(['twitch', ch])
      return Promise.resolve(results.by?.[ch] ?? results.twitch ?? true)
    },
    sendKickMessage: (slug, text) => {
      wire.kick.push(text)
      to.push(['kick', slug])
      return Promise.resolve(results.by?.[slug] ?? results.kick ?? true)
    },
    sendYoutubeMessage: (text, _vid, note) => {
      wire.youtube.push(text)
      if (note && ytViaApi) note.viaApi = true // heatsync's own route: no tab on the stream to watch
      return Promise.resolve(results.youtube ?? true)
    },
    updateInputPlaceholder: () => {},
    keepLiveTab: () => Promise.resolve(),
    showYtSendingRow: () => {},
    clearYtSendingRow: () => {},
    irc: null,
    kickChat: null,
    selfNamesFor: (p) => (self[p] ? self[p] : []),
    isSelf: (m, p) =>
      (self[p] || []).includes(
        String(m?.user || '')
          .toLowerCase()
          .replace(/^@/, ''),
      ),
    recycleAuthIrc: () => {},
    retireSendMark: () => {},
    injectSendMark: () => '',
    restoreWysiwygText: () => {},
    MC_DEBUG: false,
    HsNotifs: {
      emit: (type, data) => notices.push([type, data]),
      dismissByKey: (_t, key) => dismissed.push(key),
    },
    cleanup: {
      setPageTimeout: (cb, ms) => timers.push({ cb, ms }),
      clearTimeout: () => {},
    },
    setTimeout: () => 0,
  }
  const api = new Function(
    'scope',
    `with (scope) { ${QUIET}\n${WORDS}\n${TRACKER}\n${MARK_LEG}\n${SEND}\nreturn { sendMessage, retryPendingSend, confirmPending, confirmYtEcho, findPendingByEchoText, markPendingFailed, pendingSends, legsSkipFor } }`,
  )(scope)
  const submit = (text) => {
    input.value = text
    return api.sendMessage()
  }
  return { ...api, scope, wire, to, toasts, tracked, tagged, notices, dismissed, timers, input, submit }
}
