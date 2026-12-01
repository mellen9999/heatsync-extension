/**
 * "reset all" with the went-live mode already on its default flipped it to "picked": the
 * background refused the save (signed out), and the roll-back wrote the OPPOSITE of the
 * value, not the one it had (e2e s28, red from 11-29). The push switch had the same hole.
 */
import { describe, expect, test } from 'bun:test'
import { SETTINGS } from '../src/lib/settings-schema.js'
import { mainSource } from './main-src.js'

const fnOf = (src, name) => {
  const a = src.indexOf(`function ${name}(`)
  const b = src.indexOf('\n}\n', a)
  if (a < 0 || b < 0) throw new Error(`carve: ${name}`)
  return src.slice(a, b + 3)
}
const mk = (state) => {
  const src = mainSource()
  const a = src.indexOf('async function _bgSettingCall(')
  const body = src.slice(a, src.indexOf('\n}\n', a) + 3)
  const sets = []
  const call = new Function(
    'safeSendMessage',
    'setSetting',
    'currentTab',
    'renderSettingsTab',
    'showToast',
    't',
    `${body}\nreturn _bgSettingCall`,
  )(
    async () => state.resp,
    (k, v) => sets.push([k, v]),
    'x',
    () => {},
    () => {},
    (k) => k,
  )
  return { call, sets }
}

describe('a refused server-backed save puts back the value it had', () => {
  const mode = SETTINGS.find((d) => d.key === 'hs_golive_mode')
  test('a write that changes nothing is not sent and not rolled back', async () => {
    const { call, sets } = mk({ resp: { ok: false, error: 'auth_required' } })
    await call(mode, { type: 'golive_mode', mode: 'all' }, 'all', 'all')
    expect(sets).toEqual([])
  })
  test('a refused change goes back to the previous value, not the opposite', async () => {
    const { call, sets } = mk({ resp: { ok: false, error: 'auth_required' } })
    await call(mode, { type: 'golive_mode', mode: 'picked' }, 'picked', 'all')
    expect(sets).toEqual([['hs_golive_mode', 'all']])
  })
  test('both appliers hand it the previous value', () => {
    const src = mainSource()
    expect(src).toContain("_bgSettingCall(def, { type: 'golive_mode', mode: v }, v, prev)")
    expect(src).toContain("_bgSettingCall(def, { type: 'push_set', on: v === true }, v, prev)")
    expect(src).toContain('applier(v, def, false, false, prev)')
  })
})

describe('reset all covers the whole registry', () => {
  test('every setting with a default is reset unless it is marked noReset', () => {
    const set = []
    new Function(
      'SETTINGS',
      'setSetting',
      'renderSettingsTab',
      `${fnOf(mainSource(), 'resetSettingsToDefaults')}\nreturn resetSettingsToDefaults`,
    )(
      SETTINGS,
      (k) => set.push(k),
      () => {},
    )()
    const want = SETTINGS.filter((d) => d.key && 'default' in d && !d.noReset).map((d) => d.key)
    expect(set.sort()).toEqual(want.sort())
    expect(set).toContain('hs_golive_mode')
  })
})
