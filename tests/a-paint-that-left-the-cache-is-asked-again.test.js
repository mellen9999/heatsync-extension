/**
 * A chatter's paint is asked for again whenever one of their rows is built and it is not in the
 * cache. It used to ride the 7TV lookup (queueMcCosmeticsLookup), which only fires while the 7TV
 * answer is missing: a chatter with a cached 7TV answer whose paint was evicted or had expired was
 * never asked about again, and every row built after drew them plain (ext 1.7.221, "paints keep
 * breaking"). Source-level: buildMessageDiv is far too wired to run standalone.
 */
import { describe, expect, test } from 'bun:test'
import { mainSource } from './main-src.js'

const SRC = mainSource()
const start = SRC.indexOf('function buildMessageDiv(')
const body = SRC.slice(start, SRC.indexOf('const hsPaint =', start))

describe('buildMessageDiv asks for the paint itself', () => {
  test('the twitch-space id is queued outside the 7TV gate', () => {
    expect(start).toBeGreaterThan(-1)
    expect(body).toMatch(/queuePaintLookup\(uidTwitch\)/)
    const gate = body.indexOf('if (mcCosmeticsNeedLookup(uidTwitch)) queueMcCosmeticsLookup(uidTwitch)')
    expect(body.indexOf('queuePaintLookup(uidTwitch)')).toBeGreaterThan(gate)
  })

  test("a kick or youtube chatter's own paint id is queued too", () => {
    expect(body).toMatch(/if \(m\.hsPaintUid\) queuePaintLookup\(m\.hsPaintUid\)/)
  })
})
