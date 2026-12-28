// Tab, the `:` list and the Tab list are the emote law's one ranked offer (emote-law-offer.js):
// the exact name, names you use, the room, yours, globals, not loaded yet, emoji. The room is the
// one the open tab's line goes to. Before this the overlay had its own comparator and its own
// merged map, and Tab's first answer for a name could differ from what typing it sent.
import { describe, expect, test } from 'bun:test'
import { SETTINGS } from '../src/lib/settings-schema.js'
import { lawOfferRig } from './helpers/law-offer-rig.js'

const e = (id, source = '7tv', more = {}) => ({
  url: `https://cdn.test/${source}/${id}.webp`,
  source,
  id,
  state: 'global',
  ...more,
})
const mine = (id, more = {}) => e(id, 'heatsync', { hash: `h-${id}`, id: undefined, state: 'owned', ...more })
const m = (o) => new Map(Object.entries(o))
const names = (list) => list.map((x) => x.name)
const urls = (list) => list.map((x) => x.url)

function world({ room = {}, own = {}, globals = {} } = {}) {
  return lawOfferRig({
    viewerPersonalEmotes: m(own),
    emoteCache: m(globals),
    channelEmoteCaches: { 'chan-a': m(room) },
  })
}

describe('one name, several pictures', () => {
  test("a fully typed name: one candidate, the room's (your copy and the global are overridden there)", () => {
    const rig = world({ room: { KEKW: e('room') }, own: { KEKW: mine('mine') }, globals: { KEKW: e('glob', 'bttv') } })
    const list = rig.findEmoteMatches('KEKW')
    expect(urls(list)).toEqual([e('room').url])
    expect(list.map((x) => x.tier)).toEqual([0])
  })

  test("Tab's first answer for a typed name is what typing it sends (the chip)", () => {
    const rig = world({
      room: { KEKW: e('room') },
      own: { KEKW: mine('mine'), Mine1: mine('m1') },
      globals: { Kappa: e('k', 'twitch') },
    })
    for (const word of ['KEKW', 'Mine1', 'Kappa']) {
      expect(rig.findEmoteMatches(word)[0].url).toBe(rig.lawChip(word).e.url)
    }
  })

  test('the spelling typed leads its case twin', () => {
    const rig = world({ room: { KEKW: e('upper') }, globals: { kekw: e('lower', 'bttv') } })
    expect(names(rig.findEmoteMatches('kekw'))).toEqual(['kekw', 'KEKW'])
    expect(names(rig.findEmoteMatches('KEKW'))).toEqual(['KEKW', 'kekw'])
  })
})

describe("the platform's own emote of a name", () => {
  test('your twitch emote is the one candidate on a twitch room: the other copies will not show there, so they are not offered', () => {
    const rig = world({ room: { Pog: e('room') }, own: { Pog: e('sub', 'twitch', { subscription: true }) } })
    const list = rig.findEmoteMatches('Pog')
    expect(list.map((x) => [x.source, !!x.shadowed])).toEqual([['twitch', false]])
  })
})

describe('the tiers', () => {
  test('room, then yours, then globals; starts-with before word-start before inside', () => {
    const rig = world({
      room: { PogU: e('r1'), MegaPog: e('r2'), xpogx: e('r3') },
      own: { Pogey: mine('o1') },
      globals: { PogChamp: e('g1', 'twitch') },
    })
    expect(names(rig.findEmoteMatches('pog'))).toEqual(['PogU', 'MegaPog', 'xpogx', 'Pogey', 'PogChamp'])
  })

  test('a name you use jumps the room only when what you typed starts it', () => {
    const rig = world({ room: { PogU: e('r1') }, own: { Pogey: mine('o1'), MegaPog: mine('o2') } })
    rig.frecency.set('Pogey', 3).set('MegaPog', 9)
    expect(names(rig.findEmoteMatches('pog'))).toEqual(['Pogey', 'PogU', 'MegaPog'])
  })

  test('the order never depends on which emote loaded first', () => {
    const room = { PogU: e('r1'), Pogger: e('r2'), PogO: e('r3') }
    const globals = { PogChamp: e('g1', 'twitch'), Poggies: e('g2', 'bttv') }
    const flip = (o) => Object.fromEntries(Object.entries(o).reverse())
    const a = names(world({ room, globals }).findEmoteMatches('pog'))
    const b = names(world({ room: flip(room), globals: flip(globals) }).findEmoteMatches('pog'))
    expect(b).toEqual(a)
  })

  test('"suggest my emotes" off: an inventory-only name is not offered, a twitch emote of yours still is', () => {
    const rig = world({
      room: { PogU: e('r1') },
      own: { Pogey: mine('o1'), PogSub: e('sub', 'twitch', { subscription: true }) },
    })
    rig.settings.suggestInventoryEmotes = false
    expect(names(rig.findEmoteMatches('pog'))).toEqual(['PogU', 'PogSub'])
  })

  test('the room is the one the line goes to, never another loaded channel', () => {
    const rig = world({ room: { PogU: e('r1') } })
    rig.channelEmoteCaches['chan-b'] = m({ PogB: e('b1') })
    expect(names(rig.findEmoteMatches('pog'))).toEqual(['PogU'])
    rig.legs = { twitch: 'chan-b' }
    expect(names(rig.findEmoteMatches('pog'))).toEqual(['PogB'])
  })
})

