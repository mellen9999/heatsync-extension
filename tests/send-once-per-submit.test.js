/**
 * One submit is one message per chosen platform, once.
 *
 * Counted at the wire: what reaches the twitch socket, the kick relay and the
 * youtube bridge. The real sendMessage + pending tracker (input.js), kick's
 * sendKickMessage (kick-send.js), the twitch reconnect queue (auth-irc.js) and
 * the composer's keydown are carved out and run against stubbed bundle globals.
 *
 * What a second copy used to come from, and is pinned here:
 *  - retry sent every leg again, though the notice names the one that did not
 *    confirm: the leg that landed went out twice
 *  - a send written off as failed that landed afterwards (a queued line drains
 *    on reconnect) kept its retry button
 *  - kick's own retry re-posted after a 5xx / a dead worker, when the first
 *    post may well be in chat (no idempotency key)
 *  - two drains of the reconnect queue each sent its head and each shifted one
 *  - Enter that commits an IME candidate sent the half-typed text
 */

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { encodeTicket, ticketId, withTicket } from '../src/lib/emote-ticket.js'
import { TICKET_LIB } from './helpers/ticket-lib.js'

const MC = join(import.meta.dir, '..', 'src', 'multichat')
const read = (f) => readFileSync(join(MC, f), 'utf8')
const INPUT = read('input.js')
const IRC = read('irc.js')
const KICK = read('kick-send.js')
const AUTH = read('auth-irc.js')
// the real quiet-leg state and the real target resolver run inside the rig, not stand-ins
// a tab that chose both legs skips only the known signed out, so its skip set is the quiet-leg state
const CHOSEN_TAB = { twitch: 'c', kick: 'k', sendTargets: { twitch: true, kick: true } }
const QUIET = `${read('send-targets.js')}\n${read('leg-unlinked.js')}\n${TICKET_LIB}\n${read('emote-ticket-send.js')}`

function between(src, a, b) {
  const s = src.indexOf(a)
  if (s === -1) throw new Error(`carve start not found: ${a}`)
  const e = src.indexOf(b, s + a.length)
  if (e === -1) throw new Error(`carve end not found: ${b}`)
  return src.slice(s, e)
}
const fn = (src, name) => {
  const start = src.indexOf(`function ${name}(`)
  if (start === -1) throw new Error(`"${name}" not found`)
  return src.slice(start, src.indexOf('\n}\n', start) + 2)
}

const WORDS = `const DUP_BYPASS_CHAR = '\\u{E0000}'
${fn(IRC, 'stripDupBypass')}
${fn(INPUT, '_unkickEmotes')}
${fn(INPUT, '_echoTextMatches')}
${fn(INPUT, '_notOurLine')}`
const MARK_LEG = fn(
  readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'send-mark.js'), 'utf8'),
  'markRestLegFailed',
)
const TRACKER = between(INPUT, 'const pendingSends = new Map()', '// Autocomplete state (Tab-only cycling')
const SEND = between(INPUT, 'async function sendQuoteThread(', '// The exact live video id')

const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve()
}

/**
 * A channel tab linked to twitch + kick + youtube. results: what each platform
 * answers (true = delivered). Returns the wire counts and the handles the tests
 * drive: submit, Enter, the pending tracker, the notices.
 */
function rig({
  results = {},
  channel = {
    id: 'chan1',
    twitch: 'chan1',
    kick: 'chan1k',
    youtube: 'https://youtube.com/@chan1',
    sendTargets: { twitch: true, kick: true, youtube: true },
  },
  self = [],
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
    sendYoutubeMessage: (text) => {
      wire.youtube.push(text)
      return Promise.resolve(results.youtube ?? true)
    },
    updateInputPlaceholder: () => {},
    keepLiveTab: () => Promise.resolve(),
    showYtSendingRow: () => {},
    clearYtSendingRow: () => {},
    irc: null,
    kickChat: null,
    selfNamesFor: (p) => (self[p] ? self[p] : []),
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
    `with (scope) { ${QUIET}\n${WORDS}\n${TRACKER}\n${MARK_LEG}\n${SEND}\nreturn { sendMessage, retryPendingSend, confirmPending, findPendingByEchoText, markPendingFailed, pendingSends, legsSkipFor } }`,
  )(scope)
  const submit = (text) => {
    input.value = text
    return api.sendMessage()
  }
  return { ...api, scope, wire, to, toasts, tracked, tagged, notices, dismissed, timers, input, submit }
}

const total = (w) => `${w.twitch.length}/${w.kick.length}/${w.youtube.length}`

describe('one submit, one message per platform', () => {
  test('a triple send reaches each platform once, Enter held down and the button too', async () => {
    const r = rig()
    const first = r.submit('gm chat')
    // key repeat and a click on send, before anything has come back: the composer is already clear
    const repeat = r.sendMessage()
    const click = r.sendMessage({ type: 'click' })
    await Promise.all([first, repeat, click])
    await flush()
    expect(total(r.wire)).toBe('1/1/1')
    expect(r.wire.twitch).toEqual(['gm chat'])
  })

  test('every leg of one submit shares one send id, and twitch is tagged once under it', async () => {
    const r = rig()
    await r.submit('hello')
    await flush()
    expect(r.tracked).toEqual(['send-1'])
    expect(r.tagged).toEqual([['hello', 'send-1']])
  })
})

