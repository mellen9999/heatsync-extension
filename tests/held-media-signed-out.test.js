// the picture a live frame held back (media_held scan_pending) is asked for through api_fetch with auth: true.
// Signed out there is no token: the read goes out with no Authorization, answers, and never takes a login path.
import { afterEach, describe, expect, test } from 'bun:test'
import { bootSw, disposeAll, json, tabSender } from './harness/sw.js'

afterEach(disposeAll)

const TAB_URL = 'https://www.twitch.tv/vorbo'
const tab = tabSender(7, TAB_URL)
const URL_MEDIA = 'https://heatsync.org/api/messages/00004a/media'
const authOf = (c) => c.headers?.Authorization ?? c.headers?.authorization
const signedOut = () => bootSw({ cookies: [], tabs: [{ id: 7, url: TAB_URL }] })
const body = {
  media: [{ id: 1, type: 'image', url: 'https://heatsync.org/uploads/a.webp', width: 800, height: 600 }],
  media_url: 'https://heatsync.org/uploads/a.webp',
  media_type: 'image',
  thumbnail_url: null,
  media_width: 800,
  media_height: 600,
}

describe('the held picture read, signed out', () => {
  test('one GET, no Authorization, the route body comes back as {ok, data} for the box to fill from', async () => {
    const sw = await signedOut()
    sw.net.on(URL_MEDIA, json(body))
    const reply = await sw.send({ type: 'api_fetch', path: '/api/messages/00004a/media', auth: true }, tab)
    expect(reply).toEqual({ ok: true, data: body })
    const calls = sw.net.calls.filter((c) => c.url.includes('/media'))
    expect(calls).toHaveLength(1)
    expect(authOf(calls[0])).toBeFalsy()
  })

  test('a 403 login_required is one read and a plain {ok:false, status:403}: no retry loop, the box keeps "show"', async () => {
    const sw = await signedOut()
    sw.net.on(
      URL_MEDIA,
      () => new Response(JSON.stringify({ error: 'log in to view this', code: 'login_required' }), { status: 403 }),
    )
    const reply = await sw.send({ type: 'api_fetch', path: '/api/messages/00004a/media', auth: true }, tab)
    expect(reply).toMatchObject({ ok: false, status: 403, code: 'login_required' })
    expect(sw.net.calls.filter((c) => c.url.includes('/media'))).toHaveLength(1)
  })
})
