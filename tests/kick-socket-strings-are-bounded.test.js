/**
 * Every name and text kick's own socket hands to a line or a notice is a string, cut to what the line draws:
 * chat line, reply, ban / timeout / unban / delete, sub, pin, KICKs, host, poll. A frame is kick's page's word,
 * so it may hold a megabyte where a name goes, or an object. The real handlers run over stubbed sinks.
 */
import { describe, expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'

const BG = bgSource()
function extractFn(src, name) {
  const start = src.indexOf(`function ${name}(`)
  if (start === -1) throw new Error(`extractFn: "${name}" not found — source drifted, update this test`)
  return src.slice(start, src.indexOf('\n}', start) + 2)
}

const BIG = 'x'.repeat(1_000_000)
const frame = (data, channel = 'chatrooms.1279951.v2') => ({ channel, data: JSON.stringify(data) })
const kframe = (data) => frame(data, 'channel_1286990')

const rig = () =>
  new Function(`
    const _kpEventStats = { subs: 0, gifts: 0, pins: 0, kicks: 0, raids: 0, polls: 0, dropped: 0 }
    const _kickSrcStats = { tapUnmatched: 0, tap: {} }
    const _kpPollSeen = new Map()
    const sent = [], mods = [], ingested = []
    function broadcastToTabs(m) { sent.push(m) }
    function bgKickBroadcastMod(m) { mods.push(m) }
    function bgKickIngest(m) { ingested.push(m) }
    function _kickSrcBump() {}
    function _kpSlugForChatroom(id) { return id === 1279951 ? 'chessbrah' : null }
    function _kpSlugForChannelId(id) { return String(id) === '1286990' ? 'chessbrah' : null }
    ${['kpStr', '_kpEventParse', '_kpEventSlug', '_kpPinPlainText', '_kpHandleChatEvent', '_kpHandleModEvent', '_kpHandleSubEvent', '_kpHandlePinEvent', '_kpHandleKicksEvent', '_kpHandleHostEvent', '_kpHandlePollEvent'].map((n) => extractFn(BG, n)).join('\n')}
    return { _kpHandleChatEvent, _kpHandleModEvent, _kpHandleSubEvent, _kpHandlePinEvent, _kpHandleKicksEvent, _kpHandleHostEvent, _kpHandlePollEvent, sent, mods, ingested }
  `)()

describe('chat line', () => {
  test('names, text, colour, ids and the badge list are bounded', () => {
    const r = rig()
    r._kpHandleChatEvent(
      frame({
        id: BIG,
        content: BIG,
        sender: {
          username: BIG,
          id: BIG,
          identity: { color: BIG, badges: Array.from({ length: 5000 }, () => ({ type: 'vip' })) },
        },
        metadata: { original_sender: { username: BIG }, original_message: { content: BIG, id: BIG } },
      }),
    )
    const p = r.sent[0].data
    expect(p.username).toHaveLength(50)
    expect(p.displayName).toHaveLength(50)
    expect(p.senderId).toHaveLength(20)
    expect(p.content).toHaveLength(2000)
    expect(p.color).toHaveLength(20)
    expect(p.id).toHaveLength(64)
    expect(p.badges).toHaveLength(20)
    expect(p.replyTo.username).toHaveLength(50)
    expect(p.replyTo.content).toHaveLength(2000)
    expect(p.replyTo.id).toHaveLength(64)
  })
  test('what is not a string is nothing; an ordinary line is as it was', () => {
    const r = rig()
    r._kpHandleChatEvent(
      frame({
        id: 7,
        content: { a: 1 },
        sender: { username: ['x'], id: 86009526, identity: { color: 5, badges: 'vip' } },
      }),
    )
    expect(r.sent[0].data).toMatchObject({
      username: 'unknown',
      displayName: 'Unknown',
      content: '',
      color: '',
      badges: [],
      senderId: 86009526,
      id: '',
    })
    r._kpHandleChatEvent(
      frame({
        id: 'abc',
        content: 'hi',
        sender: { username: 'Bob', id: 5, identity: { color: '#fff', badges: [{ type: 'vip' }] } },
      }),
    )
    expect(r.sent[1].data).toMatchObject({ username: 'Bob', content: 'hi', color: '#fff', senderId: 5, id: 'abc' })
  })
})

describe('moderation', () => {
  test('ban, timeout, unban: the target name is cut and must be a string; delete: the id is cut', () => {
    const r = rig()
    r._kpHandleModEvent(frame({ user: { username: BIG, id: BIG } }), 'ban')
    r._kpHandleModEvent(frame({ user: { username: BIG } }), 'unban')
    r._kpHandleModEvent(frame({ message: { id: BIG } }), 'delete')
    expect(r.mods[0].targetUser).toHaveLength(50)
    expect(r.mods[0].targetUserId).toHaveLength(20)
    expect(r.mods[1].targetUser).toHaveLength(50)
    expect(r.mods[2].targetMsgId).toHaveLength(64)
    r._kpHandleModEvent(frame({ user: { username: { a: 1 } } }), 'ban')
    r._kpHandleModEvent(frame({ user: { username: 7 } }), 'unban')
    expect(r.mods).toHaveLength(3)
  })
})

describe('celebrations and notices', () => {
  test('sub: the name is cut, and a name that is not a string is no sub', () => {
    const r = rig()
    r._kpHandleSubEvent(frame({ username: BIG, months: 3 }))
    expect(r.sent[0].username).toHaveLength(50)
    expect(r.sent[0].message.length).toBeLessThan(100)
    r._kpHandleSubEvent(frame({ username: { a: 1 }, months: 3 }))
    expect(r.sent).toHaveLength(1)
  })
  test('pin: the sender is cut', () => {
    const r = rig()
    r._kpHandlePinEvent(frame({ message: { content: 'hi', sender: { username: BIG } } }), true)
    expect(r.sent[0].sender).toHaveLength(50)
    r._kpHandlePinEvent(frame({ message: { content: 'hi', sender: { username: { a: 1 } } } }), true)
    expect(r.sent[1].sender).toBe('')
  })
  test('KICKs: sender, gift name and message are cut; a sender that is not a name is anonymous', () => {
    const r = rig()
    r._kpHandleKicksEvent(kframe({ sender: { username: BIG }, gift: { name: BIG, amount: 5 }, message: BIG }))
    expect(r.sent[0].username).toHaveLength(50)
    expect(r.sent[0].giftName).toHaveLength(50)
    expect(r.sent[0].message).toHaveLength(500)
    r._kpHandleKicksEvent(kframe({ sender: { username: { a: 1 } }, gift: { name: 7, amount: 5 } }))
    expect(r.sent[1]).toMatchObject({ username: 'anonymous', giftName: '' })
  })
  test('host: the name is cut, and one that is not a string is dropped', () => {
    const r = rig()
    r._kpHandleHostEvent(frame({ host_username: BIG, number_viewers: 3 }))
    expect(r.sent[0].from).toHaveLength(40)
    r._kpHandleHostEvent(frame({ host_username: { a: 1 }, number_viewers: 3 }))
    expect(r.sent).toHaveLength(1)
  })
  test('poll: the title is cut, and one that is not a string is dropped', () => {
    const r = rig()
    r._kpHandlePollEvent(frame({ poll: { title: BIG, duration: 60 } }))
    expect(r.sent[0].title).toHaveLength(120)
    r._kpHandlePollEvent(frame({ poll: { title: { a: 1 }, duration: 60 } }))
    expect(r.sent).toHaveLength(1)
  })
})