describe('what is never offered', () => {
  test('an emote you blocked is hidden, and no catalog look-alike takes its name', () => {
    const rig = world({ room: { PogU: e('r1'), Pogger: e('r2') } })
    rig.blocked = (n) => n === 'PogU'
    expect(names(rig.findEmoteMatches('pog'))).toEqual(['Pogger'])
    const cat = [
      rig.lawCatalogEmote({ name: 'PogU', url: 'https://cdn.test/7tv/other.webp', id: 'other', provider: '7tv' }),
    ]
    // the catalog entry itself is refused by the block on its name
    expect(cat[0]).toBe(null)
  })

  test('a modifier token never completes', () => {
    const rig = world({ room: { 'w!': e('r1') } })
    expect(rig.findEmoteMatches('w!')).toEqual([])
  })
})

describe('a picture swapped under a name it already had', () => {
  test('Tab offers the new picture (same name, same count)', () => {
    const rig = world({ room: { PogU: e('old') } })
    expect(rig.findEmoteMatches('pogu')[0].url).toBe(e('old').url)
    rig.channelEmoteCaches['chan-a'].set('PogU', e('new'))
    expect(rig.findEmoteMatches('pogu')[0].url).toBe(e('new').url)
  })
})

describe('the catalog arrives late', () => {
  const hit = (rig, name, id, uses = 0) =>
    rig.lawCatalogEmote({ name, url: `https://cdn.test/7tv/${id}.webp`, id, provider: '7tv', uses })

  test('it joins after the cursor and nothing up to the cursor moves', () => {
    const rig = world({ room: { PogU: e('r1'), Pogger: e('r2') }, globals: { PogChamp: e('g1', 'twitch') } })
    const before = rig.findEmoteMatches('pog')
    expect(names(before)).toEqual(['PogU', 'Pogger', 'PogChamp'])
    const after = rig.findEmoteMatches('pog', {
      catalog: [hit(rig, 'pog', 'c1'), hit(rig, 'PogTasty', 'c2')],
      prev: before,
      cursor: 1,
    })
    expect(names(after.slice(0, 2))).toEqual(['PogU', 'Pogger'])
    expect(after[0]).toBe(before[0])
    // a search answer is not what typing it sends: the exact one leads the catalog, after the globals
    expect(names(after.slice(2))).toEqual(['PogChamp', 'pog', 'PogTasty'])
    expect(after[3].remote).toBe(true)
  })

  test('one copy of a name (the most carried), and none of a name something loaded answers to', () => {
    const rig = world({ room: { PogU: e('r1') } })
    const before = rig.findEmoteMatches('pog')
    const cat = [hit(rig, 'PogU', 'c0', 99), hit(rig, 'PogTasty', 'c1', 5), hit(rig, 'PogTasty', 'c2', 50)]
    const after = rig.findEmoteMatches('pog', { catalog: cat, prev: before, cursor: 0 })
    expect(names(after)).toEqual(['PogU', 'PogTasty'])
    expect(after[1].url).toContain('c2')
  })

  test('nothing local matched: the catalog is the whole list', () => {
    const rig = world()
    const after = rig.findEmoteMatches('pog', { catalog: [hit(rig, 'PogTasty', 'c1')], prev: [], cursor: -1 })
    expect(names(after)).toEqual(['PogTasty'])
    expect(after[0]).toMatchObject({ type: 'emote', source: '7tv', id: 'c1', remote: true })
  })
})

