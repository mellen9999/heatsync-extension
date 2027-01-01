/**
 * The native twitch / kick page's emote menu offers add to / remove from favorites, the same row the panel's menu,
 * the site and the desktop app have (mellen 2026-12-31: a menu missing rows he expects is a missing row in every app).
 * The row is the panel's own (multichat/emote-favorites.js hands it over as window.__hsFavKit), so the list, its cap
 * (32 / 9000B on the account's copy, 300 on the device) and where it is kept are the one store; the page menu only
 * carries it. The page menu is carved from the real source; the panel's list runs as shipped.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { lawOfferRig } from './helpers/law-offer-rig.js'

const CONTENT = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'content.js'), 'utf8')
const OWNED = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'page-owned.js'), 'utf8')
function fn(head) {
  const start = CONTENT.indexOf(head)
  if (start === -1) throw new Error(`"${head}" not found`)
  return CONTENT.slice(start, CONTENT.indexOf('\n  }\n', start) + 5).replace(/^ {2}/gm, '')
}
const CODE = [OWNED, fn('  function ownedHashOf('), fn('  function openPageEmoteMenu(')].join('\n')

const CARDS = 'https://cdn.7tv.app/emote/01G1PZV2BG0009P4EEGHN9X79F'

function page(kit, { blocked = [] } = {}) {
  let rows = null
  const img = { dataset: {}, src: `${CARDS}/2x.webp` }
  const wrapper = {
    dataset: { emoteHash: 'room-hash', emoteName: 'cards' },
    classList: { contains: () => false },
    querySelector: () => img,
  }
  const env = {
    window: kit ? { __hsFavKit: kit } : {},
    inventoryHashSet: new Set(),
    cachedInventoryEmotes: new Map(),
    blockedEmotes: new Set(blocked),
    globalNameSet: new Set(),
    pendingOperations: new Set(),
    hsPageMenu: (_x, _y, _h, r) => {
      rows = r
    },
    t: (k) => k,
    signal: undefined,
    blockPageEmote: () => {},
    unblockPageEmote: () => {},
    removeOwnedEmote: () => {},
    copyEmoteNameRow: () => ({ act: 'copy_name', label: 'copy', fn: () => {} }),
  }
  const { openPageEmoteMenu } = new Function(...Object.keys(env), `${CODE}\nreturn { openPageEmoteMenu }`)(
    ...Object.values(env),
  )
  openPageEmoteMenu({ clientX: 0, clientY: 0 }, wrapper)
  return { acts: rows.map((r) => r.act), rows, wrapper, img }
}

describe('the twitch page menu carries the favorites row', () => {
  test('the panel hands a row over: it is first, ahead of block and copy name', () => {
    const asked = []
    const row = { act: 'pin', label: 'mc_fav_add', fn: () => {} }
    const m = page({
      row: (info) => {
        asked.push(info)
        return row
      },
    })
    expect(m.acts).toEqual(['pin', 'block_emote', 'copy_name'])
    expect(asked).toEqual([{ emoteName: 'cards', emoteUrl: `${CARDS}/2x.webp`, wrapper: m.wrapper }])
  })

  test('a blocked emote still offers it, then unblock', () => {
    const m = page({ row: () => ({ act: 'unpin', label: 'mc_fav_remove', fn: () => {} }) }, { blocked: ['room-hash'] })
    expect(m.acts).toEqual(['unpin', 'unblock', 'copy_name'])
  })

  test('no panel in the tab, or a picture it cannot name: no row, the rest as before', () => {
    expect(page(null).acts).toEqual(['block_emote', 'copy_name'])
    expect(page({ row: () => null }).acts).toEqual(['block_emote', 'copy_name'])
  })
})

describe('the row is the panel list, its cap and its store', () => {
  const room = { name: 'cards', url: `${CARDS}/2x.webp` }
  function rigWith() {
    const rig = lawOfferRig({})
    rig.kv.set('auth_token', 'x')
    rig.fetch = () => ({ ok: true, ts: 1 })
    const info = {
      emoteName: 'cards',
      emoteUrl: room.url,
      source: undefined,
      wrapper: { dataset: { emoteHash: 'h1' } },
    }
    return { rig, info, kit: rig.win.__hsFavKit }
  }

  test('the panel module offers the kit to the page', () => {
    expect(typeof rigWith().kit.row).toBe('function')
  })

  test('pin: the row says add, runs through the list the panel keeps, and then says remove', () => {
    const { rig, info, kit } = rigWith()
    const add = kit.row(info)
    expect([add.act, add.label]).toEqual(['pin', 'mc_fav_add'])
    add.fn()
    expect(rig.favorites().map((f) => f.name)).toEqual(['cards'])
    const del = kit.row(info)
    expect([del.act, del.label]).toEqual(['unpin', 'mc_fav_remove'])
    del.fn()
    expect(rig.favorites()).toEqual([])
  })

  test('the account keeps 32: a 33rd pin leaves the account copy at 32, the device keeps it', async () => {
    const { rig, kit } = rigWith()
    for (let i = 0; i < 33; i++) {
      const id = `01G1PZV2BG0009P4EEGHN9X${String(i).padStart(3, '0')}`
      kit
        .row({ emoteName: `pic${i}`, emoteUrl: `https://cdn.7tv.app/emote/${id}/2x.webp`, wrapper: { dataset: {} } })
        .fn()
    }
    expect(rig.favorites().length).toBe(33)
    expect(rig.favBase().length).toBeLessThanOrEqual(32)
  })

  test('a picture with no https address has no row', () => {
    const { kit } = rigWith()
    expect(kit.row({ emoteName: 'cards', emoteUrl: 'http://x/a.png', wrapper: { dataset: {} } })).toBeNull()
  })
})
