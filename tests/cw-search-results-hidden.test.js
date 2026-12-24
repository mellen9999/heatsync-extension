// A search answer (the picker's typed search, Tab's remote step, the `:` list) is not in any map the room's gates read,
// so a content-warning emote in it drew as a plain image for everyone (audit 12-08: agagao, WHYGOD and Dog all came
// back as ordinary results). The law's catalog door (lawCatalogEmote) now asks the viewer's toggles: hidden until opted
// in, and an opted-in tile keeps its warning so the cell draws its category tell. Real law, real offer code.
import { describe, expect, test } from 'bun:test'
import { lawOfferRig } from './helpers/law-offer-rig.js'

const cdn = (p, id) => `https://cdn.test/${p}/${id}.webp`
const hit = (name, provider, more = {}) => ({ name, url: cdn(provider, name), id: `r-${name}`, provider, ...more })
const found = [
  hit('PogLewd', '7tv', { cwCats: ['sexual'] }),
  hit('PogGun', 'bttv', { cwCats: ['weapons'] }),
  hit('PogNew', 'ffz', { cwCats: ['somethingnew'] }),
  hit('PogClean', '7tv', { cwCats: null }),
]

function rig(settings = {}) {
  const r = lawOfferRig({ channelEmoteCaches: { 'chan-a': new Map() } })
  r.settings = settings
  return r
}
const picker = (r) => r.lawPickerSearch('pog', found, false).map((x) => x.name)
const tab = (r) => {
  const catalog = found.map((it) => r.lawCatalogEmote(it)).filter(Boolean)
  return r.findEmoteMatches('Pog', { catalog }).map((x) => x.name)
}

describe('a content-warning search answer', () => {
  test('is offered by neither the picker nor Tab while its toggle is off (the default)', () => {
    const r = rig()
    expect(picker(r)).toEqual(['PogClean'])
    expect(tab(r)).toEqual(['PogClean'])
  })

  test('shows once the viewer opts in to its category, and only that one', () => {
    const r = rig({ viewer_show_sexual: true })
    expect(picker(r).sort()).toEqual(['PogClean', 'PogLewd'])
    expect(tab(r).sort()).toEqual(['PogClean', 'PogLewd'])
  })

  test('an opted-in tile keeps its warning (the cell draws the category tell from it)', () => {
    const r = rig({ viewer_show_sexual: true })
    const lewd = r.lawPickerSearch('pog', found, false).find((x) => x.name === 'PogLewd')
    expect(lewd.raw.cwCats).toEqual(['sexual'])
  })

  test('a category no toggle covers is never offered, every toggle on', () => {
    const r = rig({
      viewer_show_sexual: true,
      viewer_show_gore: true,
      viewer_show_drug: true,
      viewer_show_hate: true,
    })
    expect(picker(r)).not.toContain('PogNew')
    // weapons has no toggle either: held for good
    expect(picker(r)).not.toContain('PogGun')
  })
})
