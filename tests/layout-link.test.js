import { describe, expect, test } from 'bun:test'
import { mcLayoutBuild, mcLayoutLink, mcLayoutParse, mcLayoutYtUrl } from '../src/multichat/layout-link.js'

const UC = 'UC1234567890abcdefghijAB'
const t = (o) => ({ twitch: '', kick: '', youtube: '', ...o })

describe('mcLayoutParse', () => {
  test('tabs, simulcast groups, platforms', () => {
    expect(mcLayoutParse('t:zq7,k:zq7+t:strm_kk_6+k:streamer_t_17')).toEqual([
      t({ twitch: 'zq7', kick: 'zq7' }),
      t({ twitch: 'strm_kk_6' }),
      t({ kick: 'streamer_t_17' }),
    ])
  })
  test('accepts full link, path, query and hash', () => {
    expect(mcLayoutParse('https://heatsync.org/m/t:zq7?x=1#a')).toEqual([t({ twitch: 'zq7' })])
    expect(mcLayoutParse('/m/t:zq7')).toEqual([t({ twitch: 'zq7' })])
  })
  test('lowercases names, keeps UC id case, strips @', () => {
    expect(mcLayoutParse(`T:ZQ7,y:@Strm_yt8+y:${UC}`)).toEqual([
      t({ twitch: 'zq7', youtube: 'strm_yt8' }),
      t({ youtube: UC }),
    ])
  })
  test('junk dropped, never throws', () => {
    expect(mcLayoutParse('t:bad name+x:foo+nocolon+t:ok')).toEqual([t({ twitch: 'ok' })])
    expect(mcLayoutParse(`t:${'a'.repeat(31)}`)).toEqual([])
    expect(mcLayoutParse(null)).toEqual([])
    expect(mcLayoutParse('%E0%A4%A')).toEqual([])
  })
  test('dedupes identical tabs', () => {
    expect(mcLayoutParse('t:a+t:a+t:b')).toHaveLength(2)
  })
  test('ninth tab dropped', () => {
    const l = Array.from({ length: 9 }, (_, i) => `t:c${i}`).join('+')
    const tabs = mcLayoutParse(l)
    expect(tabs).toHaveLength(8)
    expect(tabs[7].twitch).toBe('c7')
  })
  test('over 400 chars parses to nothing', () => {
    expect(mcLayoutParse('t:a+'.repeat(101))).toEqual([])
  })
})

describe('mcLayoutBuild', () => {
  const yt = (h) => `https://www.youtube.com/@${h}/live`
  test('round trip', () => {
    const chans = [
      { twitch: 'zq7', kick: 'zq7', youtube: '' },
      { twitch: 'a', kick: '', youtube: yt('strm_yt8') },
      { twitch: '', kick: '', youtube: mcLayoutYtUrl(UC) },
    ]
    const layout = mcLayoutBuild(chans)
    expect(layout).toBe(`t:zq7,k:zq7+t:a,y:strm_yt8+y:${UC}`)
    expect(mcLayoutParse(layout).map((x) => x.twitch || x.kick || x.youtube)).toEqual(['zq7', 'a', UC])
  })
  test('invalid legs and empty tabs skipped', () => {
    expect(mcLayoutBuild([{ twitch: 'Bad Name' }, { twitch: 'ok' }, {}, null])).toBe('t:ok')
    expect(mcLayoutBuild([])).toBe('')
    expect(mcLayoutLink([])).toBe('')
  })
  test('capped at 8 tabs', () => {
    const chans = Array.from({ length: 12 }, (_, i) => ({ twitch: `c${i}` }))
    expect(mcLayoutBuild(chans).split('+')).toHaveLength(8)
  })
  test('tail tabs drop to fit 400', () => {
    const long = (c) => ({ twitch: c.repeat(30), kick: c.repeat(30) })
    const out = mcLayoutBuild([long('a'), long('b'), long('c'), long('d'), long('e'), long('f'), long('g'), long('h')])
    expect(out.length).toBeLessThanOrEqual(400)
    expect(out.startsWith('t:aaaa')).toBe(true)
    expect(mcLayoutParse(out).length).toBeGreaterThan(0)
  })
  test('link has base', () => {
    expect(mcLayoutLink([{ twitch: 'zq7' }])).toBe('https://heatsync.org/m/t:zq7')
  })
})