describe('your own commands at the send', () => {
  const asked = []
  const rigOwn = (own) => {
    asked.length = 0
    const r = rig()
    r.scope.hsUserCmdSend = (text) => {
      asked.push(text)
      return own
    }
    r.scope.beginCmdReceipt = (text) => ({ text })
    r.scope.settleCmdReceipt = (rec, ok, reason) => asked.push(['row', rec.text, ok, reason])
    r.scope.runSlashCommandWithReceipt = async () => {
      asked.push('router')
      return false
    }
    r.scope.handleSlashCommand = () => false
    return r
  }

  test('an expansion is the line that goes out, and the router never sees the typed command', async () => {
    const r = rigOwn('good game hello')
    await r.submit('/gg hello')
    await flush()
    expect(r.wire.twitch).toEqual(['good game hello'])
    expect(asked).toEqual(['/gg hello'])
  })

  test('an expansion that starts a command word is refused with a row, never sent', async () => {
    const r = rigOwn('/ban someone')
    await r.submit('/oops')
    await flush()
    expect(total(r.wire)).toBe('0/0/0')
    expect(asked.some((a) => a[0] === 'row' && a[2] === false)).toBe(true)
    expect(r.toasts.length).toBe(1)
  })

  test('an expansion of /me keeps its action form', async () => {
    const r = rigOwn('/me waves')
    await r.submit('/wave')
    await flush()
    expect(total(r.wire)).toBe('1/1/1')
    expect(r.wire.twitch[0]).toContain('waves')
    expect(r.wire.twitch[0]).not.toBe('/me waves')
  })

  test('a refused line of yours sends nothing and keeps the box', async () => {
    const r = rigOwn(false)
    await r.submit('/gg')
    await flush()
    expect(total(r.wire)).toBe('0/0/0')
    expect(r.input.value).toBe('/gg')
  })

  test('a line that is not yours goes to the router as before', async () => {
    const r = rigOwn(null)
    await r.submit('/follow x')
    await flush()
    expect(asked).toContain('router')
  })
})

describe('retry sends only what did not confirm', () => {
  test('kick echoed, twitch never did: retry goes to twitch alone, under the same send', async () => {
    const r = rig({
      channel: { id: 'chan1', twitch: 'chan1', kick: 'chan1k', sendTargets: { twitch: true, kick: true } },
    })
    await r.submit('gm')
    await flush()
    const [id] = [...r.pendingSends.keys()]
    r.confirmPending(id, 'kick') // kick echoed back
    r.timers[0].cb() // 20s later twitch still has not
    expect(r.notices.map((n) => n[0])).toEqual(['send-pending'])
    expect(r.notices[0][1].platforms).toEqual(['twitch'])
    r.retryPendingSend(id)
    await flush()
    expect(total(r.wire)).toBe('2/1/0')
    expect(r.tracked).toEqual(['send-1', 'send-1']) // the retried leg folds into the row of the one that landed
  })

  test('nothing confirmed (both written off): retry sends both again', async () => {
    const r = rig({
      channel: { id: 'chan1', twitch: 'chan1', kick: 'chan1k', sendTargets: { twitch: true, kick: true } },
      results: { kick: 'send_failed', twitch: 'send_error' },
    })
    await r.submit('gm')
    await flush()
    const [id] = [...r.pendingSends.keys()]
    expect(r.pendingSends.get(id).state).toBe('failed')
    r.retryPendingSend(id)
    await flush()
    expect(total(r.wire)).toBe('2/2/0')
  })

  test('youtube that did not confirm on a youtube-only send retries youtube alone', async () => {
    const r = rig({
      channel: { id: 'chan1', youtube: 'https://youtube.com/@chan1' },
      results: { youtube: 'send_failed' },
    })
    await r.submit('gm')
    await flush()
    const [id] = [...r.pendingSends.keys()]
    r.retryPendingSend(id)
    await flush()
    expect(total(r.wire)).toBe('0/0/2')
  })

  test('a leg that is no longer linked leaves nothing to send, and never falls back to twitch', async () => {
    const channel = { id: 'chan1', twitch: 'chan1', kick: 'chan1k', sendTargets: { twitch: true, kick: true } }
    const r = rig({ channel })
    await r.submit('gm')
    await flush()
    const [id] = [...r.pendingSends.keys()]
    r.confirmPending(id, 'twitch')
    r.timers[0].cb() // kick never confirmed
    delete channel.kick // and the kick link is gone before the retry
    r.retryPendingSend(id)
    await flush()
    expect(total(r.wire)).toBe('1/1/0')
  })

  test('the send button is a plain send: its click event is not a retry', async () => {
    const r = rig({
      channel: { id: 'chan1', twitch: 'chan1', kick: 'chan1k', sendTargets: { twitch: true, kick: true } },
    })
    r.input.value = 'gm'
    await r.sendMessage({ type: 'click', only: 'kick' })
    await flush()
    expect(total(r.wire)).toBe('1/1/0')
  })
})

