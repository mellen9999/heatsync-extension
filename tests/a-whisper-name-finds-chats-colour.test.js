/**
 * A whisper's sender is looked up for their colour the way chat's colour cache is keyed: by login, not by the
 * display string. "Bob The Great" (login bobby) must wear the colour chat heard for bobby.
 * The login rides every transport (irc prefix, server push), the stored row and the inline row.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { Window } from 'happy-dom'
import { isPaintLookupSafeId } from '../src/lib/paint-spec.js'
import { escapeHtml } from '../src/lib/utils.js'
import { parseIrcLine } from '../src/multichat/irc.js'
import { hsNameParts } from '../src/multichat/name-style.js'
import { hsUsernameColor } from '../src/multichat/paints.js'
import { t } from './en-t.js'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const ML = (f) => read(`src/multichat/${f}`)
function carve(src, head) {
  const i = src.indexOf(head)
  if (i < 0) throw new Error(`no ${head}`)
  return src.slice(i, src.indexOf('\n}\n', i) + 3)
}
const run = (code, scope, ret) => new Function(...Object.keys(scope), `${code}\nreturn ${ret}`)(...Object.values(scope))

beforeEach(() => {
  globalThis.sanitizeColor = (c) => c || '#fff'
  globalThis.escapeHtml = escapeHtml
  globalThis.isPaintLookupSafeId = isPaintLookupSafeId
  globalThis.hsUsernameColor = hsUsernameColor
  globalThis.t = (key, subs) => (Array.isArray(subs) ? `${key}:${subs.join(',')}` : key)
})
afterEach(() => {
  globalThis.sanitizeColor = undefined
  globalThis.escapeHtml = undefined
  globalThis.isPaintLookupSafeId = undefined
  globalThis.hsUsernameColor = undefined
  globalThis.t = undefined
  globalThis.knownColors = undefined
})

describe('the login rides the transport', () => {
  test('an irc whisper carries the login from the line prefix, lowercased', () => {
    const raw =
      '@display-name=BobTheGreat;user-id=7;message-id=w1;color=#FF0000 :Bobby!bobby@bobby.tmi.twitch.tv WHISPER me :psst'
    const msg = parseIrcLine(raw, null)
    expect(msg.user).toBe('BobTheGreat')
    expect(msg.login).toBe('bobby')
  })
  test('the server push hands the chokepoint the sender login', () => {
    let got
    const fn = run(
      carve(ML('whispers.js'), 'function handleServerWhisperPush('),
      {
        handleIncomingWhisper: (m) => {
          got = m
        },
      },
      'handleServerWhisperPush',
    )
    fn({ from_display_name: 'Bob The Great', from_twitch_login: 'Bobby', from_twitch_id: '7', content: 'psst' })
    expect(got.user).toBe('Bob The Great')
    expect(got.login).toBe('bobby')
  })
  test('the chokepoint keeps the login on the stored row and on the inline row', () => {
    const timeline = []
    const injected = []
    const scope = {
      gateAtBoot: () => true,
      isUserBlocked: () => false,
      _whisperMarkSeen: () => false,
      _whisperDedupKey: () => 'k',
      _whisperTwinSeen: () => false,
      whisperUsersSet: () => {},
      whisperTimeline: timeline,
      trimWhisperTimeline: () => {},
      noteSeenEvent: () => {},
      bumpSeen: () => {},
      renderWhispersTab: () => {},
      whisperSaveDebounced: () => {},
      injectInlineNotif: (_type, m) => injected.push(m),
      currentTab: 'live',
    }
    // lastWhisperKey is assigned inside; give it a binding
    const fn = run(
      `let lastWhisperKey = ''\n${carve(ML('whispers.js'), 'function handleIncomingWhisper(')}`,
      scope,
      'handleIncomingWhisper',
    )
    fn({ user: 'Bob The Great', login: 'bobby', userId: '7', text: 'psst', color: '', time: 1, id: 'a' })
    expect(timeline[0].login).toBe('bobby')
    expect(injected[0].login).toBe('bobby')
  })
})

describe('the rows look the colour up by login', () => {
  function row(m) {
    const seen = []
    const scope = {
      document: new Window().document,
      t,
      escapeHtml,
      isMsgUserDropped: () => false,
      isPlatformHiddenInTab: () => false,
      timestampsEnabled: false,
      formatTimeFromTs: () => '3m',
      streamerHidesWords: () => false,
      streamerHeldHtml: () => '',
      hsNameParts: (o) => {
        seen.push(o)
        return { cls: '', attrs: '', style: '', inner: 'x' }
      },
      hsWhisperColour: (c) => c,
      dmBodyHtml: (x) => escapeHtml(x.text),
      switchTab: () => {},
    }
    run(carve(ML('main-messages.js'), 'function buildMessageDiv('), scope, 'buildMessageDiv')(m, 'live')
    return seen[0]
  }
  const DM = {
    type: 'inline-dm',
    user: 'Bob The Great',
    userId: '7',
    text: 'hi',
    color: '',
    time: 1,
    platform: 'twitch',
  }
  test('the inline row asks for the login the row carries, not the display name', () => {
    expect(row({ ...DM, login: 'bobby' }).login).toBe('bobby')
  })
  test('a row saved before the login existed falls back to the lowercased name', () => {
    expect(row({ ...DM, user: 'Zed' }).login).toBe('zed')
  })
  test('end to end: a display name unlike the login still wears the colour chat heard for the login', () => {
    globalThis.knownColors = new Map([['bobby', '#00ff7f']])
    globalThis._nativeTwitchColor = new Set(['bobby'])
    const p = hsNameParts({ name: 'Bob The Great', platform: 'twitch', colour: '', login: 'bobby' })
    expect(p.style).toContain('#00ff7f')
    delete globalThis._nativeTwitchColor
  })
  test('the whispers tab keys its name links on the login too', () => {
    const src = ML('whispers.js')
    expect(src).toMatch(/const theirUsername = \(\s*\(m\.platform === 'twitch'[^\n]*login/)
  })
})
