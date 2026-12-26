// A scheduled youtube broadcast's waiting-room chat is open before the show,
// and the server answers it `upcoming` (chat connected, nothing live) until it
// starts, then `connected`. An `upcoming` leg must route and show chat exactly
// like a connected one and never light a live dot; an older server never says
// it, and a status this build does not know leaves the leg alone.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (...p) => readFileSync(join(import.meta.dir, '..', 'src', ...p), 'utf8')
const SOCIAL = read('multichat', 'social.js')
const WS = read('background', '05-ws.js')
const TABS = read('multichat', 'main-tabs.js')

const ytStatusBlock = () => {
  const at = SOCIAL.indexOf("if (msg.type === 'youtube_status')")
  return SOCIAL.slice(at, SOCIAL.indexOf('upsertNotice', at))
}

test('the background routes an upcoming leg like a connected one', () => {
  const at = WS.indexOf("case 'youtube:status'")
  const block = WS.slice(at, WS.indexOf("case 'dm:new'", at))
  expect(block).toMatch(/const feeding = msg\.status === 'connected' \|\| msg\.status === 'upcoming'/)
  expect(block).toMatch(/if \(feeding\) \{\s*activeYoutubeVideoId = msg\.videoId/)
  // the status is passed on untouched, so the panel can tell the two apart
  expect(block).toMatch(/status: msg\.status,/)
})

test('the panel keeps an upcoming leg fed but dark', () => {
  const block = ytStatusBlock()
  expect(block).toMatch(/const ytFeeding = ytUp \|\| msg\.status === 'connected'/)
  expect(block).toMatch(/const ytUp = msg\.status === 'upcoming'/)
  expect(block).toMatch(/link\.wait = ytUp/)
  // only `connected` lights the dot
  expect(block).toMatch(/tabEl\.dataset\.live = !ytUp/)
})

test('a waiting room line, and a re-render, never light the dot either', () => {
  expect(SOCIAL).toMatch(
    /!youtubeLinks\.get\(targetChannelId\)\?\.wait &&\s*ytRowSaysLive\(msg, Date\.now\(\)\)\s*\)\s*tabEl\.dataset\.live = 'true'/,
  )
  expect(TABS).toMatch(/if \(ytLink\?\.videoId && !ytLink\.wait\) tab\.dataset\.live = 'true'/)
})