describe('people', () => {
  test('@ = people only, recent talkers first', () => {
    const rig = world({ room: { poggers: e('r1') } })
    for (const u of ['pogman', 'pogfan']) rig.usernames.add(u)
    rig.recency.set('pogfan', 0)
    expect(names(rig.findEmoteMatches('@pog'))).toEqual(['@pogfan', '@pogman'])
  })

  test('a bare word: the exact emote, the person typed whole, the room, the other people, the rest', () => {
    const rig = world({ room: { pog: e('r0'), PogU: e('r1') }, globals: { PogChamp: e('g1', 'twitch') } })
    rig.people.set('pog', 'Pog').set('pogfan', 'pogfan')
    expect(names(rig.findEmoteMatches('pog'))).toEqual(['pog', 'Pog', 'PogU', 'pogfan', 'PogChamp'])
  })
})

describe('name0 and the colon', () => {
  test('"name0" offers the base emote as an overlay when nothing is literally named that', () => {
    const rig = world({ room: { TriHard: e('r1') } })
    const list = rig.findEmoteMatches('TriHard0')
    expect(list[0]).toMatchObject({ name: 'TriHard0', url: e('r1').url, _synthOverlay: true })
  })

  test('an emote literally named "name0" is itself, with no overlay beside it', () => {
    const rig = world({ room: { TriHard: e('r1'), TriHard0: e('r2') } })
    const list = rig.findEmoteMatches('TriHard0')
    expect(list[0]).toMatchObject({ name: 'TriHard0', url: e('r2').url })
    expect(list.some((x) => x._synthOverlay)).toBe(false)
  })

  test('":word" lists emotes first, then emoji', () => {
    const rig = world({ room: { smileW: e('r1') } })
    rig.emoji.push({ name: 'smile', emoji: '😄' }, { name: 'unsmiling', emoji: '😐' }, { name: 'cat', emoji: '🐱' })
    const list = rig.findEmoteMatches(':smi')
    expect(names(list)).toEqual(['smileW', ':smile:', ':unsmiling:'])
    expect(list[1]).toMatchObject({ type: 'emoji', emoji: '😄' })
  })

  test('"`:` list shows" emoji first: every emoji above the emotes, each part in its order; Tab keeps the one order', () => {
    const rig = world({ room: { catJAM: e('r1'), cat: e('r2') }, own: { catKISS: mine('m1') } })
    rig.emoji.push({ name: 'cat', emoji: '🐱' }, { name: 'smiley_cat', emoji: '😺' })
    rig.frecency.set('catKISS', 5)
    expect(names(rig.findEmoteMatches(':cat'))).toEqual(['cat', ':cat:', 'catKISS', 'catJAM', ':smiley_cat:'])
    rig.settings.colonListOrder = 'emoji'
    expect(names(rig.findEmoteMatches(':cat'))).toEqual([':cat:', ':smiley_cat:', 'cat', 'catKISS', 'catJAM'])
    // Tab (a bare word) and an unknown value never put emoji first
    expect(names(rig.findEmoteMatches('cat'))).toEqual(['cat', 'catKISS', 'catJAM'])
    // emoji only: the emoji and no emote at all; Tab still lists the emotes
    rig.settings.colonListOrder = 'emojiOnly'
    expect(names(rig.findEmoteMatches(':cat'))).toEqual([':cat:', ':smiley_cat:'])
    expect(names(rig.findEmoteMatches('cat'))).toEqual(['cat', 'catKISS', 'catJAM'])
    rig.settings.colonListOrder = 'sideways'
    expect(names(rig.findEmoteMatches(':cat'))).toEqual(['cat', ':cat:', 'catKISS', 'catJAM', ':smiley_cat:'])
  })
})

