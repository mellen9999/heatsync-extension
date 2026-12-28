/**
 * A leg you cannot send on because you are not logged in over there is a known state, not a refused
 * send: said once per tab per session, then skipped quietly, named by the send tag no more, and back
 * the moment you log in. A real refusal keeps its failed row. Runs the real leg-unlinked.js and
 * send-targets.js; the wiring into the send path is read from input.js / notifs.js.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ml = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const INPUT = ml('input.js')

// a fresh module per test: the state is the session's
function load() {
  return new Function(
    `${ml('send-targets.js')}\n${ml('leg-unlinked.js')}; return { resolveSendTargets, isUnlinkedResult, legsSkipFor, noteLegUnlinked, probeUnlinkedLegs }`,
  )()
}

const linked = { twitch: true, kick: true, youtube: false }
const chosen = { twitch: true, kick: true } // a merged tab that sends to both (an untouched one sends to one)
const tab = { twitch: true, kick: true, sendTargets: chosen } // a chosen tab skips only the known signed out

// the dual-send tail of input.js, as the wiring does it: a leg's answer is quiet or a failed row
function sendOnce(m, kickAnswer, tab, out) {
  const skip = m.legsSkipFor(tab)
  const targets = m.resolveSendTargets(chosen, linked, { skip })
  if (targets.kick) {
    if (m.isUnlinkedResult('kick', kickAnswer)) m.noteLegUnlinked('kick', tab, (p) => out.notices.push(p))
    else if (kickAnswer !== true) out.rows.push(kickAnswer)
    else out.kickSent++
  }
}

describe('kick signed out on a merged tab', () => {
  test('3 sends: one notice, zero failed rows, the kick leg skipped after the first', () => {
    const m = load()
    const out = { notices: [], rows: [], kickSent: 0 }
    const attempts = []
    for (let i = 0; i < 3; i++) {
      attempts.push(m.resolveSendTargets(chosen, linked, { skip: m.legsSkipFor(tab) }).kick)
      sendOnce(m, 'kick_not_logged_in', 'chan', out)
    }
    expect(out.notices).toEqual(['kick'])
    expect(out.rows).toEqual([])
    expect(attempts).toEqual([true, false, false])
  })

  test('the legs a send reaches stop naming kick; twitch stays', () => {
    const m = load()
    const on = () => {
      const legs = m.resolveSendTargets(chosen, linked, { skip: m.legsSkipFor(tab) })
      return ['twitch', 'kick', 'youtube'].filter((p) => legs[p])
    }
    expect(on()).toEqual(['twitch', 'kick'])
    m.noteLegUnlinked('kick', 'chan', () => {})
    expect(on()).toEqual(['twitch'])
  })

  test('another tab is told once of its own', () => {
    const m = load()
    const said = []
    m.noteLegUnlinked('kick', 'a', (p) => said.push(`a:${p}`))
    m.noteLegUnlinked('kick', 'a', (p) => said.push(`a:${p}`))
    m.noteLegUnlinked('kick', 'b', (p) => said.push(`b:${p}`))
    expect(said).toEqual(['a:kick', 'b:kick'])
  })

  test('logging in brings the leg back, no reload: the next send sends kick', async () => {
    const m = load()
    const out = { notices: [], rows: [], kickSent: 0 }
    sendOnce(m, 'kick_not_logged_in', 'chan', out)
    expect(await m.probeUnlinkedLegs(async () => false)).toBe(false) // still signed out: stays skipped
    expect(m.resolveSendTargets(chosen, linked, { skip: m.legsSkipFor(tab) }).kick).toBe(false)
    expect(await m.probeUnlinkedLegs(async (p) => p === 'kick')).toBe(true) // logged in
    sendOnce(m, true, 'chan', out)
    expect(out.kickSent).toBe(1)
    // and signing out again is told again, once
    sendOnce(m, 'kick_not_logged_in', 'chan', out)
    expect(out.notices).toEqual(['kick', 'kick'])
  })

  test('a probe that throws or answers not-true keeps the leg skipped', async () => {
    const m = load()
    m.noteLegUnlinked('kick', 'chan', () => {})
    await m.probeUnlinkedLegs(async () => {
      throw new Error('worker gone')
    })
    await m.probeUnlinkedLegs(async () => null)
    expect(m.legsSkipFor(tab).has('kick')).toBe(true)
  })
})

describe('what is quiet and what is not', () => {
  test('only the not-logged-in answers go quiet; a refusal of this line keeps its row', () => {
    const m = load()
    expect(m.isUnlinkedResult('kick', 'kick_not_logged_in')).toBe(true)
    expect(m.isUnlinkedResult('twitch', 'auth_failed')).toBe(true)
    for (const r of ['send_failed', 'no_channel', 'kick_unconfirmed', 'timeout', 'queued', 'rejected', false, null])
      expect(m.isUnlinkedResult('kick', r)).toBe(false)
    const out = { notices: [], rows: [], kickSent: 0 }
    sendOnce(m, 'send_failed', 'chan', out)
    sendOnce(m, 'send_failed', 'chan', out)
    expect(out.rows).toEqual(['send_failed', 'send_failed'])
    expect(out.notices).toEqual([])
  })

  test('signed out of every leg: nothing is skipped, the send goes and says the one log-in line', () => {
    const m = load()
    m.noteLegUnlinked('kick', 'chan', () => {})
    m.noteLegUnlinked('twitch', 'chan', () => {})
    const t = m.resolveSendTargets(chosen, linked, { skip: m.legsSkipFor(tab) })
    expect(t.kick && t.twitch).toBe(true)
  })

  test('a retry of one leg is asked for, so it is never skipped', () => {
    expect(INPUT).toContain('resolveSendTargets({ twitch: true, kick: true, youtube: true }, joinedLegs)')
    expect(INPUT).toContain('sendLegsOf(ch, answeredLeg)')
  })
})

describe('wiring', () => {
  test('a refused leg of a merged send goes through the quiet check before it gets a row', () => {
    expect(INPUT).toMatch(
      /!quietUnlinkedLeg\('kick', kickResult, targetChannel, legWasAsked\(ch, 'kick', answered\)\)\s*\)?\s*markLegFailed\(/,
    )
    expect(INPUT).toMatch(
      /!quietUnlinkedLeg\('twitch', twitchResult, targetChannel, legWasAsked\(ch, 'twitch', answered\)\)\s*\)?\s*markLegFailed\(/,
    )
  })
  test('the one line is a toast with the way in, in strings that already exist', () => {
    const notifs = ml('notifs.js')
    expect(notifs).toContain('leg-unlinked-${platform}')
    const en = JSON.parse(readFileSync(join(import.meta.dir, '..', 'src', '_locales', 'en', 'messages.json'), 'utf8'))
    for (const k of [
      'mc_notif_r_kick_not_logged_in',
      'mc_input_auth_failed',
      'mc_notif_open_kick',
      'mc_notif_open_twitch',
    ])
      expect(en[k]).toBeTruthy()
  })
  test('the probe runs before the legs are chosen, and on window focus', () => {
    expect(INPUT).toContain('legsNeedReady(ch, joinedLegs, answeredLeg) &&')
    expect(INPUT).toContain('!(await readyLegsForSend(ch, joinedLegs, answeredLeg))')
    expect(ml('leg-unlinked.js')).toContain('await probeUnlinkedLegs(legLoggedIn)')
    expect(ml('main.js')).toContain('probeUnlinkedLegs(legLoggedIn, 2000)')
  })
})

// someone who never had a twitch login is told to log in, in the login words; "again" is for a login that existed
// and was turned down. the toast, the retry notice and the leg notice all say it the same way.
describe('the twitch sign-in words', () => {
  const EN = JSON.parse(readFileSync(join(import.meta.dir, '..', 'src', '_locales', 'en', 'messages.json'), 'utf8'))
  const key = (result, loggedIn) =>
    new Function('getTwitchLoginAsync', `${ml('leg-unlinked.js')}; return twitchLoginKey`)(async () => ({ loggedIn }))(
      result,
    )

  test('no login on this browser says log in; a login that was refused says log in again', async () => {
    expect(await key('auth_failed', false)).toBe('mc_notif_login_twitch')
    expect(await key('no_user', false)).toBe('mc_notif_login_twitch')
    expect(await key('auth_failed', true)).toBe('mc_input_auth_failed')
    // a name that cannot be read is no refusal of a login
    expect(await key('no_user', true)).toBe('mc_notif_login_twitch')
    expect(EN.mc_notif_login_twitch.message).toBe('log into twitch.tv to chat')
    expect(EN.mc_input_auth_failed.message).toContain('again')
  })

  test('every place that tells a twitch sign-in need asks the helper, none says "failed again" on its own', () => {
    expect(INPUT).not.toMatch(/text: t\('mc_input_auth_failed'\)/)
    const NOTIFS = ml('notifs.js')
    expect(NOTIFS).toMatch(/twitch: \{ text: 'mc_notif_login_twitch'/)
  })
})
