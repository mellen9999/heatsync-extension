// CI cuts scripts/render-extension.ts into RENDER_SHARD=i/n jobs. A section that lands in no shard is a
// check that quietly stopped running; one that lands in two runs twice. Both are held here.
import { describe, expect, test } from 'bun:test'
import { inShard, parseShard } from '../scripts/render/shard'

describe('render shards', () => {
  test('unset means the whole suite', () => {
    expect(parseShard(undefined)).toBeNull()
    expect(parseShard('')).toBeNull()
    expect(inShard(7, null)).toBe(true)
  })

  test('every section is in exactly one shard, for every shard count', () => {
    for (const total of [1, 2, 3, 4, 7]) {
      for (let k = 0; k < 60; k++) {
        const owners = Array.from({ length: total }, (_, i) => i + 1).filter((index) => inShard(k, { index, total }))
        expect(owners.length, `section ${k} of ${total} shards`).toBe(1)
      }
    }
  })

  test('every shard of the real 35 units (42 sections, 8 of them one) gets a share, never nothing', () => {
    for (const index of [1, 2, 3, 4]) {
      const mine = Array.from({ length: 35 }, (_, k) => k).filter((k) => inShard(k, { index, total: 4 }))
      expect(mine.length).toBeGreaterThanOrEqual(8)
    }
  })

  test('a malformed shard is an error, not a quiet full run', () => {
    for (const bad of ['0/3', '4/3', '1', 'a/b', '1/0', '2/3/4']) expect(() => parseShard(bad), bad).toThrow()
    expect(parseShard('2/3')).toEqual({ index: 2, total: 3 })
  })
})
