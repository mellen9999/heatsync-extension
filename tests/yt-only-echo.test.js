/**
 * A youtube-only send through heatsync's own route (no tab on the stream to watch) is confirmed by the
 * account's own row coming back, not by the route's "ok": a line youtube took and then dropped (blocked
 * word, held for review) leaves a yellow "?" after the wait, with its retry. A send driven through the
 * stream's own tab is confirmed by that tab, so it ends at once as before.
 */
import { describe, expect, test } from 'bun:test'
import { flush, rig } from './helpers/send-rig.js'

const YT = { id: 'chan1', youtube: 'https://youtube.com/@chan1' }
const mk = (o = {}) => rig({ channel: YT, self: { youtube: ['peanut'] }, ...o })

describe('youtube-only send through heatsync', () => {
  test('route says ok: the send waits for the own row, it is not confirmed yet', async () => {
    const r = mk({ ytViaApi: true })
    await r.submit('gm chat')
    await flush()
    expect(r.wire.youtube).toEqual(['gm chat'])
    expect([...r.pendingSends.values()].map((e) => e.state)).toEqual(['pending'])
  })

  test('the account own row with the same words confirms it; a stranger with the same words does not', async () => {
    const r = mk({ ytViaApi: true })
    await r.submit('hi')
    await flush()
    expect(r.confirmYtEcho({ user: '@someone', text: 'hi' })).toBe(false)
    expect(r.pendingSends.size).toBe(1)
    expect(r.confirmYtEcho({ user: '@peanut', text: 'other words' })).toBe(false)
    expect(r.pendingSends.size).toBe(1)
    expect(r.confirmYtEcho({ user: '@Peanut', text: 'hi' })).toBe(true)
    expect(r.pendingSends.size).toBe(0)
  })

  test('no own row in the wait: the send is marked unconfirmed (the yellow ? and its retry)', async () => {
    const r = mk({ ytViaApi: true })
    await r.submit('lost line')
    await flush()
    const wait = r.timers.at(-1)
    expect(wait.ms).toBe(20000)
    wait.cb()
    expect([...r.pendingSends.values()].map((e) => [e.state, e.failReason || e.reason])).toEqual([
      ['failed', 'no_echo'],
    ])
  })

  test('a send driven through the stream tab is confirmed by that tab at once', async () => {
    const r = mk({ ytViaApi: false })
    await r.submit('via tab')
    await flush()
    expect(r.pendingSends.size).toBe(0)
  })
})
