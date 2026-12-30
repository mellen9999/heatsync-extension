import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { composerNeedsLogin } from '../src/lib/utils.js'

/**
 * A new viewer who is not logged in to twitch sees "log in · type to chat" in the box. They log in (the
 * site's own login box, or another tab) and come back: the words must not still say "log in". The hint is read
 * again when the box takes focus or the window does. Real code, sliced out of input.js.
 */
const ROOT = join(import.meta.dir, '..', 'src', 'multichat')
const INPUT = readFileSync(join(ROOT, 'input.js'), 'utf8')
const MAIN = readFileSync(join(ROOT, 'main.js'), 'utf8')
const SLICE = INPUT.slice(
  INPUT.indexOf('let _loginHintShown = false'),
  INPUT.indexOf('function updateInputPlaceholder() {'),
)

// the rig's t() says each key and its arguments; the hint is the login words, then the lead
const LOGIN = 'mc_notif_login_twitch:' // the rig's host is twitch: the hint names the site

function rig({ cookie = false } = {}) {
  const st = { cookie, kick: null, said: [], kickAsks: 0, hostPlatform: 'twitch', hsAuthToken: false }
  const make = new Function(
    'st',
    'composerNeedsLogin',
    't',
    `let hostPlatform = st.hostPlatform
    let hsAuthToken = st.hsAuthToken
    const getTwitchAuthToken = () => (st.cookie ? 'tok' : null)
    let _kickHostSession = st.kick
    function _refreshKickHostSession() { st.kickAsks++ }
    function updateInputPlaceholder() { _loginHintShown = false; st.said.push(_composerLoginHint() || 'send to #chan') }
    ${SLICE}
    return { refreshLoginHint, updateInputPlaceholder }`,
  )
  const api = make(st, composerNeedsLogin, (k, a) => `${k}:${(a || []).join()}`)
  return { st, ...api }
}

describe('the login hint is read again when the viewer comes back', () => {
  test('logged out: the box says log in; after a login the next focus says send', () => {
    const r = rig()
    r.updateInputPlaceholder()
    expect(r.st.said.at(-1)).toBe(LOGIN)
    r.st.cookie = true // the viewer logged in on twitch
    r.refreshLoginHint()
    expect(r.st.said.at(-1)).toBe('send to #chan')
  })

  test('still logged out: focusing the box re-asks and still says log in', () => {
    const r = rig()
    r.updateInputPlaceholder()
    r.refreshLoginHint()
    expect(r.st.said).toEqual([LOGIN, LOGIN])
  })

  test('nothing is redrawn when the hint was never up (a logged-in viewer pays nothing per focus)', () => {
    const r = rig({ cookie: true })
    r.updateInputPlaceholder()
    r.refreshLoginHint()
    r.refreshLoginHint()
    expect(r.st.said).toEqual(['send to #chan'])
    expect(r.st.kickAsks).toBe(0)
  })

  test('kick asks the background again, whose answer repaints it', () => {
    const r = rig()
    r.updateInputPlaceholder()
    r.refreshLoginHint()
    expect(r.st.kickAsks).toBe(1)
  })
})

describe('wiring', () => {
  test('the box refreshes the hint on focus, and the window on focus', () => {
    expect(INPUT).toContain("input.addEventListener('focus', refreshLoginHint)")
    const focus = MAIN.slice(MAIN.indexOf('// 3b. Back from logging in'), MAIN.indexOf('// 5. Re-poll live status'))
    expect(focus).toContain('refreshLoginHint()')
  })
})