describe('one leg refused while the other posted (C24)', () => {
  const merged = { id: 'chan1', twitch: 'chan1', kick: 'chan1k', sendTargets: { twitch: true, kick: true } }

  test('the refused leg stays on the line as its own failed send, the posted one does not', async () => {
    const r = rig({ channel: merged, results: { kick: 'send_failed' } })
    await r.submit('gm')
    await flush()
    const failed = [...r.pendingSends.values()].filter((e) => e.state === 'failed')
    expect(failed).toHaveLength(1)
    expect([...failed[0].awaiting]).toEqual(['kick'])
    expect(failed[0].merged).toBe(true)
    expect(failed[0].sendId).toBe('send-1')
  })

  test('the row says it, and no toast joins it (the settled quiet of a mirror leg)', async () => {
    const r = rig({ channel: merged, results: { kick: 'send_failed' } })
    const marks = []
    r.scope.injectSendMark = (e, reason) => {
      marks.push([e, reason])
      return 'm1'
    }
    await r.submit('gm')
    await flush()
    expect(marks).toHaveLength(1)
    expect(marks[0][1]).toBe('send_failed')
    expect(r.notices.filter((n) => n[0] === 'send-pending')).toEqual([])
  })

  test('one resend goes to that leg only, under the same send id: twitch never gets a second copy', async () => {
    const r = rig({ channel: merged, results: { kick: 'send_failed' } })
    await r.submit('gm')
    await flush()
    expect(total(r.wire)).toBe('1/1/0')
    r.scope.sendKickMessage = (_s, text) => {
      r.wire.kick.push(text)
      return Promise.resolve(true)
    }
    const id = [...r.pendingSends].find(([, e]) => e.state === 'failed')[0]
    r.retryPendingSend(id)
    await flush()
    expect(total(r.wire)).toBe('1/2/0')
    expect(r.tracked).toEqual(['send-1', 'send-1'])
  })

  test('twitch refused while kick posted works the same way', async () => {
    const r = rig({ channel: merged, results: { twitch: 'send_failed' } })
    await r.submit('gm')
    await flush()
    const failed = [...r.pendingSends.values()].filter((e) => e.state === 'failed')
    expect(failed.map((e) => [...e.awaiting])).toEqual([['twitch']])
  })

  test('both legs landing leaves no failed send', async () => {
    const r = rig({ channel: merged })
    await r.submit('gm')
    await flush()
    expect([...r.pendingSends.values()].filter((e) => e.state === 'failed')).toEqual([])
  })
})

describe('a leg signed out of its platform (quiet-unlinked-leg)', () => {
  const merged = { id: 'chan1', twitch: 'chan1', kick: 'chan1k', sendTargets: { twitch: true, kick: true } }
  const failedRows = (r) => [...r.pendingSends.values()].filter((e) => e.state === 'failed')
  const kickNotices = (r) => r.notices.filter((n) => n[0] === 'leg-unlinked-kick')

  test('kick signed out, 3 sends: one notice, zero failed rows, twitch posts all three', async () => {
    const r = rig({ channel: merged, results: { kick: 'kick_not_logged_in' } })
    const marks = []
    r.scope.injectSendMark = (_e, reason) => {
      marks.push(reason)
      return 'm'
    }
    for (const w of ['one', 'two', 'three']) {
      await r.submit(w)
      await flush()
    }
    expect(kickNotices(r)).toHaveLength(1)
    expect(failedRows(r)).toEqual([])
    expect(marks).toEqual([])
    expect(r.notices.filter((n) => n[0] === 'send-pending')).toEqual([])
    expect(total(r.wire)).toBe('3/1/0') // kick was only asked the first time, quietly skipped after
  })

  test('logging in to kick brings the leg back with no reload: the next send reaches kick', async () => {
    const r = rig({ channel: merged, results: { kick: 'kick_not_logged_in' } })
    await r.submit('one')
    await flush()
    await r.submit('two')
    await flush()
    expect(total(r.wire)).toBe('2/1/0')
    r.scope.safeSendMessage = async () => ({ loggedIn: true })
    r.scope.sendKickMessage = (_s, text) => {
      r.wire.kick.push(text)
      return Promise.resolve(true)
    }
    await r.submit('three')
    await flush()
    expect(total(r.wire)).toBe('3/2/0')
    expect(r.legsSkipFor(CHOSEN_TAB).has('kick')).toBe(false)
    expect(failedRows(r)).toEqual([])
  })

  test('Enter held down while a signed-out leg is probed is still one submit', async () => {
    const r = rig({ channel: merged, results: { kick: 'kick_not_logged_in' } })
    await r.submit('one')
    await flush()
    const first = r.submit('two')
    const repeat = r.sendMessage()
    const click = r.sendMessage({ type: 'click' })
    await Promise.all([first, repeat, click])
    await flush()
    expect(total(r.wire)).toBe('2/1/0')
  })

  test('a real refusal of the line still gets its failed row, every time', async () => {
    const r = rig({ channel: merged, results: { kick: 'send_failed' } })
    await r.submit('one')
    await flush()
    await r.submit('two')
    await flush()
    expect(failedRows(r)).toHaveLength(2)
    expect(kickNotices(r)).toEqual([])
    expect(total(r.wire)).toBe('2/2/0')
  })

  test('a retry of the kick leg is asked for, so it is not skipped', async () => {
    const r = rig({ channel: merged, results: { kick: 'kick_not_logged_in' } })
    await r.submit('one')
    await flush()
    expect(r.legsSkipFor(CHOSEN_TAB).has('kick')).toBe(true)
    r.input.value = 'one'
    await r.sendMessage({ only: new Set(['kick']), sendId: 'send-1' })
    await flush()
    expect(r.wire.kick).toHaveLength(2)
  })
})

