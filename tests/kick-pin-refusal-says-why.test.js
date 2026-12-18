/**
 * the pin control stays on a kick mod's row (the server is being opened to kick mods), but until it is, the
 * server answers "not a moderator" to a kick mod: "only mods can pin here" told someone who IS a mod
 * nothing true. On a kick room the refusal says how it is for now.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'pin-bar.js'), 'utf8')
const fn = SRC.slice(SRC.indexOf('function pinFail'), SRC.indexOf('function pinCall'))

function run(res, room) {
  const toasts = []
  const opened = []
  new Function(
    'showToast',
    't',
    'window',
    'PIN_RELINK_URLS',
    `${fn}; pinFail(${JSON.stringify(res)}, ${JSON.stringify(room)})`,
  )(
    (m, kind) => toasts.push([m, kind]),
    (k) => k,
    { open: (...a) => opened.push(a) },
    { twitch: 'x', kick: 'y' },
  )
  return { toasts, opened }
}

describe('pin refused as "not a moderator"', () => {
  test('on a kick room it says how it is for now', () => {
    expect(run({ ok: false, error: 'not_moderator' }, 'kick/somechannel').toasts).toEqual([
      ['mc_pin_denied_kick', 'error'],
    ])
  })
  test('on a twitch room it is the same words as before', () => {
    expect(run({ ok: false, error: 'not_moderator' }, 'twitch/somechannel').toasts).toEqual([
      ['mc_pin_denied', 'error'],
    ])
  })
  test('the other refusals do not change on kick', () => {
    expect(run({ ok: false, error: 'not_archived' }, 'kick/c').toasts).toEqual([['mc_pin_retry', 'error']])
    expect(run({ ok: false, error: 'auth_required' }, 'kick/c').toasts).toEqual([['mc_mod_needs_account', 'error']])
    expect(run({ ok: false }, 'kick/c').toasts).toEqual([['mc_pin_failed', 'error']])
  })
  test('the control is still offered to a kick mod (it is not hidden)', () => {
    const can = SRC.slice(SRC.indexOf('function pinCanAct'), SRC.indexOf('// the room a chat row'))
    expect(can).toContain('isKickModForSync(c)')
  })
})
