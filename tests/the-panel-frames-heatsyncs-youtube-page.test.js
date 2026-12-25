/**
 * In the side panel a youtube card plays through heatsync's own page, everywhere else it is youtube's player.
 *
 * The panel is an extension page, and the browser sends no referrer from one: youtube answers such an embed with
 * "Error 153" whatever the frame's url says (tried in a real panel: no params, origin=, widget_referrer= and both).
 * So the panel frames the site's /embed/youtube/<id>, an https page that frames the player and carries the chat's
 * play, pause and volume across. The page's messages come from heatsync.org, not youtube, so the provider's origin
 * (the check every message passes) moves with it.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const EMBED = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'feed-embed.js'), 'utf8')
const slice = (name) => {
  const s = EMBED.indexOf(`function ${name}(`)
  return EMBED.slice(s, EMBED.indexOf('\n}\n', s) + 3)
}
const consts = EMBED.match(/^const YT_PLAYER_ORIGIN = .*\nconst YT_PANEL_ORIGIN = .*$/m)[0]
const frame = (isPanelPage) =>
  new Function('isPanelPage', `${consts}\n${slice('ytFrame')}\nreturn ytFrame`)(isPanelPage)

describe('the frame the player is built with', () => {
  test('off the panel it is youtube itself, with the params the player takes', () => {
    const f = frame(false)('dQw4w9WgXcQ', { autoplay: true, params: 'enablejsapi=1&autoplay=1' })
    expect(f).toEqual({
      origin: 'https://www.youtube.com',
      src: 'https://www.youtube.com/embed/dQw4w9WgXcQ?enablejsapi=1&autoplay=1',
    })
  })
  test("in the panel it is heatsync's page, and its messages are heatsync.org's", () => {
    expect(frame(true)('dQw4w9WgXcQ', { autoplay: true, params: 'ignored' })).toEqual({
      origin: 'https://heatsync.org',
      src: 'https://heatsync.org/embed/youtube/dQw4w9WgXcQ?autoplay=1',
    })
    expect(frame(true)('dQw4w9WgXcQ', { params: 'ignored' }).src).toBe('https://heatsync.org/embed/youtube/dQw4w9WgXcQ')
  })
})

describe('every youtube frame the chat builds goes through it', () => {
  test('the feed card and the player table name no youtube embed address of their own', () => {
    expect(EMBED.match(/https:\/\/www\.youtube\.com\/embed\//g) || []).toEqual([])
    expect(EMBED).toContain("return ytFrame('', {}).origin")
    expect(EMBED.match(/ytFrame\(id, \{/g)).toHaveLength(2)
  })
})
