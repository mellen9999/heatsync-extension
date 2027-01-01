/**
 * The native page's emote menu (twitch, kick): an emote you saved, drawn as the ROOM's copy of the same word, offers
 * remove (mellen 2026-12-31: `cards`, saved from the extension, a right-click had block and copy name only). The room's
 * copy carries its own hash (its provider id, or a digest of its url), the saved one the server's, so the set held
 * the emote and the menu did not know it. Yours = the same picture under the same word, whatever hash each copy wears
 * (the site reads the server's hash for both, the panel reads the picture: the page now reads the picture too).
 * The two rows are carved from the real source; the page around them is a stand-in.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const CONTENT = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'content.js'), 'utf8')
function fn(src, head) {
  const start = src.indexOf(head)
  if (start === -1) throw new Error(`"${head}" not found`)
  return src.slice(start, src.indexOf('\n  }\n', start) + 5)
}
const dedent = (code) => code.replace(/^ {2}/gm, '')
const OWNED = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'page-owned.js'), 'utf8')
const CODE = [
  OWNED,
  ...['  function ownedHashOf(', '  function openPageEmoteMenu('].map((h) => dedent(fn(CONTENT, h))),
].join('\n')

const CARDS = 'https://cdn.7tv.app/emote/01G1PZV2BG0009P4EEGHN9X79F'

function menuFor({ wrapperHash, wrapperUrl, inventory, blocked = [] }) {
  const sent = []
  let rows = null
  const img = { dataset: {}, src: wrapperUrl }
  const wrapper = {
    dataset: { emoteHash: wrapperHash, emoteName: 'cards' },
    classList: { contains: () => false },
    querySelector: () => img,
  }
  const env = {
    window: {},
    inventoryHashSet: new Set(inventory.map((e) => e.hash)),
    cachedInventoryEmotes: new Map(inventory.map((e) => [e.name, e])),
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
    removeOwnedEmote: (_w, hash, name) => sent.push({ hash, name }),
    copyEmoteNameRow: () => ({ act: 'copy_name', label: 'copy', fn: () => {} }),
  }
  const { openPageEmoteMenu } = new Function(...Object.keys(env), `${CODE}\nreturn { openPageEmoteMenu }`)(
    ...Object.values(env),
  )
  openPageEmoteMenu({ clientX: 0, clientY: 0 }, wrapper)
  return { acts: rows.map((r) => r.act), rows, sent }
}

describe('the page menu of a word you saved', () => {
  test("the room's copy of the picture you hold offers remove, and removes your copy (its own hash)", () => {
    const m = menuFor({
      wrapperHash: 'room-hash-from-7tv',
      wrapperUrl: `${CARDS}/2x.webp`,
      inventory: [{ name: 'cards', hash: 'server-sha', url: `${CARDS}/1x.webp` }],
    })
    expect(m.acts).toContain('remove_from_set')
    m.rows.find((r) => r.act === 'remove_from_set').fn()
    expect(m.sent).toEqual([{ hash: 'server-sha', name: 'cards' }])
  })

  test('the same hash still offers remove, as before', () => {
    const m = menuFor({
      wrapperHash: 'server-sha',
      wrapperUrl: `${CARDS}/1x.webp`,
      inventory: [{ name: 'cards', hash: 'server-sha', url: `${CARDS}/1x.webp` }],
    })
    expect(m.acts).toContain('remove_from_set')
  })

  test('another picture under the same word is not yours: no remove (rule 10)', () => {
    const m = menuFor({
      wrapperHash: 'other-hash',
      wrapperUrl: 'https://cdn.7tv.app/emote/01ZZZZZZZZZZZZZZZZZZZZZZZZ/2x.webp',
      inventory: [{ name: 'cards', hash: 'server-sha', url: `${CARDS}/1x.webp` }],
    })
    expect(m.acts).not.toContain('remove_from_set')
  })

  test('a word you did not save offers block, never remove', () => {
    const m = menuFor({ wrapperHash: 'room-hash', wrapperUrl: `${CARDS}/2x.webp`, inventory: [] })
    expect(m.acts).toEqual(['block_emote', 'copy_name'])
  })

  test('a blocked one offers unblock only, as before', () => {
    const m = menuFor({
      wrapperHash: 'room-hash',
      wrapperUrl: `${CARDS}/2x.webp`,
      inventory: [{ name: 'cards', hash: 'server-sha', url: `${CARDS}/1x.webp` }],
      blocked: ['room-hash'],
    })
    expect(m.acts).toEqual(['unblock', 'copy_name'])
  })
})
