// a went-live notification names who and where, never a viewer count: a stream that just started always
// reads ~20, which says nothing. Executed in the real service worker (tests/harness/sw.js).
import { afterEach, expect, test } from 'bun:test'
import { bootSw, disposeAll } from './harness/sw.js'

afterEach(disposeAll)

test('the live notification carries the name and the platform, and no viewer count', async () => {
  const sw = await bootSw()
  await sw.eval(
    `fireLiveNotificationFromStream({ displayName: 'Wollip', viewerCount: 21, profileImageUrl: '' }, 'wollip', 'twitch')`,
  )
  await sw.settle()
  const made = sw.notifications()
  expect(made).toHaveLength(1)
  const { opts } = made[0]
  expect(opts.title).toContain('Wollip')
  expect(opts.message).toBe('Twitch')
  expect(JSON.stringify(opts)).not.toMatch(/21|viewer/i)
})
