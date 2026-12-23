/**
 * A reply to a line of a platform you cannot send on is not lost on it (12-09, a tester signed out of kick answering
 * a kick line: "kick not logged in", the reply went nowhere). It goes where the tab sends anyway, as a plain line that
 * opens with the author's @name, and a toast says where it went and why. Runs the real send-targets.js and
 * leg-unlinked.js; sendMessage is carved out of input.js (as send-waits-for-emote-add does) against stubbed globals.
 * The rule itself is shared/send-targets.vectors.json (send-targets-vectors.test.js).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ml = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const HELPERS = `${ml('send-targets.js')}\n${ml('leg-unlinked.js')}`
const INPUT = ml('input.js')
const from = INPUT.indexOf('async function sendQuoteThread(')
const to = INPUT.indexOf('// The exact live video id', from)
if (from === -1 || to === -1) throw new Error('carve markers not found in input.js')
const SRC = INPUT.slice(from, to)

const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve()
}

const KICK_ROW = { msgId: 'k-1', user: 'mellen', platform: 'kick' }
const TWITCH_ROW = { msgId: 't-1', user: 'mellen', platform: 'twitch' }

/**
 * @param {{channel?: object, kick?: 'out'|'in'|'unknown', kickAnswer?: any, twitchIn?: boolean}} o
 *   kick: what the login probe says about kick; kickAnswer: what a send to kick answers
 */
function rig(o = {}) {
  const calls = { irc: [], kick: [], toasts: [], notifs: [] }
  const input = { value: '', style: {}, focus() {} }
  const channel = o.channel || { id: 'c1', twitch: 'streamer', kick: 'streamerk' }
  const kickState = o.kick || 'out'
  const scope = {
    input,
    document: { getElementById: (id) => (id === 'hs-mc-input' ? input : null) },
    window: {},
    quoteState: null,
    getInputText: () => input.value,
    convertEmojiShortcodes: (s) => s,
    autoAddInputEmotes: () => null,
    currentTab: channel.id,
    tabAcceptsInput: () => true,
    config: { channels: [channel] },
    getLiveChannel: () => null,
    hostPlatform: 'twitch',
    // the login probes of leg-unlinked.js
    safeSendMessage: async (m) => {
      if (m?.type === 'kick_session_status' && kickState !== 'unknown') return { loggedIn: kickState === 'in' }
      if (m?.type === 'twitch_auth_status' && o.twitchIn === false) return { loggedIn: false }
      return undefined
    },
    getTwitchAuthToken: () => (o.twitchIn === false ? '' : 'tok'),
    getTwitchLoginAsync: async () => ({ loggedIn: o.twitchIn !== false }),
    hsSignedOutKnown: () => false,
    signedOutTicket: async () => null,
    ticketedWire: (w) => w,
    currentYoutubeVideoId: () => '',
    warnUnlinkedOwnEmotes: () => {},
    flashInputError: () => {},
    showToast: (text, kind) => calls.toasts.push([text, kind]),
    t: (k, args) => (args ? `${k}:${args.join('|')}` : k),
    registerPendingSend: () => 'synth',
    trackSentMessage: () => {},
    hsNewSendId: () => 'send-1',
    hsTagTwitchSend: () => {},
    hsPendingRefsSend: () => {},
    lawShip: (text) => ({ wire: { kick: text }, refs: undefined, used: [], chosen: [] }),
    lawNoteSent: () => {},
    lawStored: (refs) => refs,
    lawYtKey: () => '',
    endComposerPicks: () => {},
    hsSentHistoryRecord: (text) => calls.history?.push(text),
    clearReplyState: () => {
      scope.replyState = null
    },
    rememberOwnReply: () => {},
    hsUserCmdSend: () => null, // none of your own commands in this rig
    runSlashCommandWithReceipt: async () => false,
    handleSlashCommand: () => false,
    wysiwygEnabled: false,
    pendingMessage: '',
    updateCharCount: () => {},
    settleComposerAfterSend: () => {},
    chatLockFor: () => null,
    chatLockHeld: () => null,
    chatLockHoldsSend: () => false,
    chatLockLabel: () => '',
    getTwitchAuthTokenAsync: async () => ({ token: 'tok', username: 'me' }),
    authState: { ws: { readyState: 1 }, ready: true, sendQueue: [] },
    log: () => {},
    irc: null,
    kickChat: {
      channels: new Map([
        ['streamerk', { getAll: () => [{ id: 'k-1', text: 'first message wasnt Hmm', user: 'mellen', userId: '42' }] }],
      ]),
    },
    sendIrcMessage: (channel, text, _tok, replyId) => {
      calls.irc.push({ channel, text, replyId })
      return Promise.resolve(true)
    },
    sendKickMessage: (slug, text, reply) => {
      calls.kick.push({ slug, text, reply })
      return Promise.resolve(o.kickAnswer ?? true)
    },
    markPendingFailed: (_id, why) => calls.failed?.push(why),
    markLegFailed: () => {},
    confirmPending: () => {},
    updateInputPlaceholder: () => {},
    updateSendStrip: () => {},
    HsNotifs: { emit: (type) => calls.notifs.push(type) },
    setTimeout: () => {},
    replyState: null,
  }
  calls.history = []
  calls.failed = []
  const run = new Function('scope', `with (scope) { ${HELPERS}\n${SRC}\nreturn { sendMessage, unlinkedLegs } }`)(scope)
  const send = async (text, reply) => {
    scope.replyState = reply ? { ...reply } : null
    input.value = text
    await run.sendMessage()
    await flush()
  }
  return { send, calls, scope, input, ...run }
}

