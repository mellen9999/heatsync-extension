/**
 * kick's dialogs are ark-ui since 12-17 (data-scope="dialog"). On a page with no channel the panel
 * keeps a strip of the window, and kick's login and 2fa dialogs are moved into the rest. The old
 * rule for radix dialogs set the width to the whole page, and it matched the new login too: a 440px
 * form ran 1197px wide (probed on kick.com, 12-19). The new dialog keeps its own width and only its
 * centre moves; its backdrop stops at the panel so the panel still takes a click.
 */
import { describe, expect, test } from 'bun:test'

const CSS = await Bun.file(new URL('../src/multichat/styles/17-platform-position.css', import.meta.url)).text()
const rules = (sel) => {
  const out = []
  for (const m of CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    if (m[1].includes(sel)) out.push({ sel: m[1].trim(), body: m[2] })
  return out
}

describe("kick's ark-ui dialog beside the panel", () => {
  test('the stretch-to-the-page rule leaves ark dialogs alone', () => {
    const old = rules('[role="dialog"][data-state="open"]')
    expect(old.length).toBe(2)
    for (const r of old) {
      expect(r.body).toContain('width: calc(100vw')
      expect(r.sel).toContain(':not([data-scope="dialog"])')
    }
  })
  test('an ark dialog keeps its width: only its centre moves, capped to the page', () => {
    const ark = rules('[data-scope="dialog"][data-part="content"][data-state="open"]')
    expect(ark.length).toBe(2)
    for (const r of ark) {
      expect(r.body).toMatch(/left: calc\(50% [-+] var\(--hs-chat-w, 340px\) \/ 2\)/)
      expect(r.body).toContain('max-width: calc(100vw - var(--hs-chat-w, 340px))')
      expect(r.body).not.toMatch(/(^|[^-])width:/)
    }
  })
  test('the ark backdrop stops at the panel on either side', () => {
    const bd = rules('[data-scope="dialog"][data-part="backdrop"]')
    expect(
      bd.map((r) =>
        r.sel.includes('hs-chat-right')
          ? r.body.includes('right: var(--hs-chat-w')
          : r.body.includes('left: var(--hs-chat-w'),
      ),
    ).toEqual([true, true])
  })
})