describe('an untouched tab sends to ONE leg (12-06): the first one you can send on', () => {
  const untouched = { id: 'chan1', twitch: 'chan1', kick: 'chan1k' }
  const loggedIn = async () => ({ loggedIn: true })

  test('twitch + kick, nothing chosen: twitch only', async () => {
    const r = rig({ channel: { ...untouched } })
    r.scope.safeSendMessage = loggedIn
    r.scope.getTwitchAuthToken = () => 'tok'
    await r.submit('gm')
    await flush()
    expect(total(r.wire)).toBe('1/0/0')
  })

  test('twitch not logged in (asked before the first send): the line goes to kick, nothing said', async () => {
    const r = rig({ channel: { ...untouched } })
    r.scope.safeSendMessage = async (m) => (m.type === 'kick_session_status' ? { loggedIn: true } : { loggedIn: false })
    await r.submit('gm')
    await flush()
    expect(total(r.wire)).toBe('0/1/0')
    expect(r.notices.filter((n) => n[0].startsWith('leg-unlinked'))).toEqual([])
  })

  test('an ask that fails is not proof: the default leg stays twitch', async () => {
    const r = rig({ channel: { ...untouched } })
    r.scope.safeSendMessage = async () => null
    await r.submit('gm')
    await flush()
    expect(total(r.wire)).toBe('1/0/0')
  })

  test('the default leg answers "not logged in" on send: the same line goes to the next leg, once, no failed row', async () => {
    const r = rig({ channel: { ...untouched }, results: { twitch: 'auth_failed' } })
    r.scope.safeSendMessage = async () => null // the ask could not tell
    await r.submit('gm')
    await flush()
    expect(r.wire.twitch).toEqual(['gm'])
    expect(r.wire.kick).toEqual(['gm'])
    expect([...r.pendingSends.values()].filter((e) => e.state === 'failed')).toEqual([])
    expect(r.tracked).toEqual(['send-1', 'send-1']) // one send, both attempts under its id
    expect(r.input.value).toBe('') // the composer was left alone
    // and the next line skips twitch without asking again
    await r.submit('two')
    await flush()
    expect(r.wire.twitch).toEqual(['gm'])
    expect(r.wire.kick).toEqual(['gm', 'two'])
  })

  test('the handoff never loops: the next leg answers "not logged in" too, and that is a failed send', async () => {
    const r = rig({ channel: { ...untouched }, results: { twitch: 'auth_failed', kick: 'kick_not_logged_in' } })
    r.scope.safeSendMessage = async () => null
    await r.submit('gm')
    await flush()
    expect(total(r.wire)).toBe('1/1/0')
    expect([...r.pendingSends.values()].filter((e) => e.state === 'failed')).toHaveLength(1)
  })

  test('a CHOSEN leg that is not logged in is not handed off: it keeps its failed send', async () => {
    const r = rig({
      channel: { ...untouched, sendTargets: { twitch: true } },
      results: { twitch: 'auth_failed' },
    })
    await r.submit('gm')
    await flush()
    expect(total(r.wire)).toBe('1/0/0')
    expect([...r.pendingSends.values()].filter((e) => e.state === 'failed')).toHaveLength(1)
  })

  test('a reply goes where its line came from, in place of the default', async () => {
    const r = rig({ channel: { ...untouched } })
    r.scope.safeSendMessage = loggedIn
    r.scope.getTwitchAuthToken = () => 'tok'
    r.scope.replyState = { msgId: 'm1', user: 'bob', platform: 'kick' }
    await r.submit('gm')
    await flush()
    expect(total(r.wire)).toBe('0/1/0')
  })
})

