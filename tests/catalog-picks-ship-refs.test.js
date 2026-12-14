/**
 * A catalog emote (found in 7tv, bttv or ffz search, in no room's set) puts its ref on the line however it got
 * into the box, and the sender's own row draws it. 2026-12-08: a viewer's three catalog lines (a bttv pair and a
 * 7tv one) reached nl_kripp as plain words and filed no ref.
 *
 * Every entry is the REAL code over the server's real answer shape: the catalog page (catalog-search.js) reads the
 * /api/emote-search answer, Tab (input.js trackCompletionForAutoAdd) and the picker click (emotes.js) pin the
 * pick, lawShip ships it, the row is handed it (`picked`), and the witness (hs-origins.js hsWitnessRefs) files it.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import './emote-law-globals.js'
import { cwCatsOf } from '../src/lib/emote-cw.js'
import { lawOfferRig } from './helpers/law-offer-rig.js'

const SRC = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const cut = (src, from, to) => {
  const a = src.indexOf(from)
  const b = src.indexOf(to, a)
  if (a === -1 || b === -1) throw new Error(`carve markers not found: ${from}`)
  return src.slice(a, b)
}

// what heatsync.org/api/emote-search answers, as it answers it (bttv's url has no extension)
const ANSWER = {
  results: {
    '7tv': [
      {
        name: 'Binocumungus',
        url: 'https://cdn.7tv.app/emote/01GDTKGGR800098X7GNB35M38T/1x.webp',
        provider: '7tv',
        id: '01GDTKGGR800098X7GNB35M38T',
        animated: false,
        pop: 477,
      },
      {
        name: 'Binocumungus',
        url: 'https://cdn.7tv.app/emote/01GSR3JHCR00009S59ZP7E2ASP/1x.webp',
        provider: '7tv',
        id: '01GSR3JHCR00009S59ZP7E2ASP',
        animated: false,
      },
    ],
    bttv: [
      {
        name: 'fLASh',
        url: 'https://cdn.betterttv.net/emote/6337e2d9e6cf26500b422eec/1x',
        provider: 'bttv',
        id: '6337e2d9e6cf26500b422eec',
        animated: false,
        pop: 3,
      },
      {
        name: 'Flashe2',
        url: 'https://cdn.betterttv.net/emote/623dcef13c6f14b688438781/1x',
        provider: 'bttv',
        id: '623dcef13c6f14b688438781',
        animated: false,
      },
      {
        name: 'Binocumungus',
        url: 'https://cdn.betterttv.net/emote/641f3920aec9133850ccbf3a/1x',
        provider: 'bttv',
        id: '641f3920aec9133850ccbf3a',
        animated: false,
        pop: 9,
      },
    ],
    ffz: [
      {
        name: 'HeyQuags',
        url: 'https://cdn.frankerfacez.com/emote/111229/1',
        provider: 'ffz',
        id: '111229',
        animated: false,
      },
      {
        name: 'Binocumungus',
        url: 'https://cdn.frankerfacez.com/emote/721043/1',
        provider: 'ffz',
        id: '721043',
        animated: false,
        width: 96,
        height: 32,
      },
    ],
  },
}

const { catalogPage } = new Function('apiFetch', 'cwCatsOf', `${SRC('catalog-search.js')}\nreturn { catalogPage }`)(
  async () => ({ ok: true, data: ANSWER }),
  cwCatsOf,
)
const hits = async (q) => (await Promise.all(['7tv', 'bttv', 'ffz'].map((p) => catalogPage(p, q, undefined, 1)))).flat()

// Tab: input.js's own trackCompletionForAutoAdd, over the rig's real lawPin
const INPUT = SRC('input.js')
const TRACK = `${cut(INPUT, 'function trackCompletionForAutoAdd(', '\n}\n')}\n}\n`
// the picker's click: emotes.js's own remote branch
const PICK = cut(
  SRC('emotes.js'),
  "if (img.dataset.state === 'remote') {",
  "if (wysiwygEnabled || !('value' in input))",
)

function world() {
  const rig = lawOfferRig({ channelEmoteCaches: { 'chan-a': new Map() } })
  const recentRemoteCompletions = new Map()
  const track = new Function(
    'lawPin',
    'recentRemoteCompletions',
    'REMOTE_COMPLETION_CAP',
    `${TRACK}\nreturn trackCompletionForAutoAdd`,
  )(rig.lawPin, recentRemoteCompletions, 300)
  const click = new Function('hsRemoteTile', 'trackCompletionForAutoAdd', 'img', 'name', `${PICK}`)
  // a tile as emotes.js files it: mcRemoteEmoteIndex under `name#id`, the tile's variant = the id
  const tiles = (typed, found) => {
    rig.remote.clear()
    const out = []
    for (const e of rig.lawPickerSearch(typed, found, false, new Set(['7tv', 'bttv', 'ffz']))) {
      if (!e.remote) continue
      const r = e.raw
      rig.remote.set(r.id ? `${e.name}#${r.id}` : e.name, {
        url: r.url,
        provider: r.source,
        id: r.id,
        zeroWidth: r.zeroWidth,
      })
      out.push({ name: e.name, variant: r.id || '', source: r.source })
    }
    return out
  }
  return {
    rig,
    tiles,
    tab: async (typed) => {
      const catalog = (await hits(typed)).map((h) => rig.lawCatalogEmote(h)).filter(Boolean)
      return rig.findEmoteMatches(typed, { catalog })
    },
    track,
    clickTile: (tile) =>
      click(rig.hsRemoteTile, track, { dataset: { state: 'remote', variant: tile.variant } }, tile.name),
  }
}

// what leaves: the wire's refs, what the row is handed, and what the witness files after the echo
function leave(rig, text) {
  const shipped = rig.lawShip(text, rig.legs, rig.box)
  const hsWitnessRefs = new Function(
    'peekSentRefs',
    'lawStored',
    `${cut(SRC('hs-origins.js'), 'function hsWitnessRefs(', '\nfunction hsWitnessOwnEcho')}\nreturn hsWitnessRefs`,
  )(() => ({ text, refs: shipped.refs, picked: shipped.picked }), rig.lawStored)
  return { shipped, stored: rig.lawStored(shipped.refs), witnessed: hsWitnessRefs('twitch', text) }
}

const CASES = [
  ['bttv', 'fLASh', { p: 'bttv', id: '6337e2d9e6cf26500b422eec' }],
  ['bttv', 'Flashe2', { p: 'bttv', id: '623dcef13c6f14b688438781' }],
  ['ffz', 'HeyQuags', { p: 'ffz', id: '111229' }],
  ['7tv', 'Binocumungus', { p: '7tv', id: '01GDTKGGR800098X7GNB35M38T' }],
]

describe('a catalog pick ships its ref and its own row draws it', () => {
  for (const [provider, name, want] of CASES) {
    test(`Tab into the ${provider} catalog step: ${name}`, async () => {
      const w = world()
      const match = (await w.tab(name)).find((m) => m.name === name)
      expect(match?.source).toBe(provider)
      w.track(match)
      const out = leave(w.rig, `me too ${name} ${name}`)
      expect(out.stored).toEqual({ [name]: want })
      expect(out.shipped.picked).toEqual([name])
      expect(out.shipped.refs[name].provider).toBe(provider)
      expect(out.witnessed.refs).toEqual({ [name]: want })
    })

    test(`picker tile click, ${provider}: ${name}`, async () => {
      const w = world()
      const tile = w.tiles(name, await hits(name)).find((t) => t.name === name && t.source === provider)
      expect(tile).toBeDefined()
      w.clickTile(tile)
      const out = leave(w.rig, name)
      expect(out.stored).toEqual({ [name]: want })
      expect(out.shipped.picked).toEqual([name])
      expect(out.witnessed.refs).toEqual({ [name]: want })
    })
  }

  test('the same name in three catalogs: the tile clicked is the picture that ships', async () => {
    const found = await hits('Binocumungus')
    const w0 = world()
    const tiles = w0.tiles('Binocumungus', found).filter((t) => t.name === 'Binocumungus')
    expect(tiles.map((t) => t.source).sort()).toEqual(['7tv', '7tv', 'bttv', 'ffz'])
    for (const tile of tiles) {
      const w = world()
      w.tiles('Binocumungus', found)
      w.clickTile(tile)
      const out = leave(w.rig, 'Binocumungus')
      expect(out.stored.Binocumungus).toEqual({ p: tile.source, id: tile.variant })
    }
  })

  test('Tab steps over one catalog copy onto another: the last step ships, not the one passed', async () => {
    const w = world()
    const all = (await w.tab('Binocumungus')).filter((m) => m.name === 'Binocumungus')
    for (const m of all) w.track(m)
    const last = all[all.length - 1]
    expect(leave(w.rig, 'Binocumungus').stored.Binocumungus.id).toBe(last.id)
  })

  test('a line with a catalog pick and plain words files only the pick', async () => {
    const w = world()
    w.track((await w.tab('fLASh')).find((m) => m.name === 'fLASh'))
    expect(leave(w.rig, 'hello there fLASh').stored).toEqual({ fLASh: CASES[0][2] })
    expect(leave(w.rig, 'hello there').stored).toBeUndefined()
  })
})
