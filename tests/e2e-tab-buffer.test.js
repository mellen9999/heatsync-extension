/**
 * s20 judged "older rows" against every channel the page had joined: on 12-18 and 12-19 a kick tab
 * holding 503 rows of its own was told its buffer held 5839 and 4680, and the check wanted more rows
 * above a list that had none to give. The count is now the tab's own channel (scripts/e2e/tab-buffer.ts).
 */
import { expect, test } from 'bun:test'
import { allBuffered, tabBuffered } from '../scripts/e2e/tab-buffer.ts'

// a kick page: its own channel, the same name joined on twitch, the first-run seed's saved twitch tab and a second kick room
const PROBE = {
  currentTab: 'live',
  irc: { someroom: { count: 40 }, 'saved-stream': { count: 3000 } },
  kick: { someroom: { count: 503 }, 'other-room': { count: 2296 } },
  channels: [{ id: 'saved-stream', twitch: 'saved-stream' }],
}

test('the old sum calls it 5839; the tab has 543', () => {
  expect(allBuffered(PROBE)).toBe(5839)
  expect(tabBuffered(PROBE, 'someroom')).toBe(543)
})

test('the live tab reads the page channel on both platforms, in lower case', () => {
  expect(tabBuffered(PROBE, 'SomeRoom')).toBe(543)
  expect(tabBuffered(PROBE, 'nobody')).toBe(0)
})

test('a saved tab reads its own channels, not the page channel', () => {
  expect(tabBuffered({ ...PROBE, currentTab: 'saved-stream' }, 'someroom')).toBe(3000)
})

test('a probe that did not answer holds nothing', () => {
  expect(tabBuffered({}, 'x')).toBe(0)
  expect(tabBuffered({ irc: 'err: x', kick: null }, 'x')).toBe(0)
  expect(allBuffered({ irc: 'no irc' })).toBe(0)
})
