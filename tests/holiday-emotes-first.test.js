// "holiday emotes first": with the setting on and a season's month on the device clock, that
// season's emotes lead inside their match bucket in Tab, the `:` list and the picker. Off, out of
// season, or no setting at all: the law's order, untouched. The clock is fixed in every test.
import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bgLibSource } from './bg-src.js'
import { lawOfferRig } from './helpers/law-offer-rig.js'

const e = (id, more = {}) => ({ url: `https://cdn.test/7tv/${id}.webp`, source: '7tv', id, state: 'global', ...more })
const m = (o) => new Map(Object.entries(o))
const at = (iso) => setSystemTime(new Date(iso))
afterEach(() => setSystemTime())

// same bucket (all start with "pepe"): the plain one sorts first by length, the holiday ones must lead
const room = () => ({
  pepeHappy: e('a'),
  pepeXmas: e('b'),
  pepeFine: e('c'),
  pepeSpooky: e('d'),
  pepeTagged: e('f', { season: 'christmas' }),
})
const offered = (settings, when) => {
  at(when)
  const rig = lawOfferRig({ channelEmoteCaches: { 'chan-a': m(room()) } })
  rig.settings = settings
  return rig.findEmoteMatches('pepe').map((x) => x.name)
}

describe('the offer', () => {
  test('december + on: christmas names and a tagged emote lead their bucket, the rest keep their order', () => {
    const out = offered({ holidayEmotesFirst: true }, '2026-12-05T12:00:00')
    expect(out.slice(0, 2).sort()).toEqual(['pepeTagged', 'pepeXmas'])
    expect(out.slice(2)).not.toContain('pepeXmas')
    expect(out).toHaveLength(5)
  })
  test('october + on: the halloween name leads', () => {
    expect(offered({ holidayEmotesFirst: true }, '2026-10-20T12:00:00')[0]).toBe('pepeSpooky')
  })
  test('off, out of season, or the setting never set: the same order as ever', () => {
    const plain = offered({}, '2026-07-01T12:00:00')
    expect(offered({ holidayEmotesFirst: false }, '2026-12-05T12:00:00')).toEqual(plain)
    expect(offered({ holidayEmotesFirst: true }, '2026-07-01T12:00:00')).toEqual(plain)
    expect(offered({}, '2026-12-05T12:00:00')).toEqual(plain)
  })
  test('the exact name typed stays first even in season', () => {
    at('2026-12-05T12:00:00')
    const rig = lawOfferRig({ channelEmoteCaches: { 'chan-a': m(room()) } })
    rig.settings = { holidayEmotesFirst: true }
    expect(rig.findEmoteMatches('pepeHappy')[0].name).toBe('pepeHappy')
  })
  test('a native page hands the setting over and gets the same lead', () => {
    at('2026-12-05T12:00:00')
    const rig = lawOfferRig()
    const src = (on) => ({
      platform: 'kick',
      channel: 'pagechan',
      room: m(room()),
      own: m({}),
      globals: m({}),
      blocked: () => false,
      suggestOwn: true,
      emojiFirst: false,
      holidayEmotesFirst: on,
    })
    const names = (on) => rig.lawNativeMatches('pepe', src(on)).map((x) => x.name)
    expect(names(true)[0]).toBe('pepeXmas')
    expect(names(false)).not.toEqual(names(true))
  })
})

describe('the picker', () => {
  test('a section opens with the season first when on, in season', () => {
    const sections = (settings, when) => {
      at(when)
      const rig = lawOfferRig({ channelEmoteCaches: { 'chan-a': m(room()) } })
      rig.settings = settings
      return rig
        .lawBrowseSections([], { channel: 'channel', set: 'set' })
        .find((s) => s.key === 'channel')
        .emotes.map(([n]) => n)
    }
    const on = sections({ holidayEmotesFirst: true }, '2026-12-05T12:00:00')
    expect(on.slice(0, 2).sort()).toEqual(['pepeTagged', 'pepeXmas'])
    expect(sections({}, '2026-12-05T12:00:00')).toEqual(sections({ holidayEmotesFirst: true }, '2026-07-01T12:00:00'))
  })
})

describe('7tv parsing', () => {
  const run = (code) => new Function(`${bgLibSource()}\n${code}`)()
  const bg = readFileSync(join(import.meta.dir, '..', 'src', 'background', '03-identity-cosmetics.js'), 'utf8')
  const fn = bg.slice(bg.indexOf('function sevenTvSeason'), bg.indexOf('function sanitizeEmote('))
  test('only a tag that is a season word makes a season; noise and a missing list make none', () => {
    expect(
      run(
        `${fn}; return [sevenTvSeason(['xmas']), sevenTvSeason(['higher','Christmas']), sevenTvSeason(['spooky']), sevenTvSeason(['better']), sevenTvSeason(undefined)]`,
      ),
    ).toEqual([{ season: 'christmas' }, { season: 'christmas' }, { season: 'halloween' }, null, null])
  })
  test('every 7tv emote builder carries it, and the page cache keeps it', () => {
    const read = (...p) => readFileSync(join(import.meta.dir, '..', ...p), 'utf8')
    const spread = (s) => s.split('...sevenTvSeason(').length - 1
    expect(spread(read('src/background/03-identity-cosmetics.js'))).toBe(1)
    expect(spread(read('src/background/04-emotes.js'))).toBe(2)
    expect(read('src/multichat/emotes.js').split('...(e.season ? { season: e.season } : null)').length - 1).toBe(2)
  })
})
