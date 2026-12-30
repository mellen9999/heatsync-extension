/**
 * Every notice row in the chat pane draws the same stamp as a chat line when the timestamp switch is on (off = no
 * time anywhere): the youtube status rows, and a row with no sender (a pin, a poll, a mode notice). The
 * "connecting" / empty-state placeholders are not events and stay bare.
 *
 * Real code, carved: noticeStampHtml (main-messages.js) + formatTimeFromTs (social.js), ytLegSet/ytNotLiveRow (yt-leg-status.js),
 * buildMessageDiv's user-less branch (main-messages.js).
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const MC = join(import.meta.dir, '..', 'src', 'multichat')
const read = (f) => readFileSync(join(MC, f), 'utf8')
const SOCIAL = read('social.js')
const LEG = read('yt-leg-status.js')
const MSG = read('main-messages.js')
const fn = (src, name) => {
  const s = src.indexOf(`function ${name}(`)
  if (s < 0) throw new Error(`no function ${name}`)
  return src.slice(s, src.indexOf('\n}\n', s) + 2)
}

let win
beforeEach(() => {
  win = new Window()
})
afterEach(() => win?.happyDOM?.close?.())

const T = new Date(2026, 11, 29, 14, 5).getTime() // 14:05 local
const LATER = new Date(2026, 11, 29, 15, 30).getTime()

/** the real stamp helpers over a given switch, 24h clock */
function stamps(on) {
  const scope = { timestampsEnabled: on, getSetting: () => '24h' }
  const make = new Function(
    'scope',
    `with (scope) { ${fn(SOCIAL, 'formatTimeFromTs')}${fn(MSG, 'noticeStampHtml')}\n return { formatTimeFromTs, noticeStampHtml } }`,
  )
  return make(scope)
}

describe('noticeStampHtml', () => {
  test('on: the same span a chat line draws, with the clock time', () => {
    expect(stamps(true).noticeStampHtml(T, 'live')).toBe('<span class="hs-mc-ts">14:05</span>')
  })
  test('off: nothing, on any tab but mentions (the chat line rule)', () => {
    expect(stamps(false).noticeStampHtml(T, 'live')).toBe('')
    expect(stamps(false).noticeStampHtml(T, 'mentions')).not.toBe('')
  })
  test('no time, no stamp', () => {
    expect(stamps(true).noticeStampHtml(0, 'live')).toBe('')
  })
})

describe('the youtube status rows', () => {
  function leg(on) {
    const h = stamps(on)
    const real = {
      document: win.document,
      escapeHtml: (s) => String(s),
      platformMarkHtml: () => '[Y]',
      platformBadgesEnabled: true,
      hostPlatform: 'twitch',
      noticeStampHtml: h.noticeStampHtml,
      ytMarkRef: () => null,
    }
    return new Function(
      'scope',
      `with (scope) { ${LEG.slice(LEG.indexOf('const ytLegStatus'), LEG.indexOf('/** youtube said the tab'))}${fn(LEG, 'ytNotLiveRow')}\n return { ytLegSet, ytLegSince, ytNotLiveRow } }`,
    )(real)
  }
  test('not live: the stamp leads the row, then the mark and the words', () => {
    const l = leg(true)
    l.ytLegSince.set('t1', T)
    const box = win.document.createElement('div')
    const row = l.ytNotLiveRow(box, 't1', 'youtube: not live right now')
    expect(row.textContent).toBe('14:05[Y]youtube: not live right now')
    expect(row.firstElementChild.className).toBe('hs-mc-ts')
  })
  test('off: no time anywhere on the row', () => {
    const l = leg(false)
    const row = l.ytNotLiveRow(win.document.createElement('div'), 't1', 'youtube: not live right now')
    expect(row.querySelector('.hs-mc-ts')).toBeNull()
    expect(row.textContent).toBe('[Y]youtube: not live right now')
  })
  test('the stamp is when the state began: the same answer again keeps it, a new answer restarts it', () => {
    const l = leg(true)
    const realNow = Date.now
    try {
      Date.now = () => T
      l.ytLegSet('t1', 'not-live')
      Date.now = () => LATER
      l.ytLegSet('t1', 'not-live')
      expect(l.ytLegSince.get('t1')).toBe(T)
      l.ytLegSet('t1', 'connected')
      expect(l.ytLegSince.get('t1')).toBe(LATER)
    } finally {
      Date.now = realNow
    }
  })
  test('the other status rows (chat off, no slot, error) draw the stamp too, and keep it while the same words repeat', () => {
    const at = SOCIAL.indexOf('const upsertNotice = (text, color) => {')
    const body = SOCIAL.slice(at, SOCIAL.indexOf('\n          }\n', at) + 13)
    expect(body).toContain('noticeStampHtml(since, targetChannelId)')
    expect(body).toContain('hsYtSince')
    // run it
    const h = stamps(true)
    const msgsEl = win.document.createElement('div')
    const run = new Function('scope', `with (scope) { const targetChannelId = 'c1'; ${body}\n return upsertNotice }`)({
      msgsEl,
      document: win.document,
      escapeHtml: (s) => String(s),
      noticeStampHtml: h.noticeStampHtml,
      trimChildren() {},
    })
    const realNow = Date.now
    try {
      Date.now = () => T
      run('youtube: chat is off', 'var(--hs-warn)')
      expect(msgsEl.textContent).toBe('14:05youtube: chat is off')
      Date.now = () => LATER
      run('youtube: chat is off', 'var(--hs-warn)')
      expect(msgsEl.children.length).toBe(1)
      expect(msgsEl.textContent).toBe('14:05youtube: chat is off')
      run('youtube: no slot', 'var(--hs-warn)')
      expect(msgsEl.textContent).toBe('15:30youtube: no slot')
    } finally {
      Date.now = realNow
    }
  })
  test('the empty-state placeholders stay unstamped', () => {
    const LIVE = read('main-live.js')
    const OVERLAY = read('main-overlay.js')
    expect(LIVE).not.toContain('noticeStampHtml')
    expect(OVERLAY).not.toContain('noticeStampHtml')
  })
})

describe('a row with no sender', () => {
  function row(on, m, tabId = 'live') {
    const h = stamps(on)
    const real = {
      document: win.document,
      noticeStampHtml: h.noticeStampHtml,
      rowFill: () => '',
      isMsgUserDropped: () => false,
      isPlatformHiddenInTab: () => false,
    }
    const build = new Function('scope', `with (scope) { ${fn(MSG, 'buildMessageDiv')}\n return buildMessageDiv }`)(
      new Proxy(real, {
        has: (t, k) => typeof k === 'string' && (k in t || globalThis[k] === undefined),
        get: (t, k) => (k in t ? t[k] : () => ''),
      }),
    )
    return build(m, tabId)
  }
  const POLL = { type: 'notice', noticeType: 'pin', systemMsg: 'pinned: hi', channel: 'zq7', time: T }
  test('on: the row leads with its own time, then its words', () => {
    const el = row(true, POLL)
    expect(el.firstElementChild.className).toBe('hs-mc-ts')
    expect(el.textContent).toBe('14:05pinned: hi')
  })
  test('off: no time', () => {
    const el = row(false, POLL)
    expect(el.querySelector('.hs-mc-ts')).toBeNull()
    expect(el.textContent).toBe('pinned: hi')
  })
  test('a row that came with no time is stamped when it is drawn', () => {
    const realNow = Date.now
    try {
      Date.now = () => LATER
      expect(row(true, { ...POLL, time: undefined }).textContent).toBe('15:30pinned: hi')
    } finally {
      Date.now = realNow
    }
  })
})
