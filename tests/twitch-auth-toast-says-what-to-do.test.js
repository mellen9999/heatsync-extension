import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * A new viewer not logged in to twitch presses Enter and gets one toast. It used to say "not logged in" (what is
 * wrong, not what to do); it now says "log into twitch.tv to chat", the words the toast already carried for itself.
 */
const ROOT = join(import.meta.dir, '..', 'src')
const INPUT = readFileSync(join(ROOT, 'multichat', 'input.js'), 'utf8')
const NOTIFS = readFileSync(join(ROOT, 'multichat', 'notifs.js'), 'utf8')
const EN = JSON.parse(readFileSync(join(ROOT, '_locales', 'en', 'messages.json'), 'utf8'))

test('a send with no twitch session raises the toast with its own words, not "not logged in"', () => {
  const emits = [...INPUT.matchAll(/HsNotifs\.emit\('twitch-auth-required', (\{[^}]*\})\)/g)].map((m) => m[1])
  expect(emits.length).toBeGreaterThanOrEqual(3)
  for (const data of emits) expect(data).not.toContain('mc_input_not_logged_in')
  const type = NOTIFS.slice(NOTIFS.indexOf("registerType('twitch-auth-required'"))
  expect(type.slice(0, 600)).toContain("el.textContent = data.text || t('mc_notif_login_twitch')")
  expect(EN.mc_notif_login_twitch.message).toBe('log into twitch.tv to chat')
})
