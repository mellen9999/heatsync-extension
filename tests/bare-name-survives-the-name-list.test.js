/**
 * A bare name in a line is a mention only once its person has spoken (highlightMentionsInHtml). The list of speakers
 * (usernameCache, one list for every room, 5000 names) forgets its oldest 500 each time it fills, so the history of
 * ten tabs opening, or one huge room, pushed a small room's chatters out while their lines were still on screen and
 * a bare name stopped being a mention ("wollip" had chatted, was in the history, and drew plain). Each room now
 * keeps its own speakers too; a busy room only forgets its own oldest.
 *
 * Runs the real addUsername (main-state.js) and the real highlightMentionsInHtml (main-messages.js).
 */
import { expect, test } from 'bun:test'
import { escapeHtml, outsideTags } from '../src/lib/utils.js'
import { mainSource } from './main-src.js'

const SRC = mainSource()
const cut = (a, b) => {
  const i = SRC.indexOf(a)
  if (i === -1) throw new Error(`marker not found: ${a}`)
  return SRC.slice(i, SRC.indexOf(b, i))
}
const NAMES = cut('const usernameCache = new Set()', '// A line drawn BEFORE its named chatter')
const STOP = cut('const BARE_MENTION_STOPWORDS = new Set(', '// The chatter a typed @name means')
const HIGHLIGHT = cut('function highlightMentionsInHtml(', '\n// DOM-node twin of highlightHashtagsInHtml')

function rig() {
  const _ucDisplay = new Map()
  const knownColors = new Map()
  const make = new Function(
    '_ucDisplay',
    'noteChatterHeard',
    'outsideTags',
    'escapeHtml',
    'knownColors',
    'knownUserIds',
    'userKey',
    'sanitizeColor',
    'mentionColor',
    'resolveMentionColor',
    'mcCosmeticsNeedLookup',
    'queueMcCosmeticsLookup',
    'queuePaintLookup',
    'hsPaintRender',
    'getMcPaintStyle',
    'paintPhaseNow',
    '_hsUserIdCache',
    'taggedName',
    'hsNameColourDecl',
    `${NAMES}\n${STOP}\n${HIGHLIGHT}\nreturn { addUsername, usernameCache, highlightMentionsInHtml }`,
  )
  const r = make(
    _ucDisplay,
    () => {},
    outsideTags,
    escapeHtml,
    knownColors,
    new Map(),
    (u, p) => `${p}:${u}`,
    (c) => c,
    () => '#abcdef',
    () => {},
    () => false,
    () => {},
    () => {},
    () => null,
    () => null,
    () => 0,
    new Map(),
    (n) => n,
    () => '',
  )
  return { ...r, _ucDisplay }
}

const chatter = (r, n, channel) => r.addUsername(n, { user: n, channel })
const named = (r, text, room) => r.highlightMentionsInHtml(text, 'twitch', room).includes('hs-mc-mention')

test('a small room chatter is still a mention after a huge room pushes the shared list past its cap', () => {
  const r = rig()
  chatter(r, 'Wollip', 'smallroom')
  expect(named(r, 'hey wollip', 'smallroom')).toBe(true)
  for (let i = 0; i < 6000; i++) chatter(r, `viewer${i}`, 'hugeroom')
  expect(r._ucDisplay.has('wollip')).toBe(false) // the shared list forgot him
  expect(named(r, 'hey wollip', 'smallroom')).toBe(true) // his room did not
  expect(named(r, 'hey wollip', 'hugeroom')).toBe(false) // never spoke there
  expect(named(r, 'hey viewer5999', 'hugeroom')).toBe(true)
})

test('the history of many tabs opening: the first room opened keeps its speakers', () => {
  const r = rig()
  for (let room = 0; room < 12; room++) for (let i = 0; i < 800; i++) chatter(r, `r${room}user${i}`, `room${room}`)
  expect(r.usernameCache.size).toBeLessThan(9600) // the shared list shed
  expect(named(r, 'hi r0user0', 'room0')).toBe(true)
  expect(named(r, 'hi r0user799', 'room0')).toBe(true)
})

test('a room keeps its newest speakers when it fills, and a repeat line refreshes a name', () => {
  const r = rig()
  chatter(r, 'keeper', 'r')
  for (let i = 0; i < 3500; i++) {
    chatter(r, `u${i}`, 'r')
    chatter(r, 'keeper', 'r') // keeps talking
  }
  expect(named(r, 'hi u3499', 'r')).toBe(true)
  expect(named(r, 'hi keeper', 'r')).toBe(true)
})

test('a youtube @handle and any case read the same; a room never heard, and an everyday word, are plain', () => {
  const r = rig()
  r.addUsername('@Handle', { user: '@Handle', channel: 'YT_Room' })
  for (let i = 0; i < 6000; i++) chatter(r, `viewer${i}`, 'hugeroom')
  expect(named(r, 'hi HANDLE', 'yt_room')).toBe(true)
  expect(named(r, 'hi ghostname', 'yt_room')).toBe(false)
  chatter(r, 'what', 'yt_room')
  expect(named(r, 'what', 'yt_room')).toBe(false)
})