describe('signed out of heatsync: the line ends with its emote ticket on every leg', () => {
  const N = 12345
  const SEL = encodeTicket(N) // " " + three variation selectors
  const all = {
    id: 'chan1',
    twitch: 'chan1',
    kick: 'chan1k',
    youtube: 'https://youtube.com/@chan1',
    sendTargets: { twitch: true, kick: true, youtube: true },
  }
  const picks = {
    okayga: {
      name: 'okayga',
      url: 'https://cdn.7tv.app/emote/01ABCDEFGHJKMNPQRSTVWXYZ01/2x.webp',
      provider: '7tv',
      id: '01ABCDEFGHJKMNPQRSTVWXYZ01',
    },
  }

  // signed out, a catalog pick in the line; the register answers `register`
  const rigOut = (register, channel = all, stored = {}) => {
    const calls = []
    const r = rig({ channel })
    r.scope.hsAuthToken = false
    // the share switch and the hello stamps are read from here at each send; `stored` is what the device holds
    r.scope.api = { storage: { local: { get: async () => ({ ...stored }), set: async () => {} } } }
    r.scope.runSlashCommandWithReceipt = async (_t, run) => run()
    r.scope.handleSlashCommand = () => false
    r.scope.lawShip = (text) => ({
      wire: { kick: text.replace('okayga', '[emote:7:okayga]') },
      refs: picks,
      picked: ['okayga'],
      used: [],
    })
    r.scope.lawStored = (refs) =>
      Object.fromEntries(Object.entries(refs).map(([k, v]) => [k, { p: v.provider, id: v.id }]))
    r.scope.safeSendMessage = async (m) => {
      calls.push(m)
      return m.type === 'api_fetch' ? await register(m) : { loggedIn: true }
    }
    return { r, calls, registers: () => calls.filter((m) => m.path === '/api/emote-tickets') }
  }
  const ok = async () => ({ ok: true, data: { id: ticketId(N) } })

  test('twitch, kick and youtube each end with the ticket; the picks were filed once, as {p,id}', async () => {
    const { r, registers } = rigOut(ok)
    await r.submit('gg okayga')
    await flush()
    expect(r.wire.twitch).toEqual([`gg okayga${SEL}`])
    expect(r.wire.kick).toEqual([`gg [emote:7:okayga]${SEL}`])
    expect(r.wire.youtube).toEqual([`gg okayga${SEL}`])
    expect(registers()).toHaveLength(1)
    expect(registers()[0]).toMatchObject({
      method: 'POST',
      auth: false,
      body: { refs: { okayga: { p: '7tv', id: '01ABCDEFGHJKMNPQRSTVWXYZ01' } } },
    })
  })

  test('share_emotes off: every leg leaves exactly as typed and heatsync is asked nothing', async () => {
    const { r, registers, calls } = rigOut(ok, all, { hs_share_emotes: false })
    await r.submit('gg okayga')
    await flush()
    expect(r.wire.twitch).toEqual(['gg okayga'])
    expect(r.wire.kick).toEqual(['gg [emote:7:okayga]'])
    expect(r.wire.youtube).toEqual(['gg okayga'])
    expect(registers()).toHaveLength(0)
    expect(calls.filter((m) => m.type === 'api_fetch')).toEqual([])
  })

  test('what is tracked and tagged stays clean: the echo and the origin match the words typed', async () => {
    const { r } = rigOut(ok)
    await r.submit('gg okayga')
    await flush()
    expect(r.tagged).toEqual([['gg okayga', 'send-1']])
  })

  test('/me: the ticket sits inside the wrapper; kick and youtube get the bare body with it', async () => {
    const { r } = rigOut(ok)
    await r.submit('/me waves okayga')
    await flush()
    expect(r.wire.twitch).toEqual([`\x01ACTION waves okayga${SEL}\x01`])
    expect(r.wire.kick[0].endsWith(SEL)).toBe(true)
    expect(r.wire.youtube).toEqual([`waves okayga${SEL}`])
  })

  test('youtube only gets it when the line leaves room under its 200 (7 units)', async () => {
    const { r } = rigOut(ok)
    const fits = `${'a'.repeat(192)} okayga`.slice(0, 200 - 7) // exactly room
    await r.submit(`${fits.slice(0, -6)}okayga`)
    await flush()
    expect(r.wire.youtube[0].endsWith(SEL)).toBe(true)
    const { r: r2 } = rigOut(ok)
    await r2.submit(`${'b'.repeat(190)} okayga`) // 197 chars: no room for 7 more
    await flush()
    expect(r2.wire.youtube[0].endsWith(SEL)).toBe(false)
    expect(r2.wire.twitch[0].endsWith(SEL)).toBe(true) // twitch and kick have 500
  })

  test('a line over twitch and kick caps with the ticket goes plain on those', async () => {
    const { r } = rigOut(ok, { ...all, youtube: undefined, sendTargets: { twitch: true, kick: true } })
    await r.submit('c'.repeat(499)) // twitch: 499 + 7 units > 500; kick: 499 graphemes + the ticket's space = 500, fits
    await flush()
    expect(r.wire.twitch[0].endsWith(SEL)).toBe(false)
    expect(r.wire.kick[0].endsWith(SEL)).toBe(true)
    const { r: r2 } = rigOut(ok, { ...all, youtube: undefined, sendTargets: { twitch: true, kick: true } })
    await r2.submit('c'.repeat(500)) // kick: 500 graphemes + the space = 501 > 500
    await flush()
    expect(r2.wire.twitch[0].endsWith(SEL)).toBe(false)
    expect(r2.wire.kick[0].endsWith(SEL)).toBe(false)
  })

  test('the register answers no (429, 5xx, a stranger), or takes too long: every leg goes out plain, nothing lost', async () => {
    for (const answer of [
      async () => ({ ok: false, status: 429, error: 'rate' }),
      async () => ({ ok: false, status: 500, error: '500' }),
      async () => ({ ok: true, data: { id: 'not a ticket!' } }),
      async () => {
        throw new Error('worker gone')
      },
    ]) {
      const { r } = rigOut(answer)
      await r.submit('gg okayga')
      await flush()
      expect(total(r.wire)).toBe('1/1/1')
      expect(r.wire.twitch).toEqual(['gg okayga'])
      expect(r.wire.kick).toEqual(['gg [emote:7:okayga]'])
    }
    const slow = rigOut(() => new Promise(() => {}))
    slow.r.scope.setTimeout = (fn) => {
      fn() // the 800ms cap, reached
      return 1
    }
    await slow.r.submit('gg okayga')
    await flush()
    expect(slow.r.wire.twitch).toEqual(['gg okayga'])
  })

  test('the composer is clear before the register is asked: Enter again sends nothing more', async () => {
    let release
    const { r, registers } = rigOut(
      () => new Promise((res) => (release = () => res({ ok: true, data: { id: ticketId(N) } }))),
    )
    const first = r.submit('gg okayga')
    await flush()
    expect(r.input.value).toBe('')
    await r.sendMessage() // Enter again: the box is empty
    release()
    await first
    await flush()
    expect(registers()).toHaveLength(1)
    expect(total(r.wire)).toBe('1/1/1')
  })

  test('signed in: no register, no ticket, the line goes as before', async () => {
    const { r, calls } = rigOut(ok)
    r.scope.hsAuthToken = true
    await r.submit('gg okayga')
    await flush()
    expect(calls.filter((m) => m.type === 'api_fetch')).toEqual([])
    expect(r.wire.twitch).toEqual(['gg okayga'])
  })

  test('login not read yet (null) is not signed out: no ticket', async () => {
    const { r, calls } = rigOut(ok)
    r.scope.hsAuthToken = null
    await r.submit('gg okayga')
    await flush()
    expect(calls.filter((m) => m.type === 'api_fetch')).toEqual([])
    expect(r.wire.twitch).toEqual(['gg okayga'])
  })

  test('a line with no picks and a hello already said today files nothing and carries no ticket', async () => {
    const { r, calls } = rigOut(ok)
    r.scope.lawShip = (text) => ({ wire: { kick: text }, refs: undefined })
    const day = new Date().toISOString().slice(0, 10)
    const stamp = { 'twitch:': day, 'kick:': day, 'youtube:': day }
    r.scope.api = { storage: { local: { get: async () => ({ hs_hello_day: stamp }), set: async () => {} } } }
    await r.submit('just words')
    await flush()
    expect(calls.filter((m) => m.type === 'api_fetch')).toEqual([])
    expect(r.wire.twitch).toEqual(['just words'])
  })

  test('the handoff to the next leg keeps the line and its ticket', async () => {
    const out = rigOut(ok, { id: 'chan1', twitch: 'chan1', kick: 'chan1k' })
    out.r.scope.safeSendMessage = async (m) => (m.type === 'api_fetch' ? ok() : null)
    out.r.scope.sendIrcMessage = (_c, text) => {
      out.r.wire.twitch.push(text)
      return Promise.resolve('auth_failed')
    }
    await out.r.submit('gg okayga')
    await flush()
    expect(out.r.wire.twitch).toEqual([`gg okayga${SEL}`])
    expect(out.r.wire.kick).toEqual([`gg [emote:7:okayga]${SEL}`]) // the pick came with the line, the ticket was not asked twice
  })

  test('autoAddInputEmotes is skipped signed out (no "log in to add emotes" toast per pick), and not signed in', () => {
    const src = INPUT.slice(
      INPUT.indexOf('function autoAddInputEmotes('),
      INPUT.indexOf('function autoAddInputEmotes(') + 400,
    )
    expect(src).toContain("typeof hsAuthToken !== 'undefined' && hsAuthToken === false")
  })
})

