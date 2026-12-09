/**
 * The route's real answer for `vincearrive` (tests/fixtures) through the real chain Tab runs: catalog-search.js
 * (the one request), the three mcSearch*Api of emotes.js, the real modifier grammar, the emote law, and
 * fetchRemoteEmoteMatches. Typed lowercase, signed out, a room with no such emote: the exact name VinceArrive
 * is the first pick and completes the word.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cwCatsOf } from '../src/lib/emote-cw.js'
import { lawOfferRig } from './helpers/law-offer-rig.js'

const read = (...p) => readFileSync(join(import.meta.dir, '..', 'src', ...p), 'utf8')
const INPUT = read('multichat', 'input.js')
const CATALOG = read('multichat', 'catalog-search.js')
const EMOTES = read('multichat', 'emotes.js')
const MODS = read('lib', 'modifiers.js')
const answer = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures', 'emote-search-vincearrive.json'), 'utf8'))

const a = INPUT.indexOf('let _acRemoteAbort = null')
const b = INPUT.indexOf('// Colon-triggered dropdown state')
const c = EMOTES.indexOf('async function mcSearch7tvApi')
const d = EMOTES.indexOf('// Native HeatSync emote directory.')

describe('tab on a lowercase word the catalog holds by its exact name', () => {
  test('vincearrive + Tab offers VinceArrive first', async () => {
    const rig = lawOfferRig({
      channelEmoteCaches: {
        'chan-a': new Map([['KEKW', { url: 'https://cdn.7tv.app/emote/A/1x.avif', source: '7tv', state: 'global' }]]),
      },
    })
    const search = 'vincearrive'
    const acState = {
      active: true,
      matches: rig.findEmoteMatches(search),
      index: -1,
      search,
      remoteDone: false,
      remotePending: false,
      _remotePage: 0,
      _remoteExhausted: null,
      _catalog: null,
    }
    const inserted = []
    const asked = []
    const apiFetch = async (path) => {
      asked.push(path)
      return { ok: true, data: answer }
    }
    const fns = new Function(
      'apiFetch',
      'MC_PAGE_SIZE',
      'cwCatsOf',
      'recentRemoteCompletions',
      'REMOTE_COMPLETION_CAP',
      'findEmoteMatches',
      'lawCatalogEmote',
      'insertCompletionKeepOpen',
      'showCycleTooltip',
      'acState',
      `${MODS.slice(0, MODS.indexOf('function hsModComposeAll'))}\n${CATALOG}\n${EMOTES.slice(c, d)}\n${INPUT.slice(a, b)}\nreturn { fetchRemoteEmoteMatches }`,
    )(
      apiFetch,
      { '7tv': 24, bttv: 100, ffz: 200 },
      cwCatsOf,
      new Map(),
      300,
      rig.findEmoteMatches,
      rig.lawCatalogEmote,
      (m) => inserted.push(m),
      () => {},
      acState,
    )
    expect(acState.matches).toEqual([])
    await fns.fetchRemoteEmoteMatches(search)
    expect(asked).toEqual(['/api/emote-search?q=vincearrive&p=7tv,bttv,ffz'])
    expect(acState.matches[0]?.name).toBe('VinceArrive')
    expect(inserted.map((m) => m.name)).toEqual(['VinceArrive'])
  })
})
