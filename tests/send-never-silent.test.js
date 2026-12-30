/**
 * A send that does not post ALWAYS says why, once, where it is read, and offers the sign-in when the reason is a login.
 *
 * The bug (mellen, 12-28, a drdisrespect tab with a youtube leg): "i tried to send but nothing sent, it didnt tell me any
 * error or anything or to log in". Every way a youtube send could end with nothing visible:
 *   - the leg was wanted but its stream was unknown, beside legs that did send: dropped with no word at all
 *   - the same with nothing else to send: a 2s toast in the status bar, gone before it was read
 *   - a failed mirror leg (youtube beside twitch / kick): a 2s toast, no row, no retry, no way in
 *   - a sign-in reason with no sign-in: "no tab, sign in at heatsync.org" had no button
 *   - youtube's own reason dropped ("rejected" + its detail became "youtube send failed"), a route that never answered
 *     read as "no tab / sign in", a chat frame that never answered read as a bare code
 *   - a login probe that never answered held every later send behind it, silently
 *
 * The matrix runs the real sendMessage (input.js) against the REAL notifs.js on a happy-dom page, so what is counted is
 * what the page draws: one notice per failure, its words, its button. Fakes only: no platform is contacted.
 */
import { describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { t } from './en-t.js'
import { flush, read, rig } from './helpers/send-rig.js'

// the real notice manager, the real words (send-mark.js, send-targets.js) on a page of its own
function page() {
  const win = new Window({ width: 1200, height: 800 })
  const opened = []
  win.open = (url) => void opened.push(url)
  const scope = {
    document: win.document,
    window: win,
    Node: win.Node,
    HS_X_SVG: '',
    t,
    cleanup: {
      setPageTimeout: () => 0,
      setTimeout: (cb) => {
        cb() // a notice's exit finishes at once
        return 0
      },
      clearTimeout: () => {},
    },
    requestAnimationFrame: () => 0,
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  }
  // the status bar is the overlay's own slot (an external layer): its toasts draw only where it exists
  const bar = win.document.createElement('div')
  bar.id = 'hs-notif-layer-statusbar'
  win.document.body.appendChild(bar)
  const hs = new Function(
    'scope',
    `with (scope) { ${read('follow-links.js')}\n${read('send-targets.js')}\n${read('send-mark.js')}\n${read('notifs.js')}\nreturn { HsNotifs, sendFailWhy, youtubeSendErrorMessage } }`,
  )(scope)
  /** every notice the page draws now: { type, text, buttons: [label] } */
  const notices = () =>
    [...win.document.querySelectorAll('.hs-notif')].map((el) => ({
      type: [...el.classList].find((c) => c.startsWith('hs-notif-') && c !== 'hs-notif')?.slice(9),
      text: el.textContent.replace(/\s+/g, ' ').trim(),
      buttons: [...el.querySelectorAll('button')].map((b) => b.textContent.trim()).filter(Boolean),
    }))
  return { ...hs, win, opened, notices }
}

const YT = 'https://youtube.com/@drdisrespect'
const TABS = {
  ytOnly: { id: 'c', youtube: YT },
  twitchYt: { id: 'c', twitch: 'drdisrespect', youtube: YT, sendTargets: { twitch: true, youtube: true } },
  kickYt: { id: 'c', kick: 'drdisrespectk', youtube: YT, sendTargets: { kick: true, youtube: true } },
  triple: {
    id: 'c',
    twitch: 'drdisrespect',
    kick: 'drdisrespectk',
    youtube: YT,
    sendTargets: { twitch: true, kick: true, youtube: true },
  },
}

/**
 * One submit on `tab`, youtube answering `yt` (a code string, true, or an Error to reject with), every other leg
 * delivering. `vid` is the stream id the panel knows ('' = not known yet). Returns what the page drew.
 */
async function send(tab, yt, { vid = 'vid12345678', other = true } = {}) {
  const p = page()
  const r = rig({ channel: TABS[tab], results: { twitch: other, kick: other, youtube: yt } })
  const marks = []
  Object.assign(r.scope, {
    HsNotifs: p.HsNotifs,
    // the real toast: statusbar notice, as showToast routes it
    showToast: (text, level) => p.HsNotifs.emit('toast', { text, level }),
    t,
    sendFailWhy: p.sendFailWhy,
    youtubeSendErrorMessage: p.youtubeSendErrorMessage,
    currentYoutubeVideoId: () => vid,
    injectSendMark: (_e, reason) => {
      marks.push(reason)
      return 'mark'
    },
    sendYoutubeMessage: (text) => {
      r.wire.youtube.push(text)
      return yt instanceof Error ? Promise.reject(yt) : Promise.resolve(yt)
    },
  })
  await r.submit('hello chat')
  await flush()
  return { ...r, p, marks, notices: p.notices() }
}

// code -> the words it must say (en), and the button a login reason must carry
const SIGN_IN = 'sign in'
const REASONS = [
  ['no_youtube_tab', t('mc_yt_send_no_tab'), SIGN_IN],
  ['yt_not_linked', t('mc_yt_send_not_linked')],
  ['yt_needs_post_permission', t('mc_yt_send_needs_post_permission')],
  ['yt_not_live', t('mc_yt_send_not_live')],
  ['yt_chat_disabled', t('mc_yt_send_chat_off')],
  ['yt_quota_exhausted', t('mc_yt_send_quota_exhausted')],
  ['yt_rate_limited', t('mc_yt_send_rate_limited')],
  ['yt_auth_required', t('mc_yt_send_login'), SIGN_IN],
  ['auth_required', t('mc_yt_send_login'), SIGN_IN],
  ['chat_disabled', null, t('mc_notif_open_youtube')], // the tab path: log into youtube (words in the key map)
  // no chat frame or no box, and no youtube login in the browser: the login is the cause, not "try again"
  ['yt_not_logged_in', t('mc_yt_send_login'), t('mc_notif_open_youtube')],
  ['chat_restricted:Subscribers-only mode', t('mc_notif_r_restricted_detail', ['subscribers-only mode'])],
  ['chat_restricted:liveChatBanned', t('mc_notif_r_restricted_detail', ['livechatbanned'])],
  ['no_input', t('mc_notif_r_no_input')],
  ['send_disabled', t('mc_notif_r_send_disabled')],
  ['bridge_timeout', t('mc_notif_r_bridge_timeout')],
  ['no_chat_frame', t('mc_yt_send_bridge_timeout')],
  ['connect_failed', t('mc_notif_r_connect_failed')],
  ['send_failed', t('mc_notif_r_send_failed')],
]
const RAW = /\b(?:yt_|no_|send_|chat_|auth_|tab_|bridge_)[a-z_]+\b/

describe('a youtube leg that fails: one notice, its reason, the sign-in when it is a login', () => {
  for (const tab of Object.keys(TABS)) {
    describe(`on a ${tab} tab`, () => {
      for (const [code, words, button] of REASONS) {
        test(`${code}`, async () => {
          const r = await send(tab, code)
          const mine = r.notices.filter((n) => n.type === 'send-pending')
          // exactly one notice in total: no plain toast beside it, no second line for the same failure
          expect(r.notices.map((n) => n.type)).toEqual(['send-pending'])
          expect(mine[0].text).toContain(words ?? t('mc_notif_r_chat_disabled'))
          expect(mine[0].text).toContain('hello chat') // what was said stays with the notice, for the retry
          expect(mine[0].text).not.toMatch(RAW) // never a bare code
          if (button) expect(mine[0].buttons).toContain(button)
          else expect(mine[0].buttons.filter((b) => b === SIGN_IN)).toEqual([])
          // the notice offers the retry (its action), so the words are not lost either
          expect(r.p.HsNotifs._types.get('send-pending').actions.primary.label).toBe(t('common_retry'))
        })
      }

      test('youtube answering with a thrown error says so', async () => {
        const r = await send(tab, new Error('boom'))
        expect(r.notices.map((n) => n.type)).toEqual(['send-pending'])
        expect(r.notices[0].text).toContain(t('mc_notif_r_send_failed'))
      })
    })
  }

  test('the sign-in button opens heatsync sign-in', async () => {
    const r = await send('ytOnly', 'no_youtube_tab')
    const btn = [...r.p.win.document.querySelectorAll('.hs-notif button')].find((b) => b.textContent === SIGN_IN)
    btn.click()
    expect(r.p.opened).toEqual(['https://heatsync.org/login'])
  })

  test('chat_disabled (log into youtube) opens youtube', async () => {
    const r = await send('ytOnly', 'chat_disabled')
    const btn = [...r.p.win.document.querySelectorAll('.hs-notif button')].find(
      (b) => b.textContent === t('mc_notif_open_youtube'),
    )
    btn.click()
    expect(r.p.opened).toEqual(['https://www.youtube.com/'])
  })
})

describe('a youtube leg with no stream to send to (not live yet, or its id never resolved)', () => {
  test('youtube only: one notice that stays, the words stay in the box, nothing is sent', async () => {
    const r = await send('ytOnly', true, { vid: '' })
    expect(r.wire.youtube).toEqual([])
    expect(r.input.value).toBe('hello chat')
    expect(r.notices.map((n) => n.type)).toEqual(['send-need'])
    expect(r.notices[0].text).toBe(t('mc_yt_send_open_stream'))
    // and it is not the 2s status-bar toast it used to be
    expect(r.p.HsNotifs._types.get('send-need').layer).toBe('toast-stack')
  })

  for (const tab of ['twitchYt', 'kickYt', 'triple']) {
    test(`${tab}: the legs that can send do, and the youtube one is a failed send of its own, said`, async () => {
      const r = await send(tab, true, { vid: '' })
      expect(r.wire.youtube).toEqual([])
      expect(r.wire.twitch.length + r.wire.kick.length).toBeGreaterThan(0)
      expect(r.input.value).toBe('')
      expect(r.notices.map((n) => n.type)).toEqual(['send-pending'])
      expect(r.notices[0].text).toContain(t('mc_yt_send_open_stream'))
      expect(r.notices[0].text).toContain('hello chat')
    })
  }

  test('its retry goes to youtube alone, and is told again while the stream is still unknown', async () => {
    const r = await send('twitchYt', true, { vid: '' })
    const [id] = [...r.pendingSends].find(([, e]) => e.state === 'failed')
    const before = r.wire.twitch.length
    r.retryPendingSend(id)
    await flush()
    expect(r.wire.twitch.length).toBe(before)
    expect(r.p.notices().map((n) => n.type)).toEqual(['send-need'])
  })
})

describe('the other legs keep their words and their way in', () => {
  test('kick signed out (the only leg): one notice, kick words, open kick', async () => {
    const p = page()
    const r = rig({ channel: { id: 'c', kick: 'drk' }, results: { kick: 'kick_not_logged_in' } })
    Object.assign(r.scope, { HsNotifs: p.HsNotifs, sendFailWhy: p.sendFailWhy, t })
    await r.submit('hi')
    await flush()
    const n = p.notices()
    expect(n.map((x) => x.type)).toEqual(['send-pending'])
    expect(n[0].text).toContain(t('mc_notif_r_kick_not_logged_in'))
    expect(n[0].buttons).toContain(t('mc_notif_open_kick'))
  })

  test('twitch with no login (the only leg): says log into twitch.tv and offers it', async () => {
    const p = page()
    const r = rig({ channel: { id: 'c', twitch: 'drd' }, results: { twitch: 'auth_failed' } })
    Object.assign(r.scope, { HsNotifs: p.HsNotifs, sendFailWhy: p.sendFailWhy, t })
    await r.submit('hi')
    await flush()
    const n = p.notices()
    // one notice, the login need in its own words with its way in: never "sign-in failed" for a sign-in never tried
    expect(n.map((x) => x.type)).toEqual(['send-pending'])
    expect(n[0].text).toContain(t('mc_notif_login_twitch'))
    expect(n[0].text).not.toContain(t('mc_notif_r_auth_failed'))
    expect(n[0].buttons).toContain(t('mc_notif_open_twitch'))
    // and the row the chat keeps says the same
    const row = [...r.pendingSends.values()].find((e) => e.state === 'failed')
    expect(row.reason).toBe('twitch_not_logged_in')
  })

  test('twitch turning down a login that exists keeps its own words, and the sign-in notice beside them', async () => {
    const p = page()
    const r = rig({ channel: { id: 'c', twitch: 'drd' }, results: { twitch: 'auth_failed' } })
    Object.assign(r.scope, { HsNotifs: p.HsNotifs, sendFailWhy: p.sendFailWhy, t })
    r.scope.getTwitchLoginAsync = async () => ({ loggedIn: true })
    await r.submit('hi')
    await flush()
    const n = p.notices()
    expect(n.some((x) => x.text.includes(t('mc_notif_r_auth_failed')))).toBe(true)
    expect(n.some((x) => x.text.includes(t('mc_input_auth_failed')))).toBe(true)
  })

  test('on kick.com, signed out of everything: the login named is kick, the one the person can see', async () => {
    const p = page()
    const r = rig({
      channel: { id: 'c', twitch: 'drd', kick: 'drk' },
      results: { twitch: 'auth_failed', kick: 'kick_not_logged_in' },
    })
    Object.assign(r.scope, { HsNotifs: p.HsNotifs, sendFailWhy: p.sendFailWhy, t, hostPlatform: 'kick' })
    await r.submit('hi')
    await flush()
    const n = p.notices()
    expect(n.length).toBeGreaterThan(0)
    expect(n.every((x) => !x.text.includes(t('mc_notif_r_auth_failed')))).toBe(true)
    expect(
      n.some((x) => x.text.includes(t('mc_notif_r_kick_not_logged_in')) && x.buttons.includes(t('mc_notif_open_kick'))),
    ).toBe(true)
  })

  test('twitch refusing a line (a real refusal) is said, not skipped', async () => {
    const p = page()
    const r = rig({ channel: { id: 'c', twitch: 'drd' }, results: { twitch: 'send_failed' } })
    Object.assign(r.scope, { HsNotifs: p.HsNotifs, sendFailWhy: p.sendFailWhy, t })
    await r.submit('hi')
    await flush()
    expect(p.notices().map((x) => x.type)).toEqual(['send-pending'])
  })
})

describe('a send never waits on a login probe that never answers', () => {
  test('past the cap the send goes on; the repeat meanwhile is the same submit, not a lost send', async () => {
    const r = rig({
      channel: { id: 'c', twitch: 'drd', kick: 'drk' }, // an untouched two-leg tab asks its legs first
      results: {},
    })
    const waits = []
    r.scope.setTimeout = (cb, ms) => void waits.push({ cb, ms })
    r.scope.safeSendMessage = () => new Promise(() => {}) // the service worker never answers
    const first = r.submit('hello chat')
    await flush()
    expect(r.wire.twitch.length + r.wire.kick.length).toBe(0)
    const cap = waits.find((w) => w.ms === 4000)
    expect(cap).toBeDefined()
    cap.cb()
    await first
    await flush()
    expect(r.wire.twitch.length + r.wire.kick.length).toBe(1) // it went, once
  })
})
