/**
 * Youtube's captcha wall (google.com/sorry) on the nightly runner: a youtube leg that ends on it
 * is skipped and said out loud, in every browser the scenarios drive. s11 firefox counted it on
 * 12-15 (chat never flowed, recorder did not install) while chrome legs already excused it.
 * The rule is scripts/e2e/yt-wall.ts; nothing there gets past the wall.
 */
import { beforeEach, expect, test } from 'bun:test'
import { _forgetWalls, excusedByYtWall, isYtWall, noteFfYtWall } from '../scripts/e2e/yt-wall.ts'

const WALL = 'https://www.google.com/sorry/index?continue=https://www.youtube.com/watch%3Fv%3Dx'
const ff = (url) => ({ page: async () => url })
const S = 's11 firefox three sites in three tabs'

beforeEach(_forgetWalls)

test('a firefox leg that ended on the wall is marked, said once, and its youtube findings are excused on CI', async () => {
  const said = []
  expect(await noteFfYtWall(S, ff(WALL), (m) => said.push(m))).toBe(true)
  expect(await noteFfYtWall(S, ff(WALL), (m) => said.push(m))).toBe(false)
  expect(said.length).toBe(1)
  expect(excusedByYtWall(S, 'youtube aljazeeraenglish: chat never flowed on load', { url: WALL }, true)).toBe(true)
  expect(excusedByYtWall(S, 'youtube aljazeeraenglish: recorder did not install', 'Error', true)).toBe(true)
})

test("s9's youtube legs are named yt-live-x, yt-back-to-live: they are youtube findings too (12-21: panel never mounted counted)", async () => {
  const S9 = 's9 firefox spa chains'
  await noteFfYtWall(S9, ff(WALL), () => {})
  expect(excusedByYtWall(S9, 'ff yt-live-aljazeeraenglish: panel never mounted', undefined, true)).toBe(true)
  expect(excusedByYtWall(S9, 'ff yt-back-to-live: chat did not flow in the panel within 45s', { rows: 0 }, true)).toBe(
    true,
  )
  expect(excusedByYtWall(S9, 'ff kick-hop-ramee: panel never mounted', undefined, true)).toBe(false)
  expect(excusedByYtWall(S9, 'ff tw-hop-strm_h_7: chat did not flow', undefined, true)).toBe(false)
})

test('on a desk the wall still counts, and a twitch or kick finding in the same scenario always counts', async () => {
  await noteFfYtWall(S, ff(WALL), () => {})
  expect(excusedByYtWall(S, 'youtube x: chat never flowed on load', undefined, false)).toBe(false)
  expect(excusedByYtWall(S, 'kick davoo: chat never flowed on load', { rows: 0 }, true)).toBe(false)
})

test('no wall, no excuse: a youtube page that is just broken counts', async () => {
  expect(await noteFfYtWall(S, ff('https://www.youtube.com/watch?v=x'), () => {})).toBe(false)
  expect(excusedByYtWall(S, 'youtube x: chat never flowed on load', undefined, true)).toBe(false)
})

test('the wall is per scenario, and a page that cannot be read is no wall', async () => {
  await noteFfYtWall(S, ff(WALL), () => {})
  expect(excusedByYtWall('s9 firefox spa chains', 'ff youtube: chat did not flow', undefined, true)).toBe(false)
  const broken = { page: async () => Promise.reject(new Error('no window')) }
  expect(await noteFfYtWall('s9 firefox spa chains', broken, () => {})).toBe(false)
  expect(isYtWall('https://example.com/sorry')).toBe(false)
})