describe("the ticket survives kick's INVALID_EMOTE resend", () => {
  const KICK_SRC = [
    between(KICK, 'const KICK_FATAL_SEND_ERRORS', '// Exceeds the relay POST'),
    between(KICK, 'const KICK_SEND_TIMEOUT_MS', 'async function resolveKickChannelId'),
    between(KICK, 'function _kickSendOnce', '// ─── Kick chat modes'),
  ].join('\n')
  test('the tokens go back to words, the ticket stays on the end', async () => {
    const posts = []
    const answers = [{ ok: false, status: 400, code: 'invalid_emote', error: 'bad emote' }, { ok: true }]
    const scope = {
      safeSendMessage: (m) => {
        posts.push(m.content)
        return Promise.resolve(answers[posts.length - 1])
      },
      kickChannelIdCache: new Map([['chan', 99]]),
      resolveKickChannelId: async () => 99,
      log: () => {},
      _unkickEmotes: new Function(`${fn(INPUT, '_unkickEmotes')}\nreturn _unkickEmotes`)(),
      setTimeout: (cb, ms) => (ms < 5000 ? setImmediate(cb) : 0),
      clearTimeout: () => {},
    }
    const { sendKickMessage } = new Function('scope', `with (scope) { ${KICK_SRC}\nreturn { sendKickMessage } }`)(scope)
    const wired = withTicket('gg [emote:7:okayga]', 12345)
    expect(await sendKickMessage('chan', wired, null, '', 'gg okayga')).toBe(true)
    expect(posts).toEqual([wired, withTicket('gg okayga', 12345)])
  })
})

describe('a twitch line queued for the reconnect', () => {
  test('a retry replaces the queued copy, so the socket coming back posts it once', async () => {
    const r = rig({ channel: { id: 'chan1', twitch: 'chan1' } })
    const q = r.scope.authState.sendQueue
    // what sendIrcMessage does with the socket down: queue it, answer 'queued'
    r.scope.sendIrcMessage = (ch, text) => {
      r.wire.twitch.push(text)
      q.push({ channel: ch, text })
      return Promise.resolve('queued')
    }
    await r.submit('gm')
    await flush()
    const [id] = [...r.pendingSends.keys()]
    expect(q).toHaveLength(1)
    r.retryPendingSend(id)
    await flush()
    expect(r.wire.twitch).toEqual(['gm', 'gm']) // handed to the socket twice...
    expect(q).toHaveLength(1) // ...but one copy is waiting to post
  })
})

describe('a send written off that lands anyway', () => {
  const failTwitch = async () => {
    const r = rig({
      channel: { id: 'chan1', twitch: 'chan1' },
      results: { twitch: 'queued' },
      self: { twitch: ['me'] },
    })
    await r.submit('gm')
    await flush()
    const [id] = [...r.pendingSends.keys()]
    return { r, id }
  }

  test('its echo retires the retry notice: the button would send it a second time', async () => {
    const { r, id } = await failTwitch()
    expect(r.pendingSends.get(id).state).toBe('failed')
    const found = r.findPendingByEchoText('gm', { user: 'me', text: 'gm' }, 'twitch')
    expect(found).toBe(id)
    r.confirmPending(found, 'twitch')
    expect(r.pendingSends.has(id)).toBe(false)
    expect(r.dismissed).toContain(`send-pending:${id}`)
  })

  test("somebody else's identical words retire nothing", async () => {
    const { r, id } = await failTwitch()
    expect(r.findPendingByEchoText('gm', { user: 'rando', text: 'gm' }, 'twitch')).toBe(null)
    expect(r.pendingSends.get(id).state).toBe('failed')
  })

  test('a send still waiting for its echo is matched before a written-off one of the same words', async () => {
    const r = rig({ channel: { id: 'chan1', twitch: 'chan1' }, self: { twitch: ['me'] } })
    r.scope.sendIrcMessage = () => Promise.resolve('queued')
    await r.submit('gm')
    await flush()
    const [old] = [...r.pendingSends.keys()]
    r.scope.sendIrcMessage = () => Promise.resolve(true)
    await r.submit('gm')
    await flush()
    const fresh = [...r.pendingSends.keys()].find((k) => k !== old)
    expect(r.pendingSends.get(old).state).toBe('failed')
    expect(r.findPendingByEchoText('gm', { user: 'me', text: 'gm' }, 'twitch')).toBe(fresh)
  })
})

