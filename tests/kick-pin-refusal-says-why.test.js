/**
 * the server lets a kick moderator pin (it asks kick.com whether they moderate that channel). Two refusals
 * exist and each says its own thing: not a moderator = "only mods can pin here" (true on kick now), and
 * kick.com not answering (503) = a try-again line that says kick could not be asked, never a "no".
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bgSource } from './bg-src.js'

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

describe('the two refusals', () => {
  test('not a moderator: the same words on kick and twitch', () => {
    for (const room of ['kick/c', 'twitch/c']) {
      expect(run({ ok: false, error: 'not_moderator' }, room).toasts).toEqual([['mc_pin_denied', 'error']])
    }
  })
  test('kick could not be asked: its own try-again line on a kick room', () => {
    expect(run({ ok: false, error: 'platform_unreachable' }, 'kick/c').toasts).toEqual([
      ['mc_pin_kick_unasked', 'error'],
    ])
  })
  test('on a twitch room an unreachable answer stays the generic failure', () => {
    expect(run({ ok: false, error: 'platform_unreachable' }, 'twitch/c').toasts).toEqual([['mc_pin_failed', 'error']])
  })
  test('the other refusals are unchanged', () => {
    expect(run({ ok: false, error: 'not_archived' }, 'kick/c').toasts).toEqual([['mc_pin_retry', 'error']])
    expect(run({ ok: false, error: 'auth_required' }, 'kick/c').toasts).toEqual([['mc_mod_needs_account', 'error']])
    expect(run({ ok: false }, 'kick/c').toasts).toEqual([['mc_pin_failed', 'error']])
  })
})

describe('the background', () => {
  const BG = bgSource()
  const at = BG.indexOf("message.type === 'pin'")
  const pin = BG.slice(at, BG.indexOf("message.type === 'chat_settings'", at))
  test('a 503 from the pin route answers platform_unreachable; a 403 stays not_moderator', () => {
    expect(pin).toMatch(/res\.status === 503\)[\s\S]{0,200}'platform_unreachable'/)
    expect(pin).toMatch(/res\.status === 403\)[\s\S]{0,80}'not_moderator'/)
  })
  test('the control is still offered to a kick mod', () => {
    const can = SRC.slice(SRC.indexOf('function pinCanAct'), SRC.indexOf('// the room a chat row'))
    expect(can).toContain('isKickModForSync(c)')
  })
})
