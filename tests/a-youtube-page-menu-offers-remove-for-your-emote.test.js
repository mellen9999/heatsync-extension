/**
 * The youtube page's emote menu: an emote you saved, drawn as the room's copy of the same word, offers remove, the
 * same as the twitch page's menu (mellen 2026-12-31: `cards`, saved from the extension, a right-click had block and
 * copy name only, and he said it was every app). Yours = the same picture under the same word whatever hash each copy
 * wears, read by the one shared check (content/page-owned.js). The handler is carved from the real source; the page
 * around it is a stand-in.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '..', 'src', 'content')
const YT = readFileSync(join(SRC, 'youtube-content.js'), 'utf8')
const OWNED = readFileSync(join(SRC, 'page-owned.js'), 'utf8')
const from = YT.indexOf("'contextmenu',", YT.indexOf('Right-click menu on YT emotes'))
const start = YT.indexOf('(e) => {', from)
const HANDLER = YT.slice(start, YT.indexOf('\n    },\n    { capture: true, signal },', start) + 6)

const CARDS = 'https://cdn.7tv.app/emote/01G1PZV2BG0009P4EEGHN9X79F'

function menuFor({ room, inventory, blocked = [] }) {
  const sent = []
  const toasts = []
  let rows = null
  const img = {
    nodeName: 'IMG',
    alt: 'cards',
    classList: { contains: () => true },
    hasAttribute: () => blocked.length > 0,
  }
  const env = {
    renderMap: new Map([['cards', room]]),
    renderBlockedByName: new Map(),
    blockedEmotes: new Set(blocked),
    lastInventory: inventory,
    ytBlockKeys: (em) => [em.hash],
    rebuildEmoteMap: () => {},
    lastGlobals: [],
    safeSendMessage: (m) => {
      sent.push(m)
      return Promise.resolve({ success: true, status: 200 })
    },
    showYtToast: (x) => toasts.push(x),
    emoteNoticeOf: (op, _r, name) => ({ id: `${op}.ok`, text: `${op} ${name}` }),
    t: (k) => k,
    signal: undefined,
    hsPageMenu: (_x, _y, _h, r) => {
      rows = r
    },
  }
  const make = new Function(...Object.keys(env), `${OWNED}\nreturn (${HANDLER})`)
  make(...Object.values(env))({
    target: img,
    clientX: 0,
    clientY: 0,
    preventDefault() {},
    stopImmediatePropagation() {},
  })
  return { acts: rows.map((r) => r.act), rows, sent, toasts }
}

const room = { name: 'cards', hash: 'room-hash', url: `${CARDS}/2x.webp` }
const saved = { name: 'cards', hash: 'server-sha', url: `${CARDS}/4x.avif` }

describe('the youtube page menu of a word you saved', () => {
  test("the room's copy of the picture you hold offers remove, and removes your copy", async () => {
    const m = menuFor({ room, inventory: [saved] })
    expect(m.acts).toEqual(['block_emote', 'remove_from_set', 'copy_name'])
    m.rows.find((r) => r.act === 'remove_from_set').fn()
    await Promise.resolve()
    expect(m.sent).toEqual([{ type: 'remove_from_inventory', emoteHash: 'server-sha', emoteName: 'cards' }])
    await Promise.resolve()
    expect(m.toasts).toEqual(['remove cards'])
  })

  test('the room copy that is the very hash your set holds offers it too', () => {
    const m = menuFor({ room, inventory: [{ ...saved, hash: 'room-hash' }] })
    expect(m.acts).toContain('remove_from_set')
  })

  test('another picture under the word is not yours: no remove', () => {
    const other = { ...saved, url: 'https://cdn.7tv.app/emote/01OTHERPICTURE0000000000/4x.avif' }
    expect(menuFor({ room, inventory: [other] }).acts).toEqual(['block_emote', 'copy_name'])
  })

  test('nothing saved: block and copy name', () => {
    expect(menuFor({ room, inventory: [] }).acts).toEqual(['block_emote', 'copy_name'])
  })

  test('blocked: unblock and copy name, no remove', () => {
    expect(menuFor({ room, inventory: [saved], blocked: ['room-hash'] }).acts).toEqual(['unblock', 'copy_name'])
  })
})
