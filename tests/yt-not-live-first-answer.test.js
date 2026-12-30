/**
 * The [Y] chip struck and "youtube: not live right now" came ~10s after the tab opened: the relay's answer was the only
 * one the panel listened for, and it asks youtube from a datacenter behind its own pace. This browser has already read
 * the channel's /live page for the leg (yt_resolve_live_video), so a page that says "not live" is the first answer,
 * told through the same frame handler the relay's is. Never over an answer the relay gave, never for a scheduled
 * broadcast (the relay says `upcoming`).
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = (...p) => readFileSync(join(import.meta.dir, '..', 'src', ...p), 'utf8')
const SOCIAL = src('multichat', 'social.js')
const GATE = src('background', '06-message-gate.js')

function rig(known = []) {
  const at = SOCIAL.indexOf('function ytLocalNotLive(')
  const body = SOCIAL.slice(at, SOCIAL.indexOf('\n}\n', at) + 3)
  const told = []
  const ytLegStatus = new Map(known)
  const holder = { frame: (m) => told.push(m) }
  const fn = new Function(
    'ytLegStatus',
    'holder',
    `${body.replace(/ytLocalFrame\?\./, 'holder.frame?.')}; return ytLocalNotLive`,
  )(ytLegStatus, holder)
  return { fn, told, holder }
}

test("a page that is not live is the leg's first answer, as the relay's status frame", () => {
  const { fn, told } = rig()
  fn('yt1', { ok: true, isLive: false, upcoming: false })
  expect(told).toEqual([{ type: 'youtube_status', channelId: 'yt1', status: 'not-live', videoId: '' }])
})

test('never over an answer the leg already has, for a live or scheduled page, a failed read, or the global leg', () => {
  for (const [known, r, id] of [
    [[['yt1', 'connected']], { ok: true, isLive: false }, 'yt1'],
    [[['yt1', 'not-live']], { ok: true, isLive: false }, 'yt1'],
    [[], { ok: true, isLive: true }, 'yt1'],
    [[], { ok: true, isLive: false, upcoming: true }, 'yt1'],
    [[], { ok: false }, 'yt1'],
    [[], null, 'yt1'],
    [[], { ok: true, isLive: false }, 'global'],
    [[], { ok: true, isLive: false }, ''],
  ]) {
    const { fn, told } = rig(known)
    fn(id, r)
    expect(told, JSON.stringify([known, r, id])).toEqual([])
  }
})

test('before the panel listens there is nobody to tell, and nothing throws', () => {
  const { fn, holder, told } = rig()
  holder.frame = null
  fn('yt1', { ok: true, isLive: false })
  expect(told).toEqual([])
})

test('the subscribe path asks it of the read it already makes, and the one frame handler is what it tells', () => {
  expect(SOCIAL).toContain('if (r?.ok && !r.isLive) return ytLocalNotLive(channelId, r)')
  expect(SOCIAL).toContain('const onSocialFrame = (msg) => {')
  expect(SOCIAL).toContain('cleanup.addListener(chrome.runtime?.onMessage, onSocialFrame)')
  expect(SOCIAL).toContain('ytLocalFrame = onSocialFrame')
})

test('the background marks a scheduled broadcast so the page leaves it to the relay', () => {
  expect(GATE).toContain(`const upcoming = !isLive && html.includes('"isUpcoming":true')`)
  expect(GATE).toContain('const v = { ok: true, isLive, upcoming, videoId }')
})