describe('a reply to a kick line while you are signed out of kick', () => {
  test('goes to twitch as a plain line that @mentions the author, and says where and why', async () => {
    const r = rig({ kick: 'out' })
    await r.send('first message wasnt Hmm', KICK_ROW)
    expect(r.calls.kick).toEqual([])
    expect(r.calls.irc).toEqual([{ channel: 'streamer', text: '@mellen first message wasnt Hmm', replyId: null }])
    expect(r.calls.toasts).toEqual([['mc_send_skipped:twitch|kick', 'info']])
    expect(r.calls.failed).toEqual([])
  })

  test('a /me reply keeps its action and takes the @name inside it', async () => {
    const r = rig({ kick: 'out' })
    await r.send('/me waves', KICK_ROW)
    expect(r.calls.irc.map((c) => c.text)).toEqual(['\x01ACTION @mellen waves\x01'])
  })

  test('the sent-lines history keeps what was typed, not the @name', async () => {
    const r = rig({ kick: 'out' })
    await r.send('gg', KICK_ROW)
    expect(r.calls.history).toEqual(['gg'])
  })

  test('a name already typed is not doubled', async () => {
    const r = rig({ kick: 'out' })
    await r.send('@Mellen gg', KICK_ROW)
    expect(r.calls.irc.map((c) => c.text)).toEqual(['@Mellen gg'])
  })

  test('a tab with a chosen set keeps it: the answered kick is not added, a leg turned off stays off', async () => {
    const r = rig({
      channel: { id: 'c1', twitch: 'streamer', kick: 'streamerk', sendTargets: { twitch: true, kick: false } },
    })
    await r.send('gg', KICK_ROW)
    expect(r.calls.kick).toEqual([])
    expect(r.calls.irc.map((c) => c.text)).toEqual(['@mellen gg'])
  })

  test('nothing else to send on (a kick-only tab): the reply stays on kick and the send says how to sign in', async () => {
    const r = rig({ channel: { id: 'c1', kick: 'streamerk' }, kick: 'out', kickAnswer: 'kick_not_logged_in' })
    await r.send('gg', KICK_ROW)
    expect(r.calls.irc).toEqual([])
    expect(r.calls.kick.length).toBe(1)
    expect(r.calls.toasts).toEqual([])
    expect(r.calls.failed).toEqual(['kick_not_logged_in'])
  })

  test('signed out of twitch too: nothing can carry it, so it stays a kick reply and fails loud', async () => {
    const r = rig({ kick: 'out', twitchIn: false, kickAnswer: 'kick_not_logged_in' })
    await r.send('gg', KICK_ROW)
    expect(r.calls.kick.length).toBe(1)
    expect(r.calls.kick[0].reply?.id).toBe('k-1')
  })
})

describe('a reply to a kick line while you are logged into kick', () => {
  test('is a native kick reply, exactly as before: no @name, no toast, twitch not touched', async () => {
    const r = rig({ kick: 'in' })
    await r.send('gg', KICK_ROW)
    expect(r.calls.irc).toEqual([])
    expect(r.calls.kick).toEqual([
      {
        slug: 'streamerk',
        text: 'gg',
        reply: { id: 'k-1', content: 'first message wasnt Hmm', senderId: '42', senderUsername: 'mellen' },
      },
    ])
    expect(r.calls.toasts).toEqual([])
  })

  test('with the login unknown it still tries kick (the heuristic never guesses a reply away)', async () => {
    const r = rig({ kick: 'unknown' })
    await r.send('gg', KICK_ROW)
    expect(r.calls.kick.length).toBe(1)
    expect(r.calls.irc).toEqual([])
  })
})

