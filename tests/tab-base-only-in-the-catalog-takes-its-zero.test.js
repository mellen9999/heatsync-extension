import { describe, expect, test } from 'bun:test'
import './emote-law-globals.js'
import { lawOfferRig } from './helpers/law-offer-rig.js'

// `Base0` + Tab is 7tv's overlay shorthand: Base drawn over the emote before it. When the viewer holds Base the offer
// already gave it; when only the catalog has Base, the word found nothing ("no match", Tab did nothing) because the
// catalog was asked for `base0` and never for `base`. The catalog's answer for the base now joins the offer, and
// only its exact base is offered, as the overlay. A real emote named `base0` still stands as itself.
const hit = (rig, name, id = name) =>
  rig.lawCatalogEmote({ name, url: `https://cdn.7tv.app/emote/${id}/1x.webp`, id, provider: '7tv' })
const names = (list) => list.map((m) => m.name)

describe('Base0 where only the catalog has Base', () => {
  test('nothing held and nothing for `zork0`: the catalog base is offered as the overlay', () => {
    const rig = lawOfferRig()
    expect(rig.findEmoteMatches('zork0', { catalog: [], prev: [], cursor: -1 })).toEqual([])
    const [first, ...rest] = rig.findEmoteMatches('zork0', {
      catalog: [],
      baseCatalog: [hit(rig, 'Zork')],
      prev: [],
      cursor: -1,
    })
    expect(rest).toEqual([])
    expect(first.name).toBe('Zork0')
    expect(first._synthOverlay).toBe(true)
    expect(first.remote).toBe(true)
    expect(first.url).toContain('/emote/Zork/')
  })

  test('only the exact base is offered: its look-alikes are not', () => {
    const rig = lawOfferRig()
    const base = [hit(rig, 'ZorkB'), hit(rig, 'Zork'), hit(rig, 'Zorkle')]
    expect(names(rig.findEmoteMatches('Zork0', { catalog: [], baseCatalog: base, prev: [], cursor: -1 }))).toEqual([
      'Zork0',
    ])
  })

  test('an emote really named `zork0` stands as itself, no overlay beside it', () => {
    const rig = lawOfferRig()
    const out = rig.findEmoteMatches('zork0', {
      catalog: [hit(rig, 'zork0', 'lit')],
      baseCatalog: [hit(rig, 'Zork')],
      prev: [],
      cursor: -1,
    })
    expect(names(out)).toEqual(['zork0'])
    expect(out[0]._synthOverlay).toBeUndefined()
  })

  test('a held base keeps the old answer: its overlay, once', () => {
    const rig = lawOfferRig({
      channelEmoteCaches: {
        'chan-a': new Map([
          ['Zork', { url: 'https://cdn.7tv.app/emote/held/1x.webp', source: '7tv', id: 'held', state: 'global' }],
        ]),
      },
    })
    expect(names(rig.findEmoteMatches('zork0'))).toEqual(['Zork0'])
    const first = rig.findEmoteMatches('zork0')
    const late = rig.findEmoteMatches('zork0', { catalog: [], baseCatalog: [hit(rig, 'Zork')], prev: first, cursor: 0 })
    expect(names(late)).toEqual(['Zork0'])
  })

  test('a late answer joins after the cursor: what the user has passed does not move', () => {
    const rig = lawOfferRig({
      channelEmoteCaches: {
        'chan-a': new Map([
          ['zork0x', { url: 'https://cdn.7tv.app/emote/x/1x.webp', source: '7tv', id: 'x', state: 'global' }],
        ]),
      },
    })
    const before = rig.findEmoteMatches('zork0')
    expect(names(before)).toEqual(['zork0x'])
    const merged = rig.findEmoteMatches('zork0', {
      catalog: [],
      baseCatalog: [hit(rig, 'Zork')],
      prev: before,
      cursor: 0,
    })
    expect(names(merged)).toEqual(['zork0x', 'Zork0'])
  })

  test('a word of two letters or no 0 never asks for a base', () => {
    const rig = lawOfferRig()
    expect(rig.findEmoteMatches('z0', { catalog: [], baseCatalog: [hit(rig, 'Z')], prev: [], cursor: -1 })).toEqual([])
    expect(
      rig
        .findEmoteMatches('zork', { catalog: [], baseCatalog: [hit(rig, 'Zork')], prev: [], cursor: -1 })
        .map((m) => m.name),
    ).not.toContain('Zork0')
  })
})
