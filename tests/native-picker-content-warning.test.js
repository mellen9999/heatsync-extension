/**
 * The NATIVE picker (heatsync-button.js, the overlay off) hides a flagged emote until the viewer opts in, on every
 * list it draws: the channel / global / mine tabs, the recents, the removed list, a search. And it searches 7tv and
 * ffz through heatsync's catalog only: a provider's own answer says nothing of our scan.
 *
 * The file cannot be imported (a content script in one closure), so the real functions are carved out and run.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CW_SETTING_BY_CAT, cwCatsOf, cwHiddenCat } from '../src/lib/emote-cw.js'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'heatsync-button.js'), 'utf8')
const cut = (a, b) => {
  const s = SRC.indexOf(a)
  if (s < 0) throw new Error(`${a} not found`)
  const e = SRC.indexOf(b, s)
  if (e < 0) throw new Error(`${b} not found`)
  return SRC.slice(s, e)
}
const GATE = cut('const pickerCwShow', 'chrome.storage.local.get(Object.values(CW_SETTING_BY_CAT)')
const SEARCH_API = cut('async function searchCatalogApi(', '    const search7tvApi')
const RESULTS = cut('function renderSearchResults(', '    // Add (if needed) + paste + close')

const lewd = { name: 'agagao', hash: 'h1', cw_cats: ['sexual'] }
const gun = { name: 'rifle', hash: 'h2', nsfw: false, cw_cats: ['weapons'] }
const bare = { name: 'bare', hash: 'h3', nsfw: true }
const calm = { name: 'catJAM', hash: 'h4' }

/** the picker's gate, with the settings the viewer has chosen */
function gate(show = {}) {
  const calls = { updated: 0, rendered: 0 }
  const world = new Function(
    'cwCatsOf',
    'cwHiddenCat',
    'CW_SETTING_BY_CAT',
    'panelOpen',
    'updateTabCounts',
    'renderEmoteGrid',
    `${GATE}\nreturn { pickerCwHidden, pickerShown, takePickerCw }`,
  )(
    cwCatsOf,
    cwHiddenCat,
    CW_SETTING_BY_CAT,
    true,
    () => calls.updated++,
    () => calls.rendered++,
  )
  world.takePickerCw(show)
  return { ...world, calls }
}

describe('the gate', () => {
  test('nothing shows before the settings are read, and only a real true opts in', () => {
    const g = gate({})
    expect(g.pickerShown([lewd, gun, bare, calm]).map((e) => e.name)).toEqual(['catJAM'])
    const g2 = gate({ viewer_show_sexual: 'true', viewer_show_weapon: 1 })
    expect(g2.pickerShown([lewd, gun, bare, calm]).map((e) => e.name)).toEqual(['catJAM'])
  })

  test('a category opted in shows its emotes and no other', () => {
    const g = gate({ viewer_show_sexual: true })
    expect(g.pickerShown([lewd, gun, bare, calm]).map((e) => e.name)).toEqual(['agagao', 'bare', 'catJAM'])
  })

  test('an emote in two categories needs both; a category no setting covers never shows', () => {
    const g = gate({ viewer_show_sexual: true })
    expect(g.pickerCwHidden({ cw_cats: ['sexual', 'drugs'] })).toBe(true)
    expect(g.pickerCwHidden({ cw_cats: ['self_harm'] })).toBe(true)
    expect(g.pickerCwHidden({ cw_cats: ['sexual'] })).toBe(false)
  })

  test('a setting turned off repaints the open panel; the same value repaints nothing', () => {
    const g = gate({ viewer_show_sexual: true })
    const before = { ...g.calls }
    g.takePickerCw({ viewer_show_sexual: true })
    expect(g.calls).toEqual(before)
    g.takePickerCw({ viewer_show_sexual: false })
    expect(g.calls.rendered).toBe(before.rendered + 1)
    expect(g.pickerShown([lewd, calm]).map((e) => e.name)).toEqual(['catJAM'])
  })

  test('the lists keep their flags: switching a category back on shows the same rows with no refetch', () => {
    const g = gate({})
    const rows = [lewd, calm]
    expect(g.pickerShown(rows)).toHaveLength(1)
    g.takePickerCw({ viewer_show_sexual: true })
    expect(g.pickerShown(rows)).toHaveLength(2)
  })
})

