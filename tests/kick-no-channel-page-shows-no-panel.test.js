/**
 * kick's home, browse, categories and following pages have no chat. A hard load there mounts no
 * panel (main.js, isKickChannelRoute), but a panel carried over from a channel by an in-page nav
 * stayed, and the room kept for it (body narrowed by the chat width) left a dead column or a
 * floating panel over the page (1.7.221). On a page with no channel the panel is hidden, not
 * unmounted: its tabs, scroll, draft and chat buffers stay, and the next channel page shows it as
 * it was. kick's page keeps the whole window, so no rule narrows or insets it for a panel.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const CSS = readFileSync(
  join(import.meta.dir, '..', 'src', 'multichat', 'styles', '17-platform-position.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '')
const rules = []
for (const m of CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g))
  rules.push({ sels: m[1].split(',').map((x) => x.trim()), body: m[2] })
const withSel = (re) => rules.filter((r) => r.sels.some((s) => re.test(s)))

describe('kick: a page with no channel shows no panel', () => {
  test('the panel and its resize handles are hidden by display, so nothing is unmounted', () => {
    const hide = withSel(/^body\.hs-platform-kick\.hs-kick-no-channel #hs-mc-container$/)
    expect(hide.length).toBe(1)
    expect(hide[0].body).toMatch(/display: none !important/)
    for (const id of ['hs-mc-resize-handle', 'hs-kick-resize-handle', 'hs-c-resize-handle'])
      expect(hide[0].sels).toContain(`body.hs-platform-kick.hs-kick-no-channel #${id}`)
    expect(hide[0].body).not.toMatch(/remove|visibility|opacity/)
  })
  test('that is the only rule left for the page kind: nothing narrows or insets kick for a panel', () => {
    const left = withSel(/hs-kick-no-channel/).filter(
      (r) => !r.sels.every((s) => s.startsWith('body.hs-platform-kick.hs-kick-no-channel #hs-')),
    )
    // the others only EXCLUDE the page kind (:not), they never reserve for it
    for (const r of left)
      for (const s of r.sels) if (/hs-kick-no-channel/.test(s)) expect(s).toContain(':not(.hs-kick-no-channel)')
    expect(CSS).not.toMatch(/hs-kick-strip/)
  })
  test("a channel page's docked insets leave the no-channel page alone", () => {
    for (const pos of ['left', 'top', 'bottom']) {
      const plain = withSel(new RegExp(`^body\\.hs-platform-kick\\.hs-chat-${pos} main$`))
      expect(plain).toEqual([])
      expect(
        withSel(new RegExp(`^body\\.hs-platform-kick:not\\(\\.hs-kick-no-channel\\)\\.hs-chat-${pos} main$`)).length,
      ).toBe(1)
    }
  })
})
