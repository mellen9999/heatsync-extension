/**
 * C16: a line you sent that did not land leaves a mark in the chat, like the site's rails:
 * refused = red, unconfirmed (no echo in time, it may have posted) = yellow. A line that posts is
 * just its echo, so there is no third mark. Runs the real send-mark.js on a happy-dom page with a
 * fake irc client; the wiring into the send tracker is read from input.js / main-messages.js.
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { t } from './en-t.js'

const ml = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const MARK = ml('send-mark.js')

let win
let heard
let removed
let irc
let kickBuf
let api
let pending
let retried
let ytBuf
let ytCommitted

beforeEach(() => {
  win = new Window()
  heard = []
  removed = []
  pending = new Map()
  retried = []
  ytBuf = new Map()
  ytCommitted = []
  const store = []
  irc = {
    channels: new Map([['chan', {}]]),
    _handleMsg: (m) => {
      heard.push(m)
      store.push(m)
    },
    getMessages: () => store,
  }
  kickBuf = []
  kickBuf.getAll = () => kickBuf
  const kickChat = { channels: new Map([['kslug', kickBuf]]), emit: (_e, m) => heard.push(m) }
  api = new Function(
    't',
    'irc',
    'kickChat',
    'document',
    'CSS',
    'removeRow',
    'pendingSends',
    'retryPendingSend',
    'commitPacedYtMsg',
    'channelYtMessages',
    'followLinkOfSend',
    `${MARK}\nreturn { sendMarkKind, sendFailWhy, injectSendMark, retireSendMark, sendMarkMenu }`,
  )(
    t,
    irc,
    kickChat,
    win.document,
    { escape: (s) => s },
    (el) => removed.push(el),
    pending,
    (id) => retried.push(id),
    (key, m) => {
      ytCommitted.push([key, m])
      if (!ytBuf.has(key)) ytBuf.set(key, [])
      ytBuf.get(key).push(m)
    },
    ytBuf,
    () => null, // follow-links.js: a followers-only refusal has no link here
  )
})

const entry = (over = {}) => ({
  synthId: 's1',
  text: 'hello there',
  channel: 'Chan',
  platforms: ['twitch'],
  ...over,
})

describe('which mark', () => {
  test('no echo / unconfirmed reasons are yellow, everything else is red', () => {
    for (const r of ['no_echo', 'kick_unconfirmed', 'send_not_confirmed', 'bridge_timeout'])
      expect(api.sendMarkKind(r)).toBe('unconfirmed')
    for (const r of ['kick_not_logged_in', 'chat_disabled', 'send_failed', 'auth_failed'])
      expect(api.sendMarkKind(r)).toBe('refused')
  })

  test('the why is the toast words, naming the platform that never answered', () => {
    expect(api.sendFailWhy('no_echo', ['kick'])).toBe(t('mc_notif_r_no_echo', ['kick']))
    expect(api.sendFailWhy('kick_not_logged_in')).toBe(t('mc_notif_r_kick_not_logged_in'))
  })

  test("a send that never left (no network) says the connection failed, never the browser's raw words", () => {
    for (const raw of ['Failed to fetch', 'NetworkError when attempting to fetch resource.', 'Load failed'])
      expect(api.sendFailWhy(raw)).toBe(t('mc_notif_r_connect_failed'))
    expect(api.sendMarkKind('Failed to fetch')).toBe('refused')
  })

  test('a youtube leg with no tab says why, in the same words as the toast', () => {
    const words = {
      no_youtube_tab: 'open the stream on youtube, or sign in at heatsync.org and link youtube',
      yt_not_linked: 'link youtube at heatsync.org to send here without its tab',
      yt_needs_post_permission: 'let heatsync post to youtube for you at heatsync.org',
      yt_not_live: 'that stream isn’t live',
      yt_chat_disabled: 'chat is off on that stream',
      yt_quota_exhausted: 'youtube sending is paused for today, open the stream to send',
      yt_rate_limited: 'sending too fast, wait a moment',
    }
    for (const [code, text] of Object.entries(words)) {
      expect(api.sendFailWhy(code)).toBe(text)
      expect(api.sendMarkKind(code)).toBe('refused')
    }
    // the tab path's chat_disabled keeps its own meaning
    expect(api.sendFailWhy('chat_disabled')).toBe(t('mc_notif_r_chat_disabled'))
  })

  test('a youtube send answered with no session says to sign in on its own row, and a bare auth_required stays plain', () => {
    expect(api.sendFailWhy('yt_auth_required')).toBe('log into youtube to send')
    // the same code from any other leg is not a youtube sign-in
    expect(api.sendFailWhy('auth_required')).not.toBe('log into youtube to send')
  })

  test('a youtube-only send that failed leaves its red row in the youtube tab, which has no twitch or kick room', () => {
    const e = entry({ channel: 'yt_tab1', platforms: ['yt'] })
    const id = api.injectSendMark(e, 'yt_not_linked')
    expect(id).toBe('hs-synth-send-refused-s1')
    expect(heard).toEqual([])
    expect(ytCommitted.length).toBe(1)
    const [key, m] = ytCommitted[0]
    expect(key).toBe('yt_tab1')
    expect(m.sendMark).toBe('refused')
    expect(m.noticeType).toBe('hs_send_refused')
    expect(m.platform).toBe('youtube')
    expect(m.user).toBe('')
    expect(m.text).toBe('✗ link youtube at heatsync.org to send here without its tab: "hello there"')
  })

  test('the same refusal twice is two red rows, never one told once and then nothing', () => {
    api.injectSendMark(entry({ synthId: 'a', channel: 'yt_tab1', platforms: ['yt'] }), 'yt_not_linked')
    api.injectSendMark(entry({ synthId: 'b', channel: 'yt_tab1', platforms: ['yt'] }), 'yt_not_linked')
    expect(ytBuf.get('yt_tab1').map((m) => m.id)).toEqual(['hs-synth-send-refused-a', 'hs-synth-send-refused-b'])
  })

  test("a youtube leg of a tab with extra legs goes to that leg's own feed", () => {
    api.injectSendMark(
      entry({ channel: 'yt_tab1', platforms: ['yt'], legs: [{ id: 'yt_tab1~y2', platform: 'yt', channel: '@other' }] }),
      'yt_rate_limited',
    )
    expect(ytCommitted[0][0]).toBe('yt_tab1~y2')
  })

  test('a late echo or a retry retires the youtube row too', () => {
    const e = entry({ channel: 'yt_tab1', platforms: ['yt'] })
    e.markId = api.injectSendMark(e, 'yt_not_linked')
    api.retireSendMark(e)
    expect(ytBuf.get('yt_tab1')[0].resolved).toBe(true)
  })

  test('the row for a refused youtube send names the reason and keeps what you typed', () => {
    api.injectSendMark(entry({ platforms: ['yt'] }), 'yt_not_linked')
    expect(heard[0].text).toBe('✗ link youtube at heatsync.org to send here without its tab: "hello there"')
  })
})

describe('the row', () => {
  test('a refused send puts a red-rail notice in the room, saying why and what you said', () => {
    const id = api.injectSendMark(entry(), 'send_failed')
    expect(id).toBe('hs-synth-send-refused-s1')
    expect(heard).toHaveLength(1)
    expect(heard[0]).toMatchObject({ type: 'notice', sendMark: 'refused', channel: 'chan', isSynthetic: true, id })
    expect(heard[0].text.startsWith('✗ ')).toBe(true)
    expect(heard[0].text).toContain('hello there')
  })

  test('an unconfirmed send is the yellow one, marked ?', () => {
    api.injectSendMark(entry(), 'no_echo')
    expect(heard[0].sendMark).toBe('unconfirmed')
    expect(heard[0].text.startsWith('? ')).toBe(true)
  })

  test('a long line is cut, not dumped', () => {
    api.injectSendMark(entry({ text: 'x'.repeat(200) }), 'send_failed')
    expect(heard[0].text.length).toBeLessThan(140)
    expect(heard[0].text).toContain('…')
  })

  test('a kick room takes it through its own buffer', () => {
    const id = api.injectSendMark(entry({ channel: 'kslug', platforms: ['kick'] }), 'kick_not_logged_in')
    expect(id).toBeTruthy()
    expect(kickBuf).toHaveLength(1)
    expect(kickBuf[0].platform).toBe('kick')
  })

  test('a room with no buffer gets nothing and no id (the toast stays)', () => {
    expect(api.injectSendMark(entry({ channel: 'nowhere' }), 'send_failed')).toBe('')
  })
})

describe('retire', () => {
  test('a late echo marks the notice resolved and pulls its row', () => {
    const e = entry()
    e.markId = api.injectSendMark(e, 'no_echo')
    const row = win.document.createElement('div')
    row.className = 'hs-mc-msg'
    row.dataset.msgId = e.markId
    win.document.body.appendChild(row)
    api.retireSendMark(e)
    expect(heard[0].resolved).toBe(true)
    expect(removed).toEqual([row])
    expect(e.markId).toBe('')
  })

  test('nothing to retire is fine', () => {
    expect(() => api.retireSendMark(entry())).not.toThrow()
  })
})

describe('the leg shows on the line (C24)', () => {
  test('a merged send names the leg that did not land', () => {
    api.injectSendMark(entry({ platforms: ['twitch', 'kick'], awaiting: new Set(['kick']) }), 'kick_not_logged_in')
    expect(heard[0].text.startsWith('✗ kick · ')).toBe(true)
  })

  test('a no-echo names only the leg still waiting, not the one that posted', () => {
    api.injectSendMark(entry({ platforms: ['twitch', 'kick'], awaiting: new Set(['kick']) }), 'no_echo')
    expect(heard[0].text).toContain(t('mc_notif_r_no_echo', ['kick']))
    expect(heard[0].text).not.toContain('twitch')
  })

  test('a one-platform send keeps the plain row', () => {
    api.injectSendMark(entry(), 'send_failed')
    expect(heard[0].text.startsWith('✗ ')).toBe(true)
    expect(heard[0].text.startsWith('✗ twitch')).toBe(false)
  })
})

describe('the row menu resends that leg (C24)', () => {
  const rowFor = (id) => {
    const row = win.document.createElement('div')
    row.className = 'hs-mc-msg'
    row.dataset.msgId = id
    return row
  }
  const failed = (over = {}) => ({
    synthId: 's1',
    state: 'failed',
    platforms: ['kick'],
    awaiting: new Set(['kick']),
    merged: true,
    ...over,
  })

  test('a failed-send row offers one item, naming the leg; picking it resends that send', () => {
    pending.set('s1', failed())
    const menu = api.sendMarkMenu(rowFor('hs-synth-send-refused-s1'))
    expect(menu.items).toHaveLength(1)
    expect(menu.items[0].label).toBe(t('mc_send_again_item', ['kick']))
    menu.items[0].fn()
    expect(retried).toEqual(['s1'])
  })

  test('a yt leg is named youtube, several legs are joined', () => {
    pending.set('s1', failed({ awaiting: new Set(['kick', 'yt']) }))
    const menu = api.sendMarkMenu(rowFor('hs-synth-send-unconfirmed-s1'))
    expect(menu.items[0].label).toBe(t('mc_send_again_item', ['kick, youtube']))
  })

  test('an ordinary row, an unknown send, or one that already posted has no menu of its own', () => {
    expect(api.sendMarkMenu(rowFor('abc123'))).toBe(null)
    expect(api.sendMarkMenu(rowFor('hs-synth-send-refused-gone'))).toBe(null)
    pending.set('s1', failed({ state: 'pending' }))
    expect(api.sendMarkMenu(rowFor('hs-synth-send-refused-s1'))).toBe(null)
  })

  test('the right-click and the keyboard menu both reach it, and no hover button does', () => {
    const INPUT = ml('input.js')
    expect(INPUT).toContain('sendMarkMenu(msg)')
    expect(INPUT).toContain('markLegFailed(')
  })
})

describe('wiring', () => {
  const INPUT = ml('input.js')
  test('a failed send leaves a mark; an echo or a retry retires it', () => {
    expect(INPUT).toContain('entry.markId = injectSendMark(entry, reason)')
    const confirm = INPUT.slice(
      INPUT.indexOf('function confirmPending('),
      INPUT.indexOf('function findPendingByEchoText('),
    )
    expect(confirm).toContain('retireSendMark(entry)')
    const retry = INPUT.slice(
      INPUT.indexOf('function retryPendingSend('),
      INPUT.indexOf('function retryPendingSend(') + 400,
    )
    expect(retry).toContain('retireSendMark(entry)')
  })
  test('the row paints with the rails, refusals from twitch included', () => {
    expect(ml('main-messages.js')).toContain("m.sendMark === 'refused'")
    expect(ml('auth-irc.js')).toContain("parsed.sendMark = 'refused'")
    expect(ml('styles/08-message-rows.css')).toContain('.hs-mc-send-unconfirmed')
  })
})
