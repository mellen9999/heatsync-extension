// a youtube chatter's card had no recent lines, no mute and no @mention. the model's chatter branch (a name with no
// heatsync account behind it) returned actions [] and recent null whatever the host passed, the renderer drew neither,
// and the extension threw the answer away for an error card when no channel id was known. now the chatter card keeps
// what the host and the archive give it, and a youtube mute is keyed by the UC channel id, not the display name.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { hsCardModel } from '../src/lib/card-model.js'
import { hsCardHtml } from '../src/lib/card-render.js'
import { userKey, userSetMatches } from '../src/lib/user-key.js'

const ROOT = join(import.meta.dir, '..')
const CARD = readFileSync(join(ROOT, 'src', 'multichat', 'profile-card.js'), 'utf8')
const STATE = readFileSync(join(ROOT, 'src', 'multichat', 'main-state.js'), 'utf8')
const slice = (src, a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)))

const deps = { formatCompactNumber: (n) => String(n) }
const hint = { platform: 'yt', login: '@bob' }
const recent = [
  {
    timestamp: '2026-12-29T10:00:00Z',
    channel: 'ucroom',
    channel_label: 'roomname',
    message: 'hello',
    message_html: null,
    permalink: null,
  },
  { timestamp: '2026-12-29T10:05:00Z', channel: 'ucroom', message: 'second', permalink: null },
]
const caps = { mention: true, mute: true }
const html = (m, opts = {}) => hsCardHtml(m, { escapeHtml: (s) => String(s), ...opts })

describe('the model: a chatter with no heatsync account', () => {
  test('keeps its recent lines, the same shape a profile card gets', () => {
    const m = hsCardModel({ profile: null, recent }, { hint, capabilities: caps }, deps)
    expect(m.kind).toBe('chatter')
    expect(m.recent.map((r) => r.message)).toEqual(['hello', 'second'])
    expect(m.recent[0].channelLabel).toBe('roomname')
  })
  test('offers mention and mute, and only those: nobody to follow, whisper or block without an account', () => {
    const m = hsCardModel(
      { profile: null },
      { hint, capabilities: { follow: true, whisper: true, dm: true, mention: true, mute: true, block: true } },
      deps,
    )
    expect(m.actions.map((a) => a.key)).toEqual(['mention', 'mute'])
    expect(m.actions.map((a) => a.hotkey)).toEqual(['@', 'm'])
  })
  test('a host that grants nothing gets nothing (the site chatter page)', () => {
    const m = hsCardModel({ profile: null, recent: null }, { hint }, deps)
    expect(m.actions).toEqual([])
    expect(m.recent).toBeNull()
  })
  test('a host that grants only mute gets only mute', () => {
    const m = hsCardModel({ profile: null }, { hint, capabilities: { mute: true } }, deps)
    expect(m.actions.map((a) => a.key)).toEqual(['mute'])
  })
  test('carries the id the host knows them by, null when none', () => {
    expect(hsCardModel({ profile: null }, { hint: { ...hint, userId: 'yt_UCabc' } }, deps).identity.userId).toBe(
      'yt_UCabc',
    )
    expect(hsCardModel({ profile: null }, { hint }, deps).identity.userId).toBeNull()
  })
})

describe('the renderer: a chatter card draws them', () => {
  test('recent lines, newest at the bottom, and the mention and mute buttons', () => {
    const m = hsCardModel({ profile: null, recent }, { hint, capabilities: caps }, deps)
    const out = html(m, { variant: 'panel' })
    expect(out).toContain('hs-card-recent')
    expect(out.indexOf('second')).toBeLessThan(out.indexOf('hello')) // list is reversed for display, like a profile card
    expect(out).toContain('data-hs-card-action="mention"')
    expect(out).toContain('data-hs-card-action="mute"')
  })
  test('the underlined letters are promised only when the host dispatches keys', () => {
    const m = hsCardModel({ profile: null }, { hint, capabilities: caps }, deps)
    expect(html(m, { variant: 'panel' })).not.toContain('data-hs-hotkey')
    expect(html(m, { variant: 'panel', hotkeys: true })).toContain('data-hs-hotkey="m"')
  })
  test('with neither, the card is what it was', () => {
    const m = hsCardModel({ profile: null }, { hint }, deps)
    const out = html(m, { variant: 'panel' })
    expect(out).not.toContain('hs-card-recent')
    expect(out).not.toContain('hs-card-actions')
    expect(out).toContain('nothing here yet')
  })
})

