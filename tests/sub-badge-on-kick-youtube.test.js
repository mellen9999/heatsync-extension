/**
 * The sub badge on kick and youtube rows: a plus member is known by THEIR OWN id (the twitch id the server linked to
 * the row, or the kick_ / yt_ id of their heatsync account), never by a display name matched across platforms
 * (2026-12-09 for the flame this replaced). The flame is gone: knowing a chatter uses heatsync still reads
 * (hsMarksNoteKnown, tickets, `present`) but nothing draws it.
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

function rig(plus = {}, extra = {}) {
  const asked = []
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
    getHsPlusTenureSince: (id) => (Object.hasOwn(plus, id) ? plus[id] : undefined),
    queuePlusTenureLookup: (id) => asked.push(id),
    subBadgeHtml: (since) => `<img class="hs-sub-badge" data-since="${since}">`,
    ...extra,
  }
  const names = Object.keys(env)
  const api = new Function(...names, `${code}; return { hsMarksOtherRowHtml, hsMarksNoteKnown, hsMarksRowHtml }`)(
    ...names.map((k) => env[k]),
  )
  return { ...api, asked }
}

const SINCE = '2026-01-01T00:00:00.000Z'
const kick = { platform: 'kick', user: 'Chatter', userId: '99' }
const yt = { platform: 'youtube', user: '@chatter', hsPaintUid: `yt_${UC}` }
const badge = (html) => html.includes('hs-sub-badge')

describe('sub badge on kick and youtube rows', () => {
  test('a stranger gets none, but the slot is there for a late answer', () => {
    const r = rig()
    expect(r.hsMarksOtherRowHtml(kick, '')).toBe('<span class="hs-mc-marks"></span>')
    expect(r.hsMarksOtherRowHtml(yt, '')).toBe('<span class="hs-mc-marks"></span>')
  })
  test('the twitch id the server linked to the row decides', () => {
    const r = rig({ 555: SINCE, 556: null })
    expect(badge(r.hsMarksOtherRowHtml(kick, '555'))).toBe(true)
    expect(badge(r.hsMarksOtherRowHtml(kick, '556'))).toBe(false)
  })
  test('no linked twitch id: their kick_ or yt_ account id decides', () => {
    const r = rig({ kick_99: SINCE, [`yt_${UC}`]: SINCE })
    expect(badge(r.hsMarksOtherRowHtml({ ...kick, hsPaintUid: 'kick_99' }, ''))).toBe(true)
    expect(badge(r.hsMarksOtherRowHtml(yt, ''))).toBe(true)
  })
  test('a lapsed member (no plus_since) wears none', () => {
    const r = rig({ kick_99: null, [`yt_${UC}`]: null })
    expect(badge(r.hsMarksOtherRowHtml({ ...kick, hsPaintUid: 'kick_99' }, ''))).toBe(false)
    expect(badge(r.hsMarksOtherRowHtml(yt, ''))).toBe(false)
  })
  test('an unanswered id is asked for, once per row draw', () => {
    const r = rig()
    r.hsMarksOtherRowHtml({ ...kick, hsPaintUid: 'kick_99' }, '')
    expect(r.asked).toEqual(['kick_99'])
  })
  test('a same-named twitch member does not give a kick or youtube row the badge: the raw kick id is never a twitch id', () => {
    const r = rig({ 99: SINCE }) // twitch user 99 is a member; the kick chatter's raw id is also 99
    expect(badge(r.hsMarksOtherRowHtml(kick, ''))).toBe(false)
    expect(badge(r.hsMarksOtherRowHtml(yt, ''))).toBe(false)
  })
  test('other platforms draw nothing', () => {
    const r = rig({ 99: SINCE })
    expect(r.hsMarksOtherRowHtml({ platform: 'tiktok', userId: '99', user: 'x' }, '99')).toBe('')
  })
  test('a heatsync user with no plus wears no mark at all: the flame is gone, knowing them is not drawing them', () => {
    const r = rig({})
    r.hsMarksNoteKnown('kick:chatter')
    r.hsMarksNoteKnown(`ytc:${UC}`)
    r.hsMarksNoteKnown('twitch:555')
    for (const html of [
      r.hsMarksOtherRowHtml(kick, ''),
      r.hsMarksOtherRowHtml(kick, '555'),
      r.hsMarksOtherRowHtml(yt, ''),
      r.hsMarksRowHtml({ user: 'x', userId: '555', platform: 'twitch' }, '555'),
    ]) {
      expect(html).not.toContain('hs-mark-flame')
      expect(html).not.toContain('\u{1F525}')
    }
  })
  test('one mark per name: the row carries one sub badge and nothing in its place', () => {
    const r = rig({ 555: SINCE })
    expect(r.hsMarksOtherRowHtml(kick, '555').match(/hs-sub-badge/g)).toHaveLength(1)
    expect(
      r.hsMarksRowHtml({ user: 'x', userId: '555', platform: 'twitch' }, '555').match(/hs-sub-badge/g),
    ).toHaveLength(1)
  })
})
