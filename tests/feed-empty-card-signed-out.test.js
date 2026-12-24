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

function card({ token, localFollows = false, saved = [] } = {}) {
  const t = (k) => k
  return new Function(
    'document',
    't',
    'hsAuthToken',
    'hsLocalFollowMode',
    'hsLocalFollows',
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
    saved,
    'https://heatsync.org/login',
    () => [],
    () => {},
    {},
  )
}

const buttons = (c) => [...c.querySelectorAll('.hs-mc-empty-actions > *')].map((b) => b.textContent)

test('signed out: nobody you follow has posted, no login button in the actions, login is a small note', () => {
  const c = card({ token: null })
  expect(c.querySelector('.hs-mc-empty-title').textContent).toBe('mc_feed_follows_empty')
  expect(buttons(c)).toEqual(['mc_feed_see_hot', 'mc_social_discover_people', 'mc_social_post_something'])
  // the one link in the actions is what's hot on the site, never the login
  expect([...c.querySelectorAll('.hs-mc-empty-actions a')].map((x) => x.getAttribute('href'))).toEqual([
    'https://heatsync.org/feed',
  ])
  const note = c.querySelector('.hs-mc-empty-note')
  expect(note.textContent).toContain('mc_social_home_note')
  expect(note.querySelector('a').getAttribute('href')).toBe('https://heatsync.org/login')
})

test('signed out with a twitch login in the browser: what is hot leads, import follows next, on the device', () => {
  const c = card({ token: null, localFollows: true, saved: [{ id: '1', username: 'a' }] })
  expect(buttons(c)).toEqual([
    'mc_feed_see_hot',
    'mc_social_import_follows',
    'mc_social_discover_people',
    'mc_social_post_something',
  ])
  expect([...c.querySelectorAll('.hs-mc-empty-btn.primary')].map((b) => b.textContent)).toEqual(['mc_feed_see_hot'])
})

test('signed in: see what is hot, import, discover, post, no login note', () => {
  const c = card({ token: 'tok' })
  expect(c.querySelector('.hs-mc-empty-title').textContent).toBe('mc_feed_follows_empty')
  expect(buttons(c)).toEqual([
    'mc_feed_see_hot',
    'mc_social_import_follows',
    'mc_social_discover_people',
    'mc_social_post_something',
  ])
  expect(c.querySelector('.hs-mc-empty-note')).toBeNull()
})

test("what's hot is a link to the site's hot feed in a new tab: the feed here stays the people you follow", () => {
  const a = card({ token: 'tok' }).querySelector('.hs-mc-empty-btn.primary')
  expect(a.tagName).toBe('A')
  expect(a.getAttribute('href')).toBe('https://heatsync.org/feed')
  expect(a.getAttribute('target')).toBe('_blank')
  expect(a.getAttribute('rel')).toBe('noopener noreferrer')
})

// the three states of an empty follows feed say different true things
test('signed out, nobody followed on this device: says it is signed out and the feed is the device follows', () => {
  const c = card({ token: false, localFollows: true, saved: [] })
  expect(c.querySelector('.hs-mc-empty-title').textContent).toBe('mc_feed_signed_out_empty')
  expect(c.querySelector('.hs-mc-empty-sub').textContent).toBe('mc_feed_signed_out_sub')
  // import twitch follows is offered, what is hot stays one link, and the log in is the foot's link to the login url
  expect(buttons(c)).toEqual([
    'mc_feed_see_hot',
    'mc_social_import_follows',
    'mc_social_discover_people',
    'mc_social_post_something',
  ])
  expect(c.querySelector('.hs-mc-empty-note a').getAttribute('href')).toBe('https://heatsync.org/login')
})

test('signed out with follows on the device but no posts: nobody you follow has posted yet', () => {
  const c = card({ token: false, localFollows: true, saved: [{ id: '1', username: 'a' }] })
  expect(c.querySelector('.hs-mc-empty-title').textContent).toBe('mc_feed_follows_empty')
  expect(c.querySelector('.hs-mc-empty-sub').textContent).toBe('mc_social_home_sub')
})

test('signed in with no posts: nobody you follow has posted yet, never the signed out words', () => {
  const c = card({ token: 'tok', localFollows: false, saved: [] })
  expect(c.querySelector('.hs-mc-empty-title').textContent).toBe('mc_feed_follows_empty')
  expect(c.querySelector('.hs-mc-empty-sub').textContent).toBe('mc_social_no_posts_sub')
})