describe('the extension: a youtube mute is keyed by the channel id', () => {
  const pcYtChannelId = new Function(`${slice(CARD, 'function pcYtChannelId(', '\n}\n')}\n}\nreturn pcYtChannelId`)()
  const UC = 'UCabcdefghijklmnopqrstuv'
  test('the id comes off the card (a synthesized or registered profile), only on youtube', () => {
    expect(pcYtChannelId('yt', { id: `yt_${UC}` })).toBe(UC)
    expect(pcYtChannelId('youtube', { youtube_channel_id: UC })).toBe(UC)
    expect(pcYtChannelId('twitch', { youtube_channel_id: UC })).toBeNull()
    expect(pcYtChannelId('yt', { id: 'yt_notanid' })).toBeNull()
    expect(pcYtChannelId('yt', null)).toBeNull()
  })

  const isUserMuted = (set) =>
    new Function(
      'mutedUsers',
      'userSetMatches',
      'userKey',
      'getUserAliasKeys',
      `${slice(STATE, 'function isUserMuted(', '\n}\n')}\n}\nreturn isUserMuted`,
    )(set, userSetMatches, userKey, () => [])
  test('a muted channel id mutes their lines whatever name they wear', () => {
    const muted = isUserMuted(new Set([userKey(UC, 'youtube')]))
    expect(muted('@renamed', 'yt', UC)).toBe(true)
    expect(muted('@renamed', 'yt', `yt_${UC}`)).toBe(true) // the form a row carries (hsPaintUid)
    expect(muted('@renamed', 'yt', 'kick_123')).toBe(false)
    expect(muted('@renamed', 'yt', 'UCzzzzzzzzzzzzzzzzzzzzzz')).toBe(false)
    expect(muted('@renamed', 'yt')).toBe(false)
  })
  test('the old name-keyed mute still matches', () => {
    expect(isUserMuted(new Set(['youtube:bob']))('@bob', 'yt', UC)).toBe(true)
  })
  test('the card answers its mute from the id, and a mute writes the id key only', () => {
    expect(CARD.match(/isUserMuted\(username, platform, pcYtChannelId\(platform, data\)\)/g)).toHaveLength(1)
    const toggle = slice(CARD, 'async function pcToggleMute(', '\n}\n')
    expect(toggle).toContain('pcYtChannelId(')
  })
  test("both enforcement paths pass the row's channel id", () => {
    const msgs = readFileSync(join(ROOT, 'src', 'multichat', 'main-messages.js'), 'utf8')
    const input = readFileSync(join(ROOT, 'src', 'multichat', 'input.js'), 'utf8')
    expect(msgs).toContain("isUserMuted(username, msg.platform || 'twitch', msg.hsPaintUid)")
    expect(slice(input, 'function applyMcMutes()', 'function restoreMcUnmutedDom')).toContain(
      "isUserMuted(username, platform, msg.getAttribute('data-hs-paint-uid'))",
    )
  })
  test('a youtube card with no profile is a chatter card, not an error, unless the lookup itself failed', () => {
    const open = slice(
      CARD,
      "} else if (platform === 'youtube' || platform === 'yt') {",
      'renderProfileCardView()\n  } catch',
    )
    expect(open).toContain('_chatter_only')
    expect(open).toContain('payload.failed')
  })
})
