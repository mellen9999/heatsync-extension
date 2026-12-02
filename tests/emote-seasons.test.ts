import { describe, it, expect } from 'bun:test'
import { seasonOf, isSeasonal, seasonOfName, seasonOfTags, SEASONS } from '../shared/emote-seasons'

describe('seasonOf', () => {
  it('takes a month: 12 is christmas, 10 is halloween, the rest none', () => {
    expect(seasonOf(12)).toBe('christmas')
    expect(seasonOf(10)).toBe('halloween')
    for (const m of [1, 2, 3, 4, 5, 6, 7, 8, 9, 11]) expect(seasonOf(m)).toBeNull()
  })
})

describe('the name rule', () => {
  it('matches a word at a word edge: start, hump, after a symbol, or as the tail of a variant', () => {
    for (const n of ['xmasPepe', 'PepeXmas', 'pepexmas', 'pepe_xmas', 'Pepe-Santa', 'SantaHat', 'PEPEXMAS', 'MerryChristmas', 'ChristmasTree'])
      expect(isSeasonal(n, 'christmas'), n).toBe(true)
    for (const n of ['PepeSpooky', 'spookyPepe', 'HalloweenCat', 'WitchHat', 'pepeWitch', 'PumpkinKing'])
      expect(isSeasonal(n, 'halloween'), n).toBe(true)
  })

  it('witch never matches the tail of twitch or switch, in any case', () => {
    for (const n of ['twitch', 'Twitch', 'TWITCH', 'PepeTwitch', 'pepeSwitch', 'switch', 'NintendoSwitch', 'twitchy'])
      expect(isSeasonal(n, 'halloween'), n).toBe(false)
  })

  it('a word buried mid-lowercase is a miss, not a hit', () => {
    expect(isSeasonal('pepesantahat', 'christmas')).toBe(false)
    expect(isSeasonal('pleasantly', 'christmas')).toBe(false)
  })

  it('year-round names stay out', () => {
    for (const n of ['ghost', 'Skeleton', 'zombie', 'Boo', 'PepeGhost']) expect(seasonOfName(n)).toBeNull()
  })

  it('a 7tv tag counts only when it is a season word, whole', () => {
    expect(isSeasonal('PepeSad', 'christmas', ['XMAS'])).toBe(true)
    expect(isSeasonal('PepeSad', 'christmas', ['higher', 'better'])).toBe(false)
    expect(isSeasonal('PepeSad', 'christmas', ['xmasy'])).toBe(false)
    expect(seasonOfTags(['spooky', 'x'])).toBe('halloween')
    expect(seasonOfTags(['higher'])).toBeNull()
    expect(seasonOfTags(undefined)).toBeNull()
  })

  it('every listed word is lowercase', () => {
    for (const row of Object.values(SEASONS)) for (const w of row.words) expect(w).toBe(w.toLowerCase())
  })
})
