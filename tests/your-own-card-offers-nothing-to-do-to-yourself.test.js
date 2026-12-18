// the card model hides follow / whisper / dm / mute / block and the heat rows on your own card, but only when it is
// told who is looking (ctx.viewerId). the extension's two card calls never said, so opening your own name offered
// every action on yourself. they pass the heatsync account id now (none signed out), and the panel also passes the
// channel it was opened from so the "also in" list leaves that room out.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { hsCardModel } from '../src/lib/card-model.js'

const ROOT = join(import.meta.dir, '..')
const CARD = readFileSync(join(ROOT, 'src', 'multichat', 'profile-card.js'), 'utf8')
const TIPS = readFileSync(join(ROOT, 'src', 'multichat', 'tooltips.js'), 'utf8')
const slice = (src, a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)))

const profile = { id: 42, display_name: 'me', twitch_username: 'me', stats: { user_heat: 900, total_heat: 1200 } }
const deps = { formatCompactNumber: (n) => String(n) }
const caps = { follow: true, whisper: true, dm: true, mention: true, mute: true, block: true }

describe('the model, told who is looking', () => {
  test("your own card has no actions and no heat rows; another person's has both", () => {
    const own = hsCardModel({ profile }, { viewerId: '42', capabilities: caps }, deps)
    expect(own.isOwnProfile).toBe(true)
    expect(own.actions).toEqual([])
    expect(own.sheet.find((r) => r.k === 'heat')).toBeUndefined()
    const other = hsCardModel({ profile }, { viewerId: '7', capabilities: caps }, deps)
    expect(other.isOwnProfile).toBe(false)
    expect(other.actions.length).toBeGreaterThan(0)
    expect(other.sheet.find((r) => r.k === 'heat')).toBeDefined()
  })
  test("told nobody (signed out), it is anyone's card", () => {
    const m = hsCardModel({ profile }, { viewerId: null, capabilities: caps }, deps)
    expect(m.isOwnProfile).toBe(false)
  })
})

describe('what the extension tells it', () => {
  test('the hover card passes the account id, none signed out', () => {
    const src = `${slice(TIPS, 'function renderProfileCard(', '\n}\n')}\n}`
    const run = (id) => {
      let ctx = null
      new Function(
        'hsCardModel',
        'hsCardHtmlL10n',
        'formatCompact',
        'hsCurrentUserId',
        'escapeHtml',
        'hsExtRenderBio',
        `${src}\nreturn renderProfileCard`,
      )(
        (_p, c) => {
          ctx = c
          return {}
        },
        () => '',
        String,
        id,
        String,
        String,
      )({ username: 'me' }, 'twitch')
      return ctx
    }
    expect(run('42').viewerId).toBe('42')
    expect(run(null).viewerId).toBeNull()
  })
  test('the panel passes the account id and the room it was opened from', () => {
    const src = slice(CARD, '  const model = hsCardModel(', '  const html = hsCardHtmlL10n')
    const run = (id) => {
      let ctx = null
      new Function(
        'hsCardModel',
        'hsCurrentUserId',
        'activeProfileCard',
        'normalizedProfile',
        'data',
        'username',
        'platform',
        'isBlocked',
        'pcBuildSocials',
        'pcMergeRecent',
        'pcBuildSessionSheetRows',
        'pcBuildModGroups',
        'pcFmt',
        `${src}\nreturn model`,
      )(
        (_p, c) => {
          ctx = c
          return {}
        },
        id,
        { followageChannel: 'room', corpus: null },
        {},
        {},
        'me',
        'twitch',
        false,
        () => null,
        () => [],
        () => [],
        () => [],
        String,
      )
      return ctx
    }
    const c = run('42')
    expect(c.viewerId).toBe('42')
    expect(c.channel).toBe('room')
    expect(run(null).viewerId).toBeNull()
  })
})
