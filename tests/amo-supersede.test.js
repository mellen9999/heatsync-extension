import { describe, expect, test } from 'bun:test'
import { disableOlderPending } from '../scripts/lib/amo-supersede.js'

const quiet = () => {}
const ver = (id, version, status, is_disabled = false) => ({ id, version, is_disabled, file: { status } })
const json = (body, status = 200) => new Response(JSON.stringify(body), { status })

// a fake amo: lists `results`, records every PATCH
function fake(results, { listStatus = 200, patchStatus = 200 } = {}) {
  const patched = []
  const request = async (method, url, opts = {}) => {
    if (method === 'GET') return listStatus === 200 ? json({ results }) : json({}, listStatus)
    patched.push({ url, body: JSON.parse(opts.body) })
    return json({}, patchStatus)
  }
  return { request, patched }
}

describe('a new amo version replaces the older reviews still waiting', () => {
  test('disables every older unreviewed version, never the new one', async () => {
    const f = fake([ver(3, '1.7.3', 'unreviewed'), ver(2, '1.7.2', 'unreviewed'), ver(1, '1.7.1', 'public')])
    const done = await disableOlderPending(f.request, 'slug', 3, quiet)
    expect(done).toEqual(['1.7.2'])
    expect(f.patched).toHaveLength(1)
    expect(f.patched[0].url).toContain('/versions/2/')
    expect(f.patched[0].body).toEqual({ is_disabled: true })
  })

  test('leaves approved and already-disabled versions alone', async () => {
    const f = fake([
      ver(9, 'n', 'unreviewed'),
      ver(8, 'a', 'public'),
      ver(7, 'b', 'disabled'),
      ver(6, 'c', 'unreviewed', true),
    ])
    expect(await disableOlderPending(f.request, 'slug', 9, quiet)).toEqual([])
    expect(f.patched).toEqual([])
  })

  test('a failed list or a failed disable never throws (the release is already submitted)', async () => {
    expect(await disableOlderPending(fake([], { listStatus: 503 }).request, 'slug', 1, quiet)).toEqual([])
    const f = fake([ver(2, 'n', 'unreviewed'), ver(1, 'o', 'unreviewed')], { patchStatus: 403 })
    expect(await disableOlderPending(f.request, 'slug', 2, quiet)).toEqual([])
    expect(f.patched).toHaveLength(1)
  })
})