describe('kick answers "not logged in" to a reply nobody knew was unlinked', () => {
  test('the same line goes to twitch once, as a plain line with the @name, and says so', async () => {
    const r = rig({ kick: 'unknown', kickAnswer: 'kick_not_logged_in' })
    await r.send('gg', KICK_ROW)
    expect(r.calls.kick.length).toBe(1)
    expect(r.calls.irc).toEqual([{ channel: 'streamer', text: '@mellen gg', replyId: null }])
    expect(r.calls.toasts).toEqual([['mc_send_skipped:twitch|kick', 'info']])
    expect(r.calls.failed).toEqual([])
    // and kick is skipped from now on: the next reply does not try it again
    await r.send('again', KICK_ROW)
    expect(r.calls.kick.length).toBe(1)
    expect(r.calls.irc.map((c) => c.text)).toEqual(['@mellen gg', '@mellen again'])
  })

  test('a chosen set is never handed off: a leg you turned off gets nothing', async () => {
    const r = rig({
      channel: { id: 'c1', twitch: 'streamer', kick: 'streamerk', sendTargets: { kick: true } },
      kick: 'unknown',
      kickAnswer: 'kick_not_logged_in',
    })
    await r.send('gg', KICK_ROW)
    expect(r.calls.irc).toEqual([])
    expect(r.calls.failed).toEqual(['kick_not_logged_in'])
  })
})

describe('a reply to a twitch line is untouched', () => {
  test('goes to twitch with its reply id, whether kick is signed out or not', async () => {
    for (const kick of ['out', 'in']) {
      const r = rig({ kick })
      await r.send('gg', TWITCH_ROW)
      expect(r.calls.irc).toEqual([{ channel: 'streamer', text: 'gg', replyId: 't-1' }])
      expect(r.calls.kick).toEqual([])
      expect(r.calls.toasts).toEqual([])
    }
  })
})

describe('the pieces', () => {
  const m = new Function(
    'log',
    `${HELPERS}\nreturn { replyMentionText, replyAsideLeg, sendLegsOf, nextHandoffLeg, legsToAsk, noteLegUnlinked }`,
  )(() => {})
  const TK = { twitch: true, kick: true }

  test('the @name opens a line, once, inside an action, and never past the cap', () => {
    expect(m.replyMentionText('gg', 'bob', TK)).toBe('@bob gg')
    expect(m.replyMentionText('gg', '@bob', TK)).toBe('@bob gg')
    expect(m.replyMentionText('@BOB gg', 'bob', TK)).toBe('@BOB gg')
    expect(m.replyMentionText('/me waves', 'bob', TK)).toBe('/me @bob waves')
    expect(m.replyMentionText('gg', '', TK)).toBe('gg')
    const long = 'x'.repeat(498)
    expect(m.replyMentionText(long, 'bob', TK)).toBe(long)
    expect(m.replyMentionText('x'.repeat(190), 'bob', { twitch: true, youtube: true })).toBe(
      'x'.repeat(190).replace(/^/, '@bob '),
    )
    expect(m.replyMentionText('x'.repeat(197), 'bob', { twitch: true, youtube: true })).toBe('x'.repeat(197))
  })

  test('the answered platform is aside only when it is joined and the send does not reach it', () => {
    const joined = { twitch: true, kick: true }
    expect(m.replyAsideLeg({ twitch: true, kick: false }, joined, 'kick')).toBe('kick')
    expect(m.replyAsideLeg({ twitch: true, kick: true }, joined, 'kick')).toBe('')
    expect(m.replyAsideLeg({ twitch: true, kick: false }, joined, 'youtube')).toBe('')
    expect(m.replyAsideLeg({ twitch: true, kick: false }, joined, '')).toBe('')
  })

  test('the handoff leg is the one the tab would send to without the failed one: live first', () => {
    const j = { twitch: true, kick: true, youtube: true }
    expect(m.nextHandoffLeg(j, 'kick', true)).toBe('twitch')
    expect(m.nextHandoffLeg(j, 'kick', true, new Set(['youtube']))).toBe('youtube')
    expect(m.nextHandoffLeg(j, 'kick', false, new Set(['youtube']))).toBe('twitch')
    expect(m.nextHandoffLeg({ kick: true }, 'kick', true)).toBeUndefined()
  })

  test('a reply leg is asked about even on a tab with a chosen set', () => {
    const j = { twitch: true, kick: true }
    expect(m.legsToAsk({ sendTargets: { twitch: true } }, j, 'kick')).toEqual(['kick'])
    expect(m.legsToAsk({ sendTargets: { twitch: true } }, j, '')).toEqual([])
    expect(m.legsToAsk({}, j, '')).toEqual(['twitch', 'kick'])
    expect(m.legsToAsk({}, { kick: true }, 'kick')).toEqual([])
  })

  test('sendLegsOf: a reply to a signed-out kick steps aside, a proven one does not', () => {
    const ch = { twitch: 'a', kick: 'b' }
    expect(m.sendLegsOf(ch, 'kick')).toMatchObject({ twitch: false, kick: true }) // login unknown, never guessed away
    m.noteLegUnlinked('kick', 'tab', () => {})
    expect(m.sendLegsOf(ch, 'kick')).toMatchObject({ twitch: true, kick: false })
    expect(m.sendLegsOf({ ...ch, sendTargets: { twitch: true } }, 'kick')).toMatchObject({ twitch: true, kick: false })
    expect(m.sendLegsOf({ ...ch, sendTargets: { kick: true } }, 'kick')).toMatchObject({ twitch: false, kick: true })
  })
})
