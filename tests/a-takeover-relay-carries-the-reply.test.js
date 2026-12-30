/**
 * nl_kripp 12-29 16:21 PT: dongblob answered mellen's own line (the parent long off screen) and the ext drew a plain
 * line, no reply bar, no red, while the terminal and the desktop app drew both. While the overlay owns the screen the
 * page's chat hook (twitch-chat-intercept.js, MAIN world) swallows each plain line before twitch renders it and hands
 * the overlay a stripped copy of the fields `_tapToMsg` reads. `reply` was not among them, so a reply that came this
 * way had no parent at all: a copy with no bar, and (a reply to you being a mention) no red, no ping, no mentions
 * entry. It only mended when the direct reader's copy came as well. This runs the real hook on a real reply object and
 * the real `_tapToMsg` on what it relays.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { _tapToMsg } from '../src/multichat/native-tap.js'

const SRC = readFileSync(join(import.meta.dir, '../src/content/twitch-chat-intercept.js'), 'utf8')

// the hook installed in a fake twitch page, takeover on; returns what twitch's handler saw and what was relayed
function page() {
  const seen = []
  const posted = []
  const api = { handleMessage: (m) => seen.push(m) }
  const row = {}
  const win = {
    __hsGetFiber: () => ({ memoizedProps: { messageHandlerAPI: api }, return: null }),
    postMessage: (data) => posted.push(data),
  }
  const doc = {
    body: { dataset: { hsSuppressNative: '1', hsSuppressBeat: String(Date.now()) } },
    querySelector: () => row,
  }
  new Function('window', 'document', 'location', 'setInterval', 'setTimeout', 'clearInterval', SRC)(
    win,
    doc,
    { origin: 'https://www.twitch.tv' },
    () => 0,
    () => 0,
    () => {},
  )
  return { api, seen, posted }
}

// twitch's chat-line message of a reply, as its fiber holds it
const reply = (over = {}) => ({
  id: 'd1',
  type: 0,
  user: { userDisplayName: 'dongblob', userLogin: 'dongblob', userID: '42', color: '#00ff7f' },
  messageParts: [
    { content: { recipient: 'mellen' } },
    { content: ' thinkin a lot about men lately, huh? ' },
    { content: { alt: 'BillyApprove', emoteID: '555' } },
  ],
  reply: {
    parentDisplayName: 'mellen',
    parentUserLogin: 'mellen',
    parentMsgId: 'p1',
    parentMessageBody: 'men BillyApprove men BillyApprove',
    parentUid: 7,
    threadParentMsgId: 'p1',
  },
  ...over,
})

describe('the takeover relay of a reply', () => {
  test('a reply is swallowed and relayed with its parent', () => {
    const p = page()
    p.api.handleMessage(reply())
    expect(p.seen.length).toBe(0)
    expect(p.posted.length).toBe(1)
    expect(p.posted[0].m.reply.parentDisplayName).toBe('mellen')
  })

  test('the overlay reads it as a reply to mellen: user, login, text, id, uid, thread', () => {
    const p = page()
    p.api.handleMessage(reply())
    const msg = _tapToMsg(p.posted[0].m, 'nl_kripp')
    expect(msg.replyTo).toEqual({
      user: 'mellen',
      login: 'mellen',
      text: 'men BillyApprove men BillyApprove',
      id: 'p1',
      userId: '7',
      threadId: 'p1',
    })
    expect(msg.text).toBe('@mellen thinkin a lot about men lately, huh? BillyApprove')
  })

  test('only the login given: still a reply', () => {
    const p = page()
    p.api.handleMessage(reply({ reply: { parentUserLogin: 'mellen', parentMsgId: 'p1' } }))
    expect(_tapToMsg(p.posted[0].m, 'nl_kripp').replyTo.user).toBe('mellen')
  })

  test('the older field names a build used are read too', () => {
    const p = page()
    p.api.handleMessage(
      reply({
        reply: { parentDisplayName: 'mellen', parentMsgBody: 'hi', parentUserID: 9, parentMsgId: 'p2' },
      }),
    )
    const r = _tapToMsg(p.posted[0].m, 'nl_kripp').replyTo
    expect(r.text).toBe('hi')
    expect(r.userId).toBe('9')
  })

  test('a plain line carries no reply and draws none', () => {
    const p = page()
    p.api.handleMessage(reply({ reply: undefined }))
    expect('reply' in p.posted[0].m && p.posted[0].m.reply != null).toBe(false)
    expect(_tapToMsg(p.posted[0].m, 'nl_kripp').replyTo).toBeNull()
  })

  test('what is relayed is plain data (it crosses postMessage)', () => {
    const p = page()
    p.api.handleMessage(reply({ reply: { parentDisplayName: 'mellen', parentMsgId: 'p1', fn() {}, self: {} } }))
    expect(() => structuredClone(p.posted[0].m)).not.toThrow()
  })
})