describe("kick's own retry never posts a second copy of a line that may be in chat", () => {
  const KICK_SRC = [
    between(KICK, 'const KICK_FATAL_SEND_ERRORS', '// Exceeds the relay POST'),
    between(KICK, 'const KICK_SEND_TIMEOUT_MS', 'async function resolveKickChannelId'),
    between(KICK, 'function _kickSendOnce', '// ─── Kick chat modes'),
  ].join('\n')
  const kick = (answers) => {
    const posts = []
    const scope = {
      safeSendMessage: (m) => {
        posts.push(m.content)
        const a = answers[Math.min(posts.length - 1, answers.length - 1)]
        return a instanceof Error ? Promise.reject(a) : Promise.resolve(a)
      },
      kickChannelIdCache: new Map([['chan', 99]]),
      resolveKickChannelId: async () => 99,
      log: () => {},
      _unkickEmotes: (s) => s,
      // the backoff is the point of nothing here: run it at once
      setTimeout: (cb, ms) => (ms < 5000 ? setImmediate(cb) : 0),
      clearTimeout: () => {},
    }
    const { sendKickMessage } = new Function('scope', `with (scope) { ${KICK_SRC}\nreturn { sendKickMessage } }`)(scope)
    return { send: () => sendKickMessage('chan', 'gm'), posts }
  }

  test('a 502 may have posted: one post, answered as unconfirmed', async () => {
    const k = kick([{ ok: false, error: 'kick server error (502)', status: 502 }])
    expect(await k.send()).toBe('kick_unconfirmed')
    expect(k.posts).toHaveLength(1)
  })

  test('a worker that answered nothing may have posted too', async () => {
    const k = kick([null])
    expect(await k.send()).toBe('kick_unconfirmed')
    expect(k.posts).toHaveLength(1)
    const port = kick([new Error('The message port closed before a response was received.')])
    expect(await port.send()).toBe('kick_unconfirmed')
    expect(port.posts).toHaveLength(1)
  })

  test('a refusal never posted, so asking again cannot double it', async () => {
    const k = kick([{ ok: false, error: 'you are banned from this channel', status: 403 }])
    expect(await k.send()).toBe('you are banned from this channel')
    expect(k.posts).toHaveLength(3)
  })

  test('a post whose fetch threw may have reached kick: told as it is, never posted again', async () => {
    const k = kick([{ ok: false, error: 'Failed to fetch' }, { ok: true }])
    expect(await k.send()).toBe('Failed to fetch')
    expect(k.posts).toHaveLength(1)
  })

  test('rate-limited is a refusal that did not post: tried again, three posts at most', async () => {
    const k = kick([{ ok: false, error: 'kick rate limited — wait a moment', status: 429 }])
    expect(await k.send()).toBe('kick rate limited — wait a moment')
    expect(k.posts).toHaveLength(3)
  })

  test('a timeout still stops at one', async () => {
    const k = kick([{ ok: false, error: 'timeout' }])
    expect(await k.send()).toBe('kick_unconfirmed')
    expect(k.posts).toHaveLength(1)
  })
})

describe('the twitch reconnect queue', () => {
  const DRAIN = between(AUTH, '// One drain at a time.', 'async function sendIrcMessage')
  test('two drains at once send each queued line once, in order', async () => {
    const frames = []
    const authState = {
      ws: { readyState: 1, send: (f) => frames.push(f) },
      ready: true,
      joined: new Set(),
      sendQueue: [
        { channel: 'chan', text: 'one' },
        { channel: 'chan', text: 'two' },
        { channel: 'chan', text: 'three' },
      ],
    }
    const scope = {
      authState,
      WebSocket: { OPEN: 1 },
      authIrcAlive: () => true,
      // the join takes a moment: both drains peek the head before either has shifted it
      joinChannel: async (c) => {
        await new Promise((r) => setImmediate(r))
        authState.joined.add(c)
        return true
      },
      twitchWireText: (_c, t) => t,
      lastWireByChannel: new Map(),
      log: () => {},
    }
    const { drainSendQueue } = new Function('scope', `with (scope) { ${DRAIN}\nreturn { drainSendQueue } }`)(scope)
    await Promise.all([drainSendQueue(), drainSendQueue()])
    expect(frames).toEqual(['PRIVMSG #chan :one\r\n', 'PRIVMSG #chan :two\r\n', 'PRIVMSG #chan :three\r\n'])
    expect(authState.sendQueue).toEqual([])
  })
})

