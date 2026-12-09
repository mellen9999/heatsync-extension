import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'emotes.js'), 'utf8')

describe('emote picker search', () => {
  test("7tv results are heatsync's catalog answer (webp, scan flags), never a url this file builds (avif is slow to decode)", () => {
    const fn = src.slice(src.indexOf('async function mcSearch7tvApi'), src.indexOf('async function mcSearchFfzApi'))
    expect(fn).toContain("catalogPage('7tv'")
    expect(fn).not.toContain('cdn.7tv.app')
    expect(fn).not.toContain('.avif')
  })

  test('load more keeps paging when a page adds no new name — one tile per name made it look dead', () => {
    expect(src).toContain('mcProviderEmptyRun')
    expect(src).toContain('MC_EMPTY_PAGES_MAX')
    expect(src).toMatch(/if \(!newNames && page > 1 && !mcProviderExhausted\[p\]\)/)
  })
})

describe('picker tile fallback', () => {
  test('a failed 7tv tile retries once through the heatsync proxy', () => {
    expect(src).toContain("im.dataset.hsFb = '1'")
    expect(src).toContain('/api/emote-proxy?url=')
  })
})

describe('picker read-ahead', () => {
  test('7tv reads the next page ahead and the click consumes it', () => {
    expect(src).toContain("const MC_PREFETCH_AHEAD = new Set(['7tv'])")
    expect(src).toContain('mcPrefetchAhead(p, q, page + 1)')
    expect(src).toMatch(/ahead\.q === q && ahead\.page === page \? ahead\.promise/)
  })
})
