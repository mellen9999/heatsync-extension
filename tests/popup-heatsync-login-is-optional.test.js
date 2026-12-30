import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * A new person's first look at the toolbar popup said "not signed in — set up heatsync →", which reads as
 * required setup. Reading and chatting need no heatsync account, so the line says it is optional, in every locale.
 */
const ROOT = join(import.meta.dir, '..')
const read = (l) => JSON.parse(readFileSync(join(ROOT, 'src', '_locales', l, 'messages.json'), 'utf8'))
const LOCALES = readdirSync(join(ROOT, 'src', '_locales'))

test('the popup line says the heatsync login is optional', () => {
  expect(read('en').popup_not_signed_in.message).toBe('optional — ')
  expect(read('en').popup_setup_link.message).toBe('set up heatsync →')
  const html = readFileSync(join(ROOT, 'chrome', 'popup.html'), 'utf8')
  expect(html).toContain('data-i18n="popup_not_signed_in"')
})

test('every locale changed the word, not just english', () => {
  const words = new Set()
  for (const l of LOCALES) {
    const m = read(l).popup_not_signed_in.message
    expect(m.endsWith(' — '), l).toBe(true)
    expect(m.length, l).toBeGreaterThan(3)
    words.add(m)
  }
  expect(words.size).toBeGreaterThan(25)
})

test('chrome/_locales carries the same words as src/_locales', () => {
  for (const l of LOCALES) {
    const a = read(l)
    const b = JSON.parse(readFileSync(join(ROOT, 'chrome', '_locales', l, 'messages.json'), 'utf8'))
    for (const k of ['popup_not_signed_in', 'mc_ph_login_kick', 'mc_tour_send_t', 'mc_tour_send_d']) {
      expect(b[k], `${l} ${k}`).toEqual(a[k])
    }
    expect(b.mc_tour_hide_t, l).toBeUndefined()
  }
})
