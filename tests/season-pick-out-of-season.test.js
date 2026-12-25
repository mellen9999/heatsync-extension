// A season copy (the christmas `oh`) picked in december is the line's pick and ships as its ref. A line brought back
// with the up arrow keeps the copies you chose (sent-history.js), so in january it would take the christmas picture
// again. It comes back only while its season and "holiday emotes first" are both on; out of season the word is typed
// as any word, and reads the room's, yours or the globals' copy. Favorites are deliberate pins and are not touched.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import { lawOfferRig } from './helpers/law-offer-rig.js'

const XMAS = {
  name: 'oh',
  url: 'https://cdn.7tv.app/emote/xmas/1x.webp',
  provider: '7tv',
  id: 'xmas',
  season: 'christmas',
}
const PLAIN = { url: 'https://cdn.7tv.app/emote/plain/1x.webp', source: '7tv', id: 'plain', state: 'global' }
const flush = () => new Promise((r) => setTimeout(r, 0))
const MODULE = new URL('../src/multichat/sent-history.js', import.meta.url).pathname

const _before = { chrome: globalThis.chrome, browser: globalThis.browser, cleanup: globalThis.cleanup }
let settings = {}
let rig
let n = 0
const disk = {}
beforeAll(() => {
  const area = {
    get: async () => ({}),
    set: async (o) => void Object.assign(disk, o),
    remove: async () => {},
  }
  globalThis.browser = { storage: { local: area } }
  globalThis.chrome = { storage: { local: area, onChanged: { addListener: () => {} } } }
  globalThis.cleanup = { addListener: () => {} }
})
afterAll(() => {
  for (const [k, v] of Object.entries(_before)) {
    if (v === undefined) delete globalThis[k]
    else globalThis[k] = v
  }
  delete globalThis.getSetting
  delete globalThis.lawSeason
})
afterEach(() => setSystemTime())
beforeEach(() => {
  settings = { holidayEmotesFirst: true }
  rig = lawOfferRig({ emoteCache: new Map([['oh', PLAIN]]) })
  rig.legs = {}
  rig.settings = settings
  globalThis.getSetting = (k) => settings[k]
  globalThis.lawSeason = rig.lawSeason
})

// december: the setting is on, the christmas oh is taken with Tab and sent
async function sentInDecember() {
  setSystemTime(new Date('2026-12-25T12:00:00'))
  rig.variants = (msg) => ({ variants: Object.fromEntries(msg.names.map((x) => [x, x === 'oh' ? XMAS : null])) })
  rig.findEmoteMatches('oh')
  await flush()
  const xmas = rig.findEmoteMatches('oh').find((m) => m.url === XMAS.url)
  expect(xmas).toBeDefined()
  rig.lawPin(xmas.name, xmas)
  const shipped = rig.lawShip('oh hi', rig.legs, rig.box)
  expect(shipped.refs.oh.url).toBe(XMAS.url)
  const tab = await import(`${MODULE}?season${++n}`)
  await tab.mcSentHistoryReady
  tab.hsSentHistoryRecord('oh hi', shipped.chosen)
  return tab
}

describe('a december pick of the season copy, brought back', () => {
  test('december, setting on: it comes back with its picture', async () => {
    const tab = await sentInDecember()
    expect(tab.hsSentHistoryPicks('oh hi').picked.get('oh').url).toBe(XMAS.url)
  })

  test('january, setting on: no season, so the word is typed as any word', async () => {
    const tab = await sentInDecember()
    setSystemTime(new Date('2027-01-02T12:00:00'))
    expect(tab.hsSentHistoryPicks('oh hi')).toBeNull()
  })

  test('november: the same', async () => {
    const tab = await sentInDecember()
    setSystemTime(new Date('2027-11-02T12:00:00'))
    expect(tab.hsSentHistoryPicks('oh hi')).toBeNull()
  })

  test('december with the setting turned off: the same', async () => {
    const tab = await sentInDecember()
    settings.holidayEmotesFirst = false
    expect(tab.hsSentHistoryPicks('oh hi')).toBeNull()
  })

  test('a pick that is not a season copy is untouched by any of it', async () => {
    const tab = await import(`${MODULE}?season${++n}`)
    await tab.mcSentHistoryReady
    const other = { name: 'oh', url: 'https://cdn.7tv.app/emote/other/1x.webp', provider: '7tv', id: 'other' }
    tab.hsSentHistoryRecord('oh again', [['oh', other]])
    setSystemTime(new Date('2027-01-02T12:00:00'))
    expect(tab.hsSentHistoryPicks('oh again').picked.get('oh').url).toBe(other.url)
  })
})