describe('Enter', () => {
  const KEYDOWN = fn(INPUT, 'handleInputKeydown')
  const press = (ev) => {
    let sends = 0
    const scope = {
      handleInputKeydownInner: (e) => {
        if (e.key === 'Enter' && !e.shiftKey) sends++
      },
      sendMessage: () => sends++,
      log: () => {},
    }
    const { handleInputKeydown } = new Function('scope', `with (scope) { ${KEYDOWN}\nreturn { handleInputKeydown } }`)(
      scope,
    )
    handleInputKeydown({
      target: {},
      isTrusted: true,
      stopPropagation() {},
      preventDefault() {},
      shiftKey: false,
      ...ev,
    })
    return sends
  }
  test('Enter sends', () => expect(press({ key: 'Enter' })).toBe(1))
  // the registration is the seam: what the composer's keydown / the send button's click run before the handler
  const wired = (re) => {
    const m = re.exec(INPUT)
    expect(m).not.toBeNull()
    return m[1]
  }
  test('an Enter a page script dispatched is not a send, a real one is', () => {
    let sends = 0
    const gate = new Function(
      'handleInputKeydown',
      `return ${wired(/input\.addEventListener\('keydown', (\(e\) => [^\n]*?)\) \/\//)}`,
    )
    const onKeydown = gate((e) => e.key === 'Enter' && sends++)
    onKeydown({ key: 'Enter', isTrusted: false })
    onKeydown({ key: 'Enter' })
    expect(sends).toBe(0)
    onKeydown({ key: 'Enter', isTrusted: true })
    expect(sends).toBe(1)
  })
  test('the send button sends on a real press, not on a click a page script made', () => {
    let sends = 0
    const onClick = new Function(
      'sendMessage',
      `return ${wired(/sendBtn\?\.addEventListener\('click', (\(e\) => [^\n]*?)\) \/\//)}`,
    )(() => sends++)
    onClick({ isTrusted: false })
    onClick({})
    expect(sends).toBe(0)
    onClick({ isTrusted: true })
    expect(sends).toBe(1)
  })
  test('Enter that commits an IME candidate is not a send', () => {
    expect(press({ key: 'Enter', isComposing: true })).toBe(0)
    expect(press({ key: 'Enter', keyCode: 229 })).toBe(0)
  })
})

describe('a retry goes to the exact channel that failed', () => {
  const tab = (over = {}) => ({
    id: 'chan1',
    twitch: 'chan1',
    kick: '',
    youtube: '',
    more: [{ twitch: 'sidea' }, { kick: 'sideb' }],
    ...over,
  })

  test('the tab sends somewhere else by the time you retry: the line still goes back to where it failed', async () => {
    const channel = tab({ sendTargets: { twitch: true, 'twitch:sidea': false } })
    const r = rig({ channel, self: { twitch: ['me'] } })
    await r.submit('gm')
    await flush()
    const [id] = [...r.pendingSends.keys()]
    r.timers[0].cb() // no echo from chan1
    expect(r.pendingSends.get(id).legs).toEqual([{ id: 'twitch', platform: 'twitch', channel: 'chan1' }])
    channel.sendTargets = { twitch: false, 'twitch:sidea': true } // the strip now points at the side channel
    r.retryPendingSend(id)
    await flush()
    expect(r.to).toEqual([
      ['twitch', 'chan1'],
      ['twitch', 'chan1'],
    ])
  })

  test('an extra channel that refused the line is retried alone, on that channel', async () => {
    const channel = tab({ sendTargets: { twitch: true, 'twitch:sidea': true } })
    const r = rig({ channel, results: { by: { sidea: 'send_failed' } } })
    await r.submit('both')
    await flush()
    expect(r.to.map((x) => x[1]).sort()).toEqual(['chan1', 'sidea'])
    const failed = [...r.pendingSends.values()].filter((e) => e.state === 'failed')
    expect(failed.map((e) => [e.channel, e.legs])).toEqual([
      ['sidea', [{ id: 'twitch:sidea', platform: 'twitch', channel: 'sidea' }]],
    ])
    r.to.length = 0
    r.retryPendingSend(failed[0].synthId)
    await flush()
    expect(r.to).toEqual([['twitch', 'sidea']]) // never chan1 again, never wherever the tab points now
    expect(r.tracked.at(-1)).toBe(r.tracked[0]) // under the same send
  })

  test('an extra kick channel that refused the line is retried on that kick channel', async () => {
    const channel = tab({ kick: 'chan1k', sendTargets: { kick: true, 'kick:sideb': true, twitch: false } })
    const r = rig({ channel, results: { by: { sideb: 'send_failed' } } })
    await r.submit('both')
    await flush()
    const failed = [...r.pendingSends.values()].find((e) => e.state === 'failed')
    expect(failed.legs).toEqual([{ id: 'kick:sideb', platform: 'kick', channel: 'sideb' }])
    r.to.length = 0
    r.retryPendingSend(failed.synthId)
    await flush()
    expect(r.to).toEqual([['kick', 'sideb']])
  })

  test('a channel that has left the tab is not replaced by another: nothing goes, and it says so', async () => {
    const channel = tab({ sendTargets: { twitch: true, 'twitch:sidea': true } })
    const r = rig({ channel, results: { by: { sidea: 'send_failed' } } })
    await r.submit('both')
    await flush()
    const failed = [...r.pendingSends.values()].find((e) => e.state === 'failed')
    channel.more = [{ kick: 'sideb' }] // sidea was removed from the tab
    r.to.length = 0
    r.retryPendingSend(failed.synthId)
    await flush()
    expect(r.to).toEqual([])
    expect(r.toasts.some((m) => String(m).startsWith('mc_send_leg_failed'))).toBe(true)
  })

  test('the same words said in the other channel are not the echo of the one that failed', async () => {
    const channel = tab({ sendTargets: { twitch: true, 'twitch:sidea': false } })
    const r = rig({ channel, self: { twitch: ['me'] } })
    await r.submit('hello there')
    await flush()
    const echo = (channel) => ({ text: 'hello there', user: 'me', channel })
    expect(r.findPendingByEchoText('hello there', echo('sidea'), 'twitch')).toBeNull()
    expect(r.findPendingByEchoText('hello there', echo('chan1'), 'twitch')).toBe([...r.pendingSends.keys()][0])
  })

  test('a tab with no extra channels keeps no legs: its retry is as it always was', async () => {
    const r = rig({ channel: { id: 'chan1', twitch: 'chan1', sendTargets: { twitch: true } } })
    await r.submit('gm')
    await flush()
    expect([...r.pendingSends.values()][0].legs).toBeNull()
  })
})
