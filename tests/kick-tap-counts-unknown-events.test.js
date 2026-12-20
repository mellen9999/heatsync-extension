/**
 * the kick tap's event switch had no default: a renamed or new event (SubscriptionEvent,
 * PinnedMessage*, ChatroomUpdatedEvent …) silently stopped feeding its row. An unknown name now goes to
 * the error ring once per name per session. The name only, never the payload.
 */
import { describe, expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'

const BG = bgSource()
const a = BG.indexOf('// A name the switch below does not know')
const b = BG.indexOf('function _kpSlugForChatroom')
if (a < 0 || b < a) throw new Error('kick tap dispatch markers moved')
const nameFn = BG.slice(BG.indexOf('function _kpEventName'), BG.indexOf('// A name the switch below does not know'))

function make() {
  const captured = []
  const handled = []
  const stub = (n) => (d) => handled.push([n, d.event])
  const stats = { unknown: 0 }
  const sent = []
  const g = { __hsErrorReporterSw: { ver: 'x', capture: (r) => captured.push(r) } }
  const dispatch = new Function(
    'globalThis',
    '_kpEventStats',
    '_kpHandleChatEvent',
    '_kpHandleModEvent',
    '_kpHandleKicksEvent',
    '_kpHandleHostEvent',
    '_kpHandlePollEvent',
    '_kpHandlePinEvent',
    '_kpHandleGiftSubEvent',
    '_kpHandleSubEvent',
    '_kpHandleChatroomUpdated',
    '_kpModeStats',
    '_kpEventSlug',
    'broadcastToTabs',
    `${nameFn}\n${BG.slice(a, b)}; return _kpDispatch`,
  )(
    g,
    stats,
    stub('chat'),
    stub('mod'),
    stub('kicks'),
    stub('host'),
    stub('poll'),
    stub('pin'),
    stub('gift'),
    stub('sub'),
    async () => {},
    {},
    (d) => (/chatrooms\.(\d+)/.test(d.channel || '') ? 'somechan' : null),
    (m) => sent.push(m),
  )
  return { dispatch, captured, handled, stats, sent }
}

describe('kick tap: an event it does not know', () => {
  test('a known event is handled and records nothing', () => {
    const { dispatch, captured, handled } = make()
    dispatch({ event: 'App\\Events\\SubscriptionEvent', data: '{}' })
    expect(handled).toEqual([['sub', 'App\\Events\\SubscriptionEvent']])
    expect(captured).toEqual([])
  })
  test('an unknown name is recorded once per name, with the name only', () => {
    const { dispatch, captured, stats } = make()
    for (let i = 0; i < 5; i++) dispatch({ event: 'SubscriptionEventV2', data: '{"user":"someone","secret":"x"}' })
    dispatch({ event: 'App\\Events\\SomeEventKickAddsTomorrow', data: '{}' })
    expect(captured.length).toBe(2)
    expect(captured[0].msg).toContain('SubscriptionEventV2')
    expect(captured[1].msg).toContain('SomeEventKickAddsTomorrow')
    expect(JSON.stringify(captured)).not.toContain('someone')
    expect(JSON.stringify(captured)).not.toContain('secret')
    expect(stats.unknown).toBe(6)
  })
  test('odd or missing names are named as such, never echoed', () => {
    const { dispatch, captured } = make()
    dispatch({ event: '<img src=x onerror=1>' })
    dispatch({ event: undefined })
    dispatch({ event: 42 })
    expect(captured.map((c) => /\[([^\]]*)\]$/.exec(c.msg)?.[1])).toEqual(['(odd name)', '(no name)'])
  })
  test('invented names cannot grow it without end', () => {
    const { dispatch, captured } = make()
    for (let i = 0; i < 500; i++) dispatch({ event: `Ev${i}` })
    expect(captured.length).toBe(40)
  })
  test('a long name survives the error ring scrub (24+ letters after a space read as a token)', () => {
    const { dispatch, captured } = make()
    dispatch({ event: 'App\\Events\\AVeryLongEventNameKickMightAddOneDay' })
    expect(captured[0].msg).toContain('[AVeryLongEventNameKickMightAddOneDay]')
    // the scrub's long-secret rule, as src/lib/error-reporter.js has it
    expect(/(?<=[=\s"':])[A-Za-z0-9_\-+/=]{24,}/.test(captured[0].msg)).toBe(false)
  })
  test('events kick sends that the panel does not draw are counted, never reported', () => {
    const { dispatch, captured, stats } = make()
    for (const n of ['NewActivityFeedEvent', 'ChannelSubscriptionEvent', 'LuckyUsersWhoGotGiftSubscriptionsEvent']) {
      dispatch({ event: `App\\Events\\${n}`, data: '{"user":"someone"}' })
    }
    expect(captured).toEqual([])
    expect(stats.unknown).toBe(0)
    expect(stats.ignored).toBe(3)
  })
  test('the events a live recording of public kick rooms saw are all known (12-19: one of these failed the nightly)', () => {
    const { dispatch, captured, stats } = make()
    const seen = [
      'ChatMessageSentEvent',
      'NewSubscriberUpdatedEvent',
      'ChatSettingsChanged',
      'StreamHostedEvent',
      'EventParticipantLeft',
    ]
    for (const n of seen) dispatch({ event: `App\\Events\\${n}`, data: '{}' })
    expect(captured).toEqual([])
    expect(stats.unknown).toBe(0)
    expect(stats.ignored).toBe(seen.length)
  })
  test("a mod's /clear on kick goes to the tabs as one cleared event for that channel", () => {
    const { dispatch, captured, sent } = make()
    dispatch({ event: 'App\\Events\\ChatroomClearEvent', channel: 'chatrooms.123.v2', data: '{"id":"x"}' })
    dispatch({ event: 'App\\Events\\ChatroomClearEvent', channel: 'nowhere', data: '{}' })
    expect(captured).toEqual([])
    expect(sent.length).toBe(1)
    expect(sent[0].type).toBe('kick_chat_cleared')
    expect(sent[0].channel).toBe('somechan')
  })
})

describe('kick /clear reaches the panel', () => {
  test('the panel listens for the type the tap sends and words it like twitch', async () => {
    const irc = await Bun.file(new URL('../src/multichat/irc.js', import.meta.url)).text()
    const at = irc.indexOf("message.type === 'kick_chat_cleared'")
    expect(at).toBeGreaterThan(0)
    expect(irc.slice(at, at + 900)).toContain("t('mc_irc_chat_cleared')")
  })
})
