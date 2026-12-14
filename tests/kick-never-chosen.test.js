/**
 * Never tell someone to log in to a platform they did not choose to send to. An untouched twitch+kick tab sends to a
 * twitch leg you are logged in on, even when kick is live, signed out or unknown; kick's "not logged in" is said only
 * when kick was turned on by the person (or a line from kick was answered). Runs the real leg-unlinked.js.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ml = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')

function load({ twitchToken = true } = {}) {
  const emitted = []
  const m = new Function(
    'HsNotifs',
    'updateSendStrip',
    'getTwitchAuthToken',
    `${ml('send-targets.js')}\n${ml('leg-unlinked.js')}; return { resolveSendTargets, legsSkipFor, legWasAsked, seedUnlinkedLegs, quietUnlinkedLeg }`,
  )(
    { emit: (name) => emitted.push(name) },
    () => {},
    () => (twitchToken ? 'tok' : ''),
  )
  return { m, emitted }
}

const tab = (sendTargets) => ({ id: 'a', twitch: 'nl_kripp', kick: 'nl_kripp', sendTargets })
const pick = (m, ch, live) => {
  const r = m.resolveSendTargets(ch.sendTargets, { twitch: true, kick: true }, { skip: m.legsSkipFor(ch), live })
  return Object.keys(r).filter((k) => r[k])
}

describe('untouched twitch+kick tab, twitch logged in', () => {
  test('kick unknown (probe answered nothing), kick live, twitch live unknown: twitch', async () => {
    const { m } = load()
    await m.seedUnlinkedLegs(
      ['twitch', 'kick'],
      async () => false,
      async () => false,
    )
    expect(pick(m, tab(undefined), new Set(['kick']))).toEqual(['twitch'])
  })

  test('kick signed out: twitch', async () => {
    const { m } = load()
    await m.seedUnlinkedLegs(
      ['kick'],
      async (p) => p === 'kick',
      async () => false,
    )
    expect(pick(m, tab(undefined), new Set(['kick']))).toEqual(['twitch'])
  })

  test('kick proven logged in and live: kick keeps the live-first turn', async () => {
    const { m } = load()
    await m.seedUnlinkedLegs(
      ['kick'],
      async () => false,
      async (p) => p === 'kick',
    )
    expect(pick(m, tab(undefined), new Set(['kick']))).toEqual(['kick'])
  })

  test('no twitch login either: nothing is hedged, the shared rule decides', () => {
    const { m } = load({ twitchToken: false })
    expect(pick(m, tab(undefined), new Set(['kick']))).toEqual(['kick'])
  })

  test('a chosen tab is not hedged', () => {
    const { m } = load()
    expect(pick(m, tab({ twitch: false, kick: true }), null)).toEqual(['kick'])
  })
})

describe('kick login is said only when asked for', () => {
  test('default or handoff leg: remembered, no toast', () => {
    const { m, emitted } = load()
    const ch = tab(undefined)
    expect(m.legWasAsked(ch, 'kick', null)).toBe(false)
    expect(m.quietUnlinkedLeg('kick', 'kick_not_logged_in', 'a', m.legWasAsked(ch, 'kick', null))).toBe(true)
    expect(emitted).toEqual([])
    expect(m.legsSkipFor(tab({ twitch: true, kick: true })).has('kick')).toBe(true)
  })

  test('kick turned on by the person: said once', () => {
    const { m, emitted } = load()
    const ch = tab({ twitch: true, kick: true })
    for (let i = 0; i < 3; i++) m.quietUnlinkedLeg('kick', 'kick_not_logged_in', 'a', m.legWasAsked(ch, 'kick', null))
    expect(emitted).toEqual(['leg-unlinked-kick'])
  })

  test('a reply to a kick line counts as asking', () => {
    const { m } = load()
    expect(m.legWasAsked(tab(undefined), 'kick', { platform: 'kick' })).toBe(true)
  })
})
