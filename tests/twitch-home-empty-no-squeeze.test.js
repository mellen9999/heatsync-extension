/**
 * twitch home/directory with ZERO chat tabs: the panel is display:none
 * (hs-twitch-no-channel-empty), so the body squeeze that reserves its column
 * must not apply either — it left a blank white 340px strip on twitch.tv/.
 * Every body-level squeeze rule keyed on hs-twitch-no-channel has to opt out
 * of the -empty state; a user WITH tabs keeps the squeeze (panel is shown).
 */

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const CSS = readFileSync(new URL('../src/multichat/styles/17-platform-position.css', import.meta.url), 'utf8')

// rule blocks whose selector targets the BODY itself (ends at .hs-chat-<dock>, or :has() on it)
const rules = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }))
const squeeze = rules.filter(
  (r) =>
    /body\.hs-platform-twitch\.hs-twitch-no-channel[^,]*\.hs-chat-(right|left|top|bottom)(:has\([^)]*\))?\s*(,|$)/.test(
      r.sel,
    ) && /(\bwidth|margin-left|margin-top|\bheight|padding-top)\s*:/.test(r.body),
)

describe('twitch no-channel squeeze vs empty panel', () => {
  test('finds the squeeze rules', () => {
    expect(squeeze.length).toBeGreaterThanOrEqual(4)
  })
  test('every body squeeze rule excludes the empty (hidden panel) state', () => {
    for (const r of squeeze) {
      for (const s of r.sel.split(',')) {
        if (/hs-twitch-no-channel/.test(s) && !/#hs-mc-container|top-nav-container|sunlight-root/.test(s)) {
          expect(s).toContain(':not(.hs-twitch-no-channel-empty)')
        }
      }
    }
  })
})
