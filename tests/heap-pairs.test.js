/**
 * The extension's own heap is read as pairs: an ext-off and an ext-on browser on the same page at the
 * same moment, judged on the median of the per-pair differences (scripts/lib/heap-pairs.ts).
 *
 * It exists because the nightly judged ext-on minus ext-off with the two sides read minutes apart:
 * twitch's directory alone reads 3.9-5.2MB from one load to the next, so that swing - the page's, not
 * ours - was the whole margin against a 5MB budget and the job was red nine nights in ten.
 */
import { describe, expect, test } from 'bun:test'
import { median, read } from '../scripts/lib/heap-pairs.ts'

// five pairs of one page: each browser's own page swings by MBs, the extension's share does not
const steady = [
  { off: 31.9, on: 35.2 },
  { off: 36.8, on: 40.1 },
  { off: 33.0, on: 36.4 },
  { off: 38.6, on: 41.8 },
  { off: 34.1, on: 37.5 },
]

describe('the extension heap, read as pairs', () => {
  test('the page swing between pairs does not reach the reading, the extension share does', () => {
    const r = read(steady, 5)
    expect(r.median).toBeCloseTo(3.3, 5)
    expect(r.spread).toBeLessThan(0.25)
    const swing = Math.max(...steady.map((p) => p.off)) - Math.min(...steady.map((p) => p.off))
    expect(swing).toBeGreaterThan(5)
  })

  test('a real growth of the extension shifts every pair, so the median moves with it', () => {
    const grown = steady.map((p) => ({ off: p.off, on: p.on + 2 }))
    expect(read(grown, 5).median).toBeCloseTo(5.3, 5)
  })

  test('one wild pair does not move the median', () => {
    const wild = [...steady.slice(0, 4), { off: 30, on: 52 }]
    expect(read(wild, 5).median).toBeCloseTo(3.3, 5)
    expect(read(wild, 5).spread).toBeGreaterThan(18)
  })

  test('too few pairs is an error, not a reading', () => {
    expect(() => read(steady.slice(0, 4), 5)).toThrow(/too few/)
  })

  test('a side with no number is an error, never a reading of zero', () => {
    expect(() => read([...steady.slice(0, 4), { off: 33, on: Number.NaN }], 5)).toThrow(/no number/)
    expect(() => read([...steady.slice(0, 4), { off: undefined, on: 33 }], 5)).toThrow(/no number/)
  })

  test('median of an even count is the mean of the middle two', () => {
    expect(median([1, 2, 3, 10])).toBe(2.5)
  })
})
