import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import './emote-law-globals.js'
import { lawOfferRig } from './helpers/law-offer-rig.js'

// "sleepysh" + Tab, or "@sleepysh" + Tab, must reach a chatter named sleepyshaman___ (underscores at the end are part
// of the name) wherever the box is: the overlay (lawPeople / lawAtPeople) and twitch's own box (content.js keeps the
// page's names, autocomplete-hook.js asks at Tab). Who counts is everyone drawn in the panel, history rows included.
const names = (list) => list.map((m) => m.name)

describe('the overlay box', () => {
  test('sleepysh offers sleepyshaman___ whole', () => {
    const rig = lawOfferRig()
    rig.people.set('sleepyshaman___', 'sleepyshaman___')
    rig.recency.set('sleepyshaman___', 0)
    expect(names(rig.findEmoteMatches('sleepysh'))).toEqual(['sleepyshaman___'])
  })

  test('beside a shorter sleepysh* name, both are offered', () => {
    const rig = lawOfferRig()
    rig.people.set('sleepyshaman___', 'sleepyshaman___').set('sleepyshark', 'SleepyShark')
    rig.recency.set('sleepyshaman___', 0)
    expect(names(rig.findEmoteMatches('sleepysh'))).toEqual(['sleepyshaman___', 'SleepyShark'])
  })

  test('@sleepysh too', () => {
    const rig = lawOfferRig()
    rig.usernames.add('sleepyshaman___')
    expect(names(rig.findEmoteMatches('@sleepysh'))).toEqual(['@sleepyshaman___'])
  })
})

const CONTENT = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'content.js'), 'utf8')
const HOOK = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'autocomplete-hook.js'), 'utf8')
const carve = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to))

// content.js's list of the page's names, with a clock a test moves and the DOM bridge autocomplete-hook.js asks over
function page() {
  const clock = { now: 1_000_000_000_000 }
  const bridge = { dataset: {} }
  const listeners = {}
  const document = {
    getElementById: () => bridge,
    dispatchEvent: (e) => listeners[e.type]?.(),
    addEventListener: (type, fn) => {
      listeners[type] = fn
    },
  }
  const body = carve(CONTENT, 'const CHATTER_SEEN_MAX', '// Sub tenure tracking')
  const ask = carve(CONTENT, "'heatsync-chatter-ask',", '// Tab on kick')
  const hook = carve(HOOK, '// Chatters seen in the page', 'function fixHeatsyncUrl')
  const fn = new Function(
    'document',
    'Date',
    'Event',
    'signal',
    `${body}\ndocument.addEventListener(${ask.replace(/\{ signal \},\s*\)\s*$/, '')} )\n${hook}\nreturn { recordRecentChatter, askChatters, chatterCycle }`,
  )
  const api = fn(
    document,
    { now: () => clock.now },
    class {
      constructor(type) {
        this.type = type
      }
    },
    null,
  )
  return { ...api, clock }
}

describe("twitch's own box", () => {
  test('a name in the panel that spoke 11+ min ago is still found, after the recent ones', () => {
    const p = page()
    p.recordRecentChatter('sleepyshaman___', 'sleepyshaman___')
    p.clock.now += 11 * 60 * 1000
    p.recordRecentChatter('sleepyshark', 'SleepyShark')
    const hits = p.askChatters('sleepysh')
    expect(hits.map((h) => [h.name, h.r])).toEqual([
      ['SleepyShark', 1],
      ['sleepyshaman___', 0],
    ])
  })

  test('busy room: 400 others spoke after it and it is still found', () => {
    const p = page()
    p.recordRecentChatter('sleepyshaman___', 'sleepyshaman___')
    for (let i = 0; i < 400; i++) p.recordRecentChatter(`viewer${i}`, `viewer${i}`)
    expect(p.askChatters('sleepysh').map((h) => h.name)).toEqual(['sleepyshaman___'])
  })

  test('bare word: recent names lead the emotes, older panel names follow them', () => {
    const p = page()
    p.recordRecentChatter('sleepyshaman___', 'sleepyshaman___')
    p.clock.now += 11 * 60 * 1000
    p.recordRecentChatter('sleepyshark', 'SleepyShark')
    const emotes = [{ name: 'sleepyshLove' }]
    const out = p.chatterCycle(false, p.askChatters('sleepysh'), emotes)
    expect(out.map((m) => m.name)).toEqual(['SleepyShark', 'sleepyshLove', 'sleepyshaman___'])
  })

  test('@sleepysh finds the name from the page, inserted plain', () => {
    const p = page()
    p.recordRecentChatter('sleepyshaman___', 'sleepyshaman___')
    const out = p.chatterCycle(true, p.askChatters('sleepysh'), [])
    expect(out).toMatchObject([{ name: 'sleepyshaman___', isUser: true }])
  })

  test('no one matches @zzz: nothing, so twitch answers', () => {
    const p = page()
    p.recordRecentChatter('sleepyshaman___', 'sleepyshaman___')
    expect(p.chatterCycle(true, p.askChatters('zzz'), [])).toEqual([])
  })

  test('the list stays bounded', () => {
    const p = page()
    for (let i = 0; i < 5000; i++) p.recordRecentChatter(`viewer${i}`, `viewer${i}`)
    expect(p.askChatters('viewer').length).toBe(50)
    expect(p.askChatters('viewer0')).toEqual([]) // the oldest are gone
  })
})