describe('`:` with nothing set', () => {
  const unset = SETTINGS.find((s) => s.key === 'colonListOrder').default

  test('":night": the night emoji lead, prefix then inside, the emotes follow; Tab takes the top one', () => {
    const rig = world({ room: { nightBot: e('r1') } })
    rig.settings.colonListOrder = unset
    rig.emoji.push({ name: 'bridge_at_night', emoji: '🌉' }, { name: 'night_with_stars', emoji: '🌃' })
    expect(names(rig.findEmoteMatches(':night'))).toEqual([':night_with_stars:', ':bridge_at_night:', 'nightBot'])
  })

  test('":3" is still the word ":3", and a bare word is not changed', () => {
    const rig = world({ room: { ':3': e('r1'), nightBot: e('r2') } })
    rig.settings.colonListOrder = unset
    rig.emoji.push({ name: 'night_with_stars', emoji: '🌃' })
    expect(names(rig.findEmoteMatches(':3'))).toEqual([':3'])
    expect(names(rig.findEmoteMatches('night'))).toEqual(['nightBot'])
  })
})

describe('a colon and one character is a word', () => {
  // 12-24: Tab on ":3" in the whispers tab gave "<3" (":3" was read as a search for "3"; a whisper holds no room ":3")
  const heart = { '<3': e('g1', 'twitch') }
  test('":3" in a room is the room\'s ":3", and no search for "3"', () => {
    const rig = world({ room: { ':3': e('r1'), x3x: e('r2') }, globals: heart })
    expect(names(rig.findEmoteMatches(':3'))).toEqual([':3'])
  })

  test('a whisper (no room): your own ":3" is offered, and "<3" never stands in for a ":3" nothing holds', () => {
    const rig = world({ room: { ':3': e('r1') }, globals: heart })
    rig.legs = {}
    expect(names(rig.findEmoteMatches(':3'))).toEqual([])
    const own = world({ own: { ':3': mine('m1') }, globals: heart })
    own.legs = {}
    expect(names(own.findEmoteMatches(':3'))).toEqual([':3'])
  })

  test('":D" finds the emote named ":D", and two characters after the colon still search', () => {
    const rig = world({ room: { DinoDance: e('r1') }, globals: { ':D': e('g2', 'twitch') } })
    rig.emoji.push({ name: 'dino', emoji: '🦕' })
    expect(names(rig.findEmoteMatches(':D'))).toEqual([':D'])
    expect(names(rig.findEmoteMatches(':di'))).toEqual(['DinoDance', ':dino:'])
  })
})

describe('one picture under two names', () => {
  test('each name is its own row; the same name and picture in two sets is one', () => {
    const pic = e('same')
    const rig = world({ room: { PogA: pic, PogB: { ...pic } }, own: { PogA: { ...pic } } })
    expect(names(rig.findEmoteMatches('pog'))).toEqual(['PogA', 'PogB'])
  })
})

