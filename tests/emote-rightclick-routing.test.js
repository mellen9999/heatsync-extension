/**
 * Emote right-click routing — a right-click on an emote opens its menu and acts on nothing (mellen 2026-12-28:
 * "right click menu on all, forget insta block"). The menu holds what the plain click used to do: blocked →
 * unblock, in your inventory → block + remove from set, anything else → block.
 *
 * History: 2026-08-03 plain right-click became always-block; 2026-10-18 it removed an owned emote; 2026-12-28 it
 * opens the menu (the shift menu is the menu now). The handler is a document-level capture listener wired into the
 * bundle — pinned at source level like the other reader-loop wiring tests.
 */

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const INPUT_SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
const SCHEMA_SRC = readFileSync(join(import.meta.dir, '..', 'src', 'lib', 'settings-schema.js'), 'utf8')
const EN_LOCALE = readFileSync(join(import.meta.dir, '..', 'src', '_locales', 'en', 'messages.json'), 'utf8')

// Carve the global contextmenu handler (plain right-click routing).
const handlerStart = INPUT_SRC.indexOf('// Global right-click handler for ALL emotes')
const handlerEnd = INPUT_SRC.indexOf('{ capture: true, signal: mcSignal }', handlerStart)
const HANDLER = INPUT_SRC.slice(handlerStart, handlerEnd)

// Carve the shift menu builder.
const menuStart = INPUT_SRC.indexOf('function openEmoteCtxMenu(')
const menuEnd = INPUT_SRC.indexOf('function openEmojiCtxMenu(', menuStart)
const MENU = INPUT_SRC.slice(menuStart, menuEnd)

describe('right-click: the menu, never an act', () => {
  test('carve markers found', () => {
    expect(handlerStart).toBeGreaterThan(-1)
    expect(handlerEnd).toBeGreaterThan(handlerStart)
    expect(menuStart).toBeGreaterThan(-1)
    expect(menuEnd).toBeGreaterThan(menuStart)
  })

  test('the handler opens the menu for every emote and calls no block, unblock or remove itself', () => {
    expect(HANDLER).toContain('openEmoteCtxMenu(e.clientX, e.clientY')
    expect(HANDLER).not.toContain('unblockEmote(')
    expect(HANDLER).not.toContain('removeEmoteFromInventory(')
    expect(HANDLER).not.toContain('blockEmote(')
  })

  test('load-bearing guards survived: stack expand, emoji menu', () => {
    expect(HANDLER).toContain('.hs-mc-emote-stack:not(.expanded)')
    expect(HANDLER).toContain('openEmojiCtxMenu')
  })
})

describe('the menu owns removal + block', () => {
  test('remove from set gated to genuine inventory emotes', () => {
    expect(MENU).toContain("state === 'owned' && inventoryEmotes.has(emoteName)")
    expect(MENU).toContain("label: t('mc_input_remove_from_set')")
    expect(MENU).toContain('removeEmoteFromInventory(emoteName, targetEl)')
  })

  test('block/unblock reachable from the menu too', () => {
    expect(MENU).toContain("label: t('content_card_block')")
    expect(MENU).toContain("label: t('mc_input_unblock')")
  })

  test('handler passes the clicked element through for picker-tile cleanup', () => {
    expect(HANDLER).toContain('targetEl: e.target')
  })
})

describe('dead right-click-block toggle fully removed', () => {
  test('gone from settings schema', () => {
    expect(SCHEMA_SRC).not.toContain('right-click-block')
  })
  test('gone from en locale', () => {
    expect(EN_LOCALE).not.toContain('sub_right_click_block')
  })
})