describe('a search', () => {
  /** renderSearchResults, run against stub lists; returns what it handed to the row list */
  function search({ show = {}, channel = [], global = [], mine = [], providers = {}, hs = [] }) {
    const { pickerCwHidden, pickerShown } = gate(show)
    let drawn = null
    const grid = { firstChild: null, appendChild() {}, removeChild() {} }
    const run = new Function(
      'pickerCwHidden',
      'pickerShown',
      'channelEmotesCache',
      'globalEmotesCache',
      'inventoryEmotesCache',
      'PROVIDER_NAMES',
      'pickerSources',
      'providerLastQuery',
      'providerResults',
      'providerInFlight',
      'providerErrors',
      'hsIndexQuery',
      'hsIndexResults',
      'hsIndexInFlight',
      'searchQuery',
      'fuzzyScore',
      'hasExternalSource',
      'renderEmoteResultList',
      'document',
      't',
      `${RESULTS}\nreturn renderSearchResults`,
    )(
      pickerCwHidden,
      pickerShown,
      channel,
      global,
      mine,
      ['7tv', 'ffz'],
      new Set(['7tv', 'ffz']),
      { '7tv': 'a', ffz: 'a' },
      { '7tv': providers['7tv'] || [], ffz: providers.ffz || [] },
      { '7tv': false, ffz: false },
      { '7tv': null, ffz: null },
      'a',
      hs,
      false,
      'a',
      () => 1,
      () => true,
      (_g, items) => {
        drawn = items
      },
      { createElement: () => ({ appendChild() {}, className: '', textContent: '' }) },
      (k) => k,
    )
    run(grid, true)
    return (drawn || []).map((e) => e.name)
  }

  test('every pool is gated: channel, global, mine, a provider answer, the heatsync index', () => {
    const all = {
      channel: [lewd, calm],
      global: [{ name: 'gg', hash: 'g1', cw_cats: ['gore'] }],
      mine: [
        { name: 'mineLewd', hash: 'm1', nsfw: true },
        { name: 'mineOk', hash: 'm2' },
      ],
      providers: {
        '7tv': [{ name: 'p7', cw_cats: ['drugs'] }, { name: 'p7ok' }],
        ffz: [{ name: 'pf', cw_cats: ['hate'] }],
      },
      hs: [
        { name: 'hsLewd', provider: 'upload', cw_cats: ['sexual'] },
        { name: 'hsOk', provider: 'upload' },
      ],
    }
    expect(search({ ...all }).sort()).toEqual(['catJAM', 'hsOk', 'mineOk', 'p7ok'].sort())
    expect(search({ ...all, show: { viewer_show_sexual: true } }).sort()).toEqual(
      ['agagao', 'catJAM', 'hsLewd', 'hsOk', 'mineLewd', 'mineOk', 'p7ok'].sort(),
    )
  })
})

describe('the provider search', () => {
  const run = (answer) => {
    const sent = []
    const api = new Function('browser', 'cwCatsOf', 'DOMException', `${SEARCH_API}\nreturn searchCatalogApi`)(
      {
        runtime: {
          sendMessage: async (m) => {
            sent.push(m)
            return answer
          },
        },
      },
      cwCatsOf,
      DOMException,
    )
    return { api, sent }
  }
  const sig = { aborted: false }

  test('asks heatsync, one provider, no login, and carries what each result is flagged as', async () => {
    const { api, sent } = run({
      ok: true,
      data: {
        results: {
          '7tv': [
            {
              name: 'agagao',
              url: 'https://cdn.7tv.app/emote/A/1x.webp',
              id: 'A',
              animated: true,
              cw_cats: ['sexual'],
              nsfw: true,
            },
            { name: 'ok', url: 'https://cdn.7tv.app/emote/B/1x.webp', id: 'B' },
            { name: 'bad', url: 'javascript:1' },
          ],
        },
      },
    })
    const out = await api('7tv', 'a&b', sig)
    expect(sent).toEqual([{ type: 'api_fetch', path: '/api/emote-search?q=a%26b&p=7tv', method: 'GET', auth: false }])
    expect(out.map((e) => [e.name, e.cw_cats])).toEqual([
      ['agagao', ['sexual']],
      ['ok', undefined],
    ])
    expect(out[0]).toMatchObject({ provider: '7tv', id: 'A', animated: true })
  })

  test('a server that cannot answer is a failed search, never a direct call', async () => {
    for (const answer of [{ ok: false, status: 503, error: 'flags_unavailable' }, undefined, { ok: true, data: {} }]) {
      const { api } = run(answer)
      await expect(api('ffz', 'x', sig)).rejects.toThrow()
    }
  })

  test('an aborted search throws AbortError', async () => {
    const { api } = run({ ok: true, data: { results: { '7tv': [] } } })
    await expect(api('7tv', 'x', { aborted: true })).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('the other lists', () => {
  test('the tabs, the recents, the removed list and the counts all read through the gate', () => {
    expect(SRC).toContain('emotes = pickerShown(channelEmotesCache)')
    expect(SRC).toContain('pickerShown(globalEmotesCache).filter((e) => !channelNames.has(e.name))')
    expect(SRC).toContain('emotes = pickerShown(isLoggedIn ? inventoryEmotesCache : deviceFavsCache)')
    expect(SRC).toContain('const removed = pickerShown(removedEmotesCache)')
    expect(SRC).toContain('countChannel.textContent = pickerShown(channelEmotesCache).length')
    expect(SRC).toMatch(/_virtualRecents = recentEmotes\.filter\(\s*\(r\) =>\s*!pickerCwHidden\(r\)/)
  })

  test('a pick keeps what it is flagged as, so the recents can hide it again later', () => {
    expect(SRC).toContain('cw_cats: cwCatsOf(emote) || undefined')
  })

  test('the viewer settings are read at start and followed when they change', () => {
    expect(SRC).toContain('chrome.storage.local.get(Object.values(CW_SETTING_BY_CAT)')
    expect(SRC).toMatch(/for \(const key of Object\.values\(CW_SETTING_BY_CAT\)\) if \(changes\[key\]\) cw\[key\]/)
  })

  test('no direct provider search is left in the file', () => {
    expect(SRC).not.toContain('api.7tv.app')
    expect(SRC).not.toContain('api.frankerfacez.com')
  })
})
