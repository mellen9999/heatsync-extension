/**
 * The server's kick-sub-event frame passes through the worker to every tab: its gift names are bounded
 * where they enter (at most 50, strings only, each cut to the 50 characters the row draws), whatever the
 * frame holds. Real worker, fake socket.
 */
import { afterEach, expect, test } from 'bun:test'
import { bootSw, disposeAll } from './harness/sw.js'

afterEach(disposeAll)

const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJpZCI6InUxIn0.c2lnbmF0dXJlMQ'
const TAB_URL = 'https://kick.com/zq7'

async function giftFrame(giftees) {
  const sw = await bootSw({
    cookies: [{ name: 'auth', value: TOKEN, domain: 'heatsync.org' }],
    tabs: [{ id: 7, url: TAB_URL }],
  })
  await sw.advance(5_001)
  const ws = await sw.connect()
  ws.receive({
    type: 'kick-sub-event',
    channel: 'zq7',
    eventType: 'gift',
    username: 'Big',
    gifter: 'Big',
    giftees,
    message: 'Big gifted subs!',
  })
  await sw.settle()
  return sw.broadcasts('kick_sub_event').map((m) => m.message)
}

test('ten thousand names: fifty are kept', async () => {
  const [m] = await giftFrame(Array.from({ length: 10_000 }, (_, i) => `n${i}`))
  expect(m.giftees).toHaveLength(50)
  expect(m.giftees[0]).toBe('n0')
})

test('a megabyte name is cut; non-strings are dropped', async () => {
  const [m] = await giftFrame(['x'.repeat(1_000_000), 5, null, { a: 1 }, ['y'], true, '', 'ok'])
  expect(m.giftees).toEqual(['x'.repeat(50), 'ok'])
})

test('not a list: no names, the line still comes through', async () => {
  for (const g of ['a,b', 7, { length: 99999 }, null, undefined]) {
    const [m] = await giftFrame(g)
    expect(m.giftees).toEqual([])
    expect(m.message).toBe('Big gifted subs!')
  }
})

test('a list of names comes through as it was', async () => {
  const [m] = await giftFrame(['a', 'b', 'c'])
  expect(m.giftees).toEqual(['a', 'b', 'c'])
})
