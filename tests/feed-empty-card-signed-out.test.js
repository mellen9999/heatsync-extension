// the empty feed card of a signed-out browser leads with what to do here (follow people, post), not "log in".
// the login is one small line at the foot. Real code: _renderFeedEmptyCard + _feedImportFollowsBtn out of social.js.
import { beforeEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'social.js'), 'utf8')
const start = SRC.indexOf('function _renderFeedEmptyCard()')
const end = SRC.indexOf('// Tear down virtual scroll state', start)
const CARD = SRC.slice(start, end)

let win
beforeEach(() => {
  win = new Window()
})

function card({ token, localFollows = false } = {}) {
  const t = (k) => k
  return new Function(
    'document',
    't',
    'hsAuthToken',
    'hsLocalFollowMode',
    'HS_LOGIN_URL',
    'getSetting',
    'setSetting',
    'cleanup',
    `${CARD}\nreturn _renderFeedEmptyCard()`,
  )(
    win.document,
    t,
    token,
    () => localFollows,
    'https://heatsync.org/login',
    () => [],
    () => {},
    {},
  )
}

const buttons = (c) => [...c.querySelectorAll('.hs-mc-empty-actions > *')].map((b) => b.textContent)

test('signed out: the title says what to do, no login button in the actions, login is a small note', () => {
  const c = card({ token: null })
  expect(c.querySelector('.hs-mc-empty-title').textContent).toBe('mc_social_empty_title')
  expect(buttons(c)).toEqual(['mc_social_discover_people', 'mc_social_post_something'])
  expect(c.querySelector('.hs-mc-empty-actions a')).toBeNull()
  const note = c.querySelector('.hs-mc-empty-note')
  expect(note.textContent).toContain('mc_social_home_note')
  expect(note.querySelector('a').getAttribute('href')).toBe('https://heatsync.org/login')
})

test('signed out with a twitch login in the browser: import follows leads, on the device', () => {
  const c = card({ token: null, localFollows: true })
  expect(buttons(c)).toEqual(['mc_social_import_follows', 'mc_social_discover_people', 'mc_social_post_something'])
  expect(c.querySelector('.hs-mc-empty-btn.primary').textContent).toBe('mc_social_import_follows')
})

test('signed in: unchanged — import, discover, post, no login note', () => {
  const c = card({ token: 'tok' })
  expect(c.querySelector('.hs-mc-empty-title').textContent).toBe('mc_social_no_posts')
  expect(buttons(c)).toEqual(['mc_social_import_follows', 'mc_social_discover_people', 'mc_social_post_something'])
  expect(c.querySelector('.hs-mc-empty-note')).toBeNull()
})