describe("your copy of the room's emote", () => {
  // tab-completing "hug" in a room listed HUGG and hugahomie twice: the channel's copy and the copy in
  // your inventory are one picture, but a saved copy is filed under another provider and id, so the law
  // took them for two. one picture under one name is one offer: the one typing the name sends
  const seven = (id, size = '2x.webp') => `https://cdn.7tv.app/emote/${id}/${size}`
  const chan = {
    HUGG: e('HUGG', '7tv', { url: seven('01HUGG') }),
    hugahomie: e('HOMIE', '7tv', { url: seven('01HOMIE') }),
  }
  const saved = (id, more = {}) => ({ url: seven(id), source: 'heatsync', hash: `h-${id}`, state: 'owned', ...more })
  const both = (copy) => world({ room: chan, own: { HUGG: copy('01HUGG'), hugahomie: copy('01HOMIE') } })
  const pairs = (list) => list.map((x) => [x.name, x.source])
  const ONCE = [
    ['HUGG', '7tv'],
    ['hugahomie', '7tv'],
  ]

  test('Tab on "hug" offers each name once, the room\'s copy', () => {
    expect(pairs(both(saved).findEmoteMatches('hug'))).toEqual(ONCE)
  })

  test('the same for a copy filed under the 7tv provider, or kept at another size', () => {
    expect(pairs(both((id) => saved(id, { source: '7tv' })).findEmoteMatches('hug'))).toEqual(ONCE)
    const big = both((id) => saved(id, { url: seven(id, '4x.webp') }))
    expect(pairs(big.findEmoteMatches('hug'))).toEqual(ONCE)
  })

  test('the ":" list is the same list', () => {
    expect(pairs(both(saved).findEmoteMatches(':hug'))).toEqual(ONCE)
  })

  test("the copy offered is the one typing the name sends: the room's", () => {
    const rig = both(saved)
    for (const m of rig.findEmoteMatches('hug')) {
      expect(m.url).toBe(rig.lawChip(m.name).e.url)
      expect(m.tier).toBe(0)
    }
  })

  test('the name typed in full is offered once, and its twin by case stays', () => {
    const rig = world({ room: { ...chan, hugg: e('lower', 'bttv') }, own: { HUGG: saved('01HUGG') } })
    expect(names(rig.findEmoteMatches('HUGG'))).toEqual(['HUGG', 'hugg'])
  })

  test('a name only you hold is still offered, and another picture under a room name is not', () => {
    const rig = world({ room: chan, own: { HUGG: saved('01HUGG'), hugahomie: mine('else'), hugme: mine('mine') } })
    expect(pairs(rig.findEmoteMatches('hug'))).toEqual([...ONCE, ['hugme', 'heatsync']])
  })

  test("a favorite pinned from your copy leads once, as the room's", () => {
    const rig = both(saved)
    expect(rig.hsToggleFavorite('hugahomie', rig.viewerPersonalEmotes.get('hugahomie'))).toBe('added')
    expect(pairs(rig.findEmoteMatches('hug'))).toEqual([ONCE[1], ONCE[0]])
  })

  test('the room set landing mid-cycle never offers the picture under the cursor again', () => {
    const rig = both(saved)
    const room = rig.channelEmoteCaches['chan-a']
    rig.channelEmoteCaches['chan-a'] = new Map()
    const before = rig.findEmoteMatches('hug')
    expect(pairs(before)).toEqual([
      ['HUGG', 'heatsync'],
      ['hugahomie', 'heatsync'],
    ])
    rig.channelEmoteCaches['chan-a'] = room
    const after = rig.findEmoteMatches('hug', { prev: before, cursor: 0 })
    expect(pairs(after)).toEqual([
      ['HUGG', 'heatsync'],
      ['hugahomie', '7tv'],
    ])
  })
})

