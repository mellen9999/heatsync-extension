/**
 * The mentions tab holds lines that name you and heatsync's own notifications (reply, mention, fixed report), and
 * nothing else. A "chat is exploding" row landed there: injectInlineNotif draws on whichever tab is open and
 * counted the mentions tab as a chat. The tab has one door (mentionsAdd) and the tab on screen draws only what went
 * in at it (mentionsTabTakes, asked by appendMessage), so no notification type has to be denied one by one.
 * The two functions are carved from source and run for real against every notification type the panel makes.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { SETTINGS } from '../src/lib/settings-schema.js'

const MENTIONS = readFileSync(new URL('../src/multichat/mentions.js', import.meta.url), 'utf8')
const MSGS = readFileSync(new URL('../src/multichat/main-messages.js', import.meta.url), 'utf8')
const LIVE = readFileSync(new URL('../src/multichat/main-live.js', import.meta.url), 'utf8')
const UTILS = readFileSync(new URL('../src/lib/utils.js', import.meta.url), 'utf8')
const clock = UTILS.slice(UTILS.indexOf('function ordOf('), UTILS.indexOf('const utils = {'))
const slice = (from, to) => MENTIONS.slice(MENTIONS.indexOf(from), MENTIONS.indexOf(to))

const make = () => {
  const mentionsBuffer = []
  const MAX_BUFFER = 500
  const src = `${clock}\n${slice('const HS_NOTIF_KINDS', 'function hsNotifText(')}; return { mentionsAdd, mentionsTabTakes }`
  return {
    mentionsBuffer,
    ...new Function('mentionsBuffer', 'MAX_BUFFER', 'appendMessage', 'renderMessages', src)(mentionsBuffer, MAX_BUFFER),
  }
}

// every notification the panel makes: the inlineNotifs switches, plus the rows injected outside them
const NOTIF_TYPES = [
  ...SETTINGS.find((s) => s.key === 'inlineNotifs').options.map((o) => o.value),
  'moment',
  'stream-event',
  'feed-post',
  'inline-dm',
  'automod-hold',
  'notice',
  'whisper',
  'dm',
]

describe('the door', () => {
  test('a line that names you and the three heatsync kinds go in', () => {
    const { mentionsAdd, mentionsBuffer } = make()
    const taken = [
      { user: 'a', text: '@you hi', time: 1 },
      { type: 'usernotice', user: 'b', text: '@you gg', time: 2 },
      ...['reply', 'mention', 'feedback_fixed'].map((kind, i) => ({
        type: 'inline-notif',
        kind,
        text: kind,
        time: 3 + i,
      })),
    ]
    for (const m of taken) expect(mentionsAdd(m)).toBe(true)
    expect(mentionsBuffer).toHaveLength(taken.length)
  })

  for (const type of NOTIF_TYPES) {
    test(`a ${type} notification is refused and never drawn on the tab`, () => {
      const { mentionsAdd, mentionsTabTakes, mentionsBuffer } = make()
      const m = { type, text: 'chat is exploding', time: 5, inlineNotifType: type }
      expect(mentionsAdd(m)).toBe(false)
      expect(mentionsBuffer).toHaveLength(0)
      expect(mentionsTabTakes(m)).toBe(false)
    })
  }

  test('an inline-notif of a kind that is not a heatsync one is refused', () => {
    const { mentionsAdd } = make()
    for (const kind of ['follow', 'raid', 'redeem', 'went_live', '', undefined]) {
      expect(mentionsAdd({ type: 'inline-notif', kind, time: 1 })).toBe(false)
    }
  })

  test('only what went in at the door is drawn; a look-alike that never went in is not', () => {
    const { mentionsAdd, mentionsTabTakes } = make()
    const real = { user: 'a', text: '@you', time: 1 }
    mentionsAdd(real)
    expect(mentionsTabTakes(real)).toBe(true)
    expect(mentionsTabTakes({ user: 'a', text: '@you', time: 1 })).toBe(false)
    expect(mentionsTabTakes(null)).toBe(false)
  })

  test("your own slash command's receipt is the one thing drawn that is not a mention", () => {
    const { mentionsTabTakes } = make()
    expect(mentionsTabTakes({ type: 'cmd-receipt' })).toBe(true)
  })
})

describe('the order is final on arrival', () => {
  test('rows sit by their clock whatever order they came in, ties keep arrival order', () => {
    const { mentionsAdd, mentionsBuffer } = make()
    for (const [id, time] of [
      ['c', 30],
      ['a', 10],
      ['d', 40],
      ['b', 20],
      ['b2', 20],
      ['z', 5],
    ])
      mentionsAdd({ id, time, text: id })
    expect(mentionsBuffer.map((m) => m.id)).toEqual(['z', 'a', 'b', 'b2', 'c', 'd'])
  })
  test('a newest line is the last one, so the tab appends it', () => {
    const { mentionsAdd, mentionsBuffer } = make()
    mentionsAdd({ id: 'a', time: 1 })
    const n = { id: 'n', time: 99 }
    mentionsAdd(n)
    expect(mentionsBuffer.at(-1)).toBe(n)
  })
  test('the cap drops the oldest', () => {
    const { mentionsAdd, mentionsBuffer } = make()
    for (let i = 0; i < 560; i++) mentionsAdd({ id: `m${i}`, time: i })
    expect(mentionsBuffer.length).toBeLessThanOrEqual(550)
    expect(mentionsBuffer.at(-1).id).toBe('m559')
  })
})

describe('the routing point', () => {
  test('appendMessage asks the door before it draws on the mentions tab', () => {
    const at = MSGS.indexOf("tabId === 'mentions' && !mentionsTabTakes(msg)")
    expect(at).toBeGreaterThan(MSGS.indexOf('function appendMessage('))
    expect(at).toBeLessThan(MSGS.indexOf('const msgKeyStr = msgKeyOf(msg)'))
  })
  test('nothing pushes into the mentions list but the door', () => {
    const files = [
      'main.js',
      'main-state.js',
      'mentions.js',
      'social.js',
      'main-messages.js',
      'main-tabs.js',
      'whispers.js',
    ]
    for (const f of files) {
      const src = readFileSync(new URL(`../src/multichat/${f}`, import.meta.url), 'utf8')
      expect(src.includes('mentionsBuffer.push(')).toBe(false)
    }
  })

  test('a restored mentions list takes a row that belongs above another through the diff, not at its end', () => {
    const at = LIVE.indexOf("if (justRestored && id === 'mentions')")
    expect(at).toBeGreaterThan(0)
    expect(LIVE.indexOf('if (justRestored && !_slotted)')).toBeGreaterThan(at)
  })
})
