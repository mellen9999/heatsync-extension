/**
 * The flame on kick and youtube rows: a chatter known to use heatsync BY THAT PLATFORM'S OWN KEY (kick slug,
 * youtube channel id, or the twitch id the server linked to the row) wears it; a stranger does not; a picked badge
 * takes its place; a same-named chatter on another platform is not the same person (2026-12-09).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { t } from './en-t.js'

const dir = join(import.meta.dir, '..', 'src', 'multichat')
const strip = (s) => s.replace(/^export \{[\s\S]*?\}\s*$/m, '')
const code =
  strip(readFileSync(join(dir, 'name-marks.js'), 'utf8')) + readFileSync(join(dir, 'name-marks-data.js'), 'utf8')

const UC = `UC${'a'.repeat(22)}`
// the same key rule the panel uses (main-state.js resolveSenderEmoteKey): kick by slug, youtube by channel id
const keyOf = (m) =>
  m.platform === 'kick'
    ? `kick:${String(m.user).toLowerCase()}`
    : m.platform === 'youtube'
      ? m.userId
        ? `twitch:${m.userId}`
        : m.hsPaintUid?.startsWith('yt_')
          ? `ytc:${m.hsPaintUid.slice(3)}`
          : `yt:${String(m.user).toLowerCase().replace(/^@/, '')}`
      : m.userId
        ? `twitch:${m.userId}`
        : null

function rig(extra = {}) {
  const env = {
    document: { getElementById: () => null },
    chrome: { runtime: { onMessage: {} } },
    cleanup: { addListener() {}, setTimeout: () => 1, setPageTimeout: () => 1 },
    getSetting: () => undefined,
    safeSendMessage: async () => ({ ok: true, body: { flairs: {}, users: {} } }),
    getSenderEmotes: () => null,
    resolveSenderEmoteKey: keyOf,
    isSelf: () => false,
    pinAfterInPlaceUpdate() {},
    t,
    getHsBadgeId: undefined,
    badgeById: undefined,
    ...extra,
  }
  const names = Object.keys(env)
  return new Function(...names, `${code}; return { hsMarksOtherRowHtml, hsMarksNoteKnown, hsMarksRowHtml }`)(
    ...names.map((k) => env[k]),
  )
}

const kick = { platform: 'kick', user: 'Chatter', userId: '99' }
const yt = { platform: 'youtube', user: '@chatter', hsPaintUid: `yt_${UC}` }
const flame = (html) => html.includes('hs-mark-flame')

describe('flame on kick and youtube rows', () => {
  test('a stranger gets none', () => {
    const r = rig()
    expect(flame(r.hsMarksOtherRowHtml(kick, ''))).toBe(false)
    expect(flame(r.hsMarksOtherRowHtml(yt, ''))).toBe(false)
  })
  test('known by kick slug / youtube channel id: the flame', () => {
    const r = rig()
    r.hsMarksNoteKnown('kick:chatter')
    r.hsMarksNoteKnown(`ytc:${UC}`)
    expect(flame(r.hsMarksOtherRowHtml(kick, ''))).toBe(true)
    expect(flame(r.hsMarksOtherRowHtml(yt, ''))).toBe(true)
  })
  test('a live emote in the platform key set counts, a removed one does not', () => {
    const live = rig({ getSenderEmotes: (k) => (k === 'kick:chatter' ? new Map([['x', {}]]) : null) })
    expect(flame(live.hsMarksOtherRowHtml(kick, ''))).toBe(true)
    const gone = rig({ getSenderEmotes: () => new Map([['x', { removedAt: 1 }]]) })
    expect(flame(gone.hsMarksOtherRowHtml(kick, ''))).toBe(false)
  })
  test('the twitch id the server linked to the row counts', () => {
    const r = rig()
    r.hsMarksNoteKnown('twitch:555')
    expect(flame(r.hsMarksOtherRowHtml(kick, '555'))).toBe(true)
  })
  test('a same-named twitch chatter does not give a kick or youtube row the flame', () => {
    const r = rig()
    r.hsMarksNoteKnown('twitch:99') // twitch user 99 (and the twitch login "chatter") is a heatsync user
    expect(flame(r.hsMarksOtherRowHtml(kick, ''))).toBe(false)
    expect(flame(r.hsMarksOtherRowHtml(yt, ''))).toBe(false)
    expect(flame(r.hsMarksOtherRowHtml({ ...yt, hsPaintUid: undefined }, ''))).toBe(false)
  })
  test('a picked badge replaces the flame', () => {
    const r = rig({
      getHsBadgeId: (u) => (u === 'kick_99' ? 'ember' : null),
      badgeById: (id) => (id === 'ember' ? { id } : null),
    })
    r.hsMarksNoteKnown('kick:chatter')
    expect(flame(r.hsMarksOtherRowHtml({ ...kick, hsPaintUid: 'kick_99' }, ''))).toBe(false)
    expect(flame(r.hsMarksOtherRowHtml(kick, ''))).toBe(true)
  })
  test('the flame switch off draws nothing; other platforms draw nothing', () => {
    const r = rig({ getSetting: (k) => (k === 'flame' ? false : undefined) })
    r.hsMarksNoteKnown('kick:chatter')
    expect(r.hsMarksOtherRowHtml(kick, '')).toBe('')
    const on = rig()
    on.hsMarksNoteKnown('twitch:99')
    expect(on.hsMarksOtherRowHtml({ platform: 'tiktok', userId: '99', user: 'x' }, '')).toBe('')
  })
})