describe("the picker's search", () => {
  const seven = (id, size = '2x.webp') => `https://cdn.7tv.app/emote/${id}/${size}`
  const hit = (name, id, more = {}) => ({ name, url: seven(id, '1x.avif'), id, provider: '7tv', ...more })
  const tiles = (list) => list.map((x) => [x.name, x.raw.url, x.remote])

  test("the law's list leads: the first tile is what typing the word sends", () => {
    const rig = world({ room: { KEKW: e('room') }, own: { KEKW: mine('mine') } })
    const list = rig.lawPickerSearch('KEKW', [], false)
    expect(list[0].raw.url).toBe(rig.lawChip('KEKW').e.url)
    expect(tiles(list)).toEqual([['KEKW', e('room').url, false]])
  })

  test('another picture under a name the room holds is not a tile; other names the search found follow', () => {
    const rig = world({ room: { KEKW: { url: seven('ROOM'), source: '7tv', state: 'global' } } })
    const list = rig.lawPickerSearch('kekw', [hit('KEKW', 'B'), hit('KEKW', 'C'), hit('kekwait', 'D')], false)
    expect(tiles(list)).toEqual([
      ['KEKW', seven('ROOM'), false],
      ['kekwait', seven('D', '1x.avif'), true],
    ])
  })

  test("the room's own emote coming back from the search is not a second tile, in any size or format", () => {
    const rig = world({ room: { KEKW: { url: seven('ROOM'), source: '7tv', state: 'global' } } })
    const list = rig.lawPickerSearch('kekw', [hit('KEKW', 'ROOM'), hit('KEKW', 'B')], false)
    expect(tiles(list)).toEqual([['KEKW', seven('ROOM'), false]])
  })

  test('"exact" keeps only the name typed, any case: the room copy leads the search answer', () => {
    const rig = world({ room: { KEKW: e('room'), KEKWait: e('wait') } })
    const list = rig.lawPickerSearch('kekw', [hit('kekw', 'B'), hit('KEKWow', 'C')], true)
    expect(list.map((x) => x.name)).toEqual(['KEKW', 'kekw'])
  })

  test('a blocked name is not found again through the search', () => {
    const rig = world({ room: { KEKW: e('room') } })
    rig.blocked = (n) => n === 'KEKW'
    expect(rig.lawPickerSearch('kekw', [hit('KEKW', 'B')], false)).toEqual([])
  })

  // 12-06: a search lumped the room's emotes with yours and with every provider's results
  test("each tile is filed as the untyped picker files it: the room's, yours, or its provider's", () => {
    const rig = world({
      room: { KEKW: e('room') },
      own: { KEKWait: mine('mine') },
      globals: { KEKWho: e('glob', 'bttv') },
    })
    const list = rig.lawPickerSearch('kekw', [hit('kekwow', 'D'), hit('kekwf', 'F', { provider: 'ffz' })], false)
    const group = Object.fromEntries(list.map((x) => [x.name, x.group]))
    expect(group).toEqual({ KEKW: 'channel', KEKWait: 'set', KEKWho: 'bttv', kekwow: '7tv', kekwf: 'ffz' })
  })

  test("the sections lead with the law's first tile's section, then the browse order, keeping each section's order", () => {
    const rig = world({ room: { KEKW: e('room') }, own: { KEKWait: mine('mine') } })
    const list = rig.lawPickerSearch('kekw', [hit('kekwow', 'D'), hit('kekwf', 'F', { provider: 'ffz' })], false)
    const entries = list.map((x) => ({ group: x.group, pair: [x.name, x.raw] }))
    const sections = rig.lawSearchSections(entries, { set: 'inventory', channel: 'channel', '7tv': '7TV', ffz: 'FFZ' })
    // the first tile is the room's KEKW, so its section leads (the untyped picker would open on inventory)
    expect(sections.map((s) => [s.key, s.label, s.emotes.map(([n]) => n)])).toEqual([
      ['channel', 'channel', ['KEKW']],
      ['set', 'inventory', ['KEKWait']],
      ['7tv', '7TV', ['kekwow']],
      ['ffz', 'FFZ', ['kekwf']],
    ])
    expect(sections[0].emotes[0][0]).toBe(list[0].name)
  })

  test('when the first tile is yours, your section leads; nothing found is no section', () => {
    const rig = world({ own: { Mine1: mine('m1') } })
    const sections = rig.lawSearchSections(
      rig
        .lawPickerSearch('mine', [hit('minecraft', 'M')], false)
        .map((x) => ({ group: x.group, pair: [x.name, x.raw] })),
      { set: 'inventory' },
    )
    expect(sections.map((s) => s.key)).toEqual(['set', '7tv'])
    expect(rig.lawSearchSections([], {})).toEqual([])
  })
})

describe('a search result clicked in the picker', () => {
  test("is this message's pick before it is pasted, and joins your set only when the line is sent", async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'emotes.js'), 'utf8')
    const a = src.indexOf("if (img.dataset.state === 'remote') {")
    const b = src.indexOf('pasteEmoteToInput(name)', a)
    expect(a).toBeGreaterThan(-1)
    expect(b).toBeGreaterThan(a)
    const click = src.slice(a, b)
    // trackCompletionForAutoAdd pins the pick (lawPin) and registers it for the send's add
    expect(click).toContain('trackCompletionForAutoAdd({')
    expect(click).toContain('remote: true')
    // a click used to add the emote to your set at once: a pick you deleted again had still changed what you own
    expect(click).not.toContain('addEmoteToInventory(')
    expect(click).not.toContain('viewerPersonalEmotes.set(')
  })

  test("the pin makes the chip that very picture, over the room's emote of the name", () => {
    const rig = world({ room: { KEKW: e('room') } })
    expect(rig.lawChip('KEKW').e.url).toBe(e('room').url)
    rig.lawPin('KEKW', { url: 'https://cdn.7tv.app/emote/OTHER/1x.avif', source: '7tv', id: 'OTHER' })
    expect(rig.lawChip('KEKW')).toMatchObject({ from: 'pick', e: { url: 'https://cdn.7tv.app/emote/OTHER/1x.avif' } })
    rig.reset()
    expect(rig.lawChip('KEKW').e.url).toBe(e('room').url)
  })
})
