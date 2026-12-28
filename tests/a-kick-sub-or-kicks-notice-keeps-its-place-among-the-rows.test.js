/**
 * A kick sub, a gifted sub or a kicks gift is drawn with this browser's clock for a time and no display order, so it
 * sorted by that time while every chat line sorts by the visual clock. A youtube line drawn a moment later takes the next
 * tick of the visual clock, which sits behind the wall clock, and it landed ABOVE the notice that came first (the shared
 * stream's kick notices came out under the youtube lines that followed them). The notices now take the next tick of the
 * visual clock themselves, as the youtube pacer does.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { _resetVisualNow, liveOrd, ordOf, visualNowOrd } from '../src/lib/utils.js'

// the visual clock is module state shared by every file in the run: leave it cold, as it was found
afterEach(() => _resetVisualNow())

const IRC = readFileSync(new URL('../src/multichat/irc.js', import.meta.url), 'utf8')

describe('the kick notices', () => {
  test('both stamp the visual clock', () => {
    for (const type of ['kick_kicks_event', 'kick_sub_event']) {
      const at = IRC.indexOf(`message.type === '${type}'`)
      const block = IRC.slice(at, IRC.indexOf('this.emit(', at))
      expect(block).toMatch(/ord: visualNowOrd\(\)/)
    }
  })

  test('a notice then a youtube line stay in the order they came', () => {
    _resetVisualNow(0)
    const chat = { time: 1_000, ord: liveOrd(1_000) }
    // the wall clock is ahead of the last chat row's server time: the notice has no ord of its own to say so
    const noticeBefore = { time: 1_700 }
    const youtube = { time: 1_650, ord: visualNowOrd() }
    expect(ordOf(youtube)).toBeLessThan(ordOf(noticeBefore)) // the old order: the line above the earlier notice
    _resetVisualNow(0)
    const chat2 = { time: 1_000, ord: liveOrd(1_000) }
    const notice = { time: 1_700, ord: visualNowOrd() }
    const youtube2 = { time: 1_650, ord: visualNowOrd() }
    expect([chat2, notice, youtube2].map(ordOf)).toEqual(
      [...[chat2, notice, youtube2].map(ordOf)].sort((a, b) => a - b),
    )
    expect(ordOf(youtube2)).toBeGreaterThan(ordOf(notice))
    expect(chat.time).toBe(1_000)
  })

  test('a kick ban or timeout line does too', () => {
    const at = IRC.indexOf('id: `kickmod-')
    expect(IRC.slice(at - 200, at)).toMatch(/ord: visualNowOrd\(\)/)
  })
})
