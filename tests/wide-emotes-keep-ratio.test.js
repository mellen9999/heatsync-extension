// a wide emote keeps its real ratio on every surface: a thumb slot fixes the HEIGHT and lets the
// width follow (never a square box that letterboxes a 3:1 emote to a sliver). Reads the real rules.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '..', 'src')
const read = (f) => readFileSync(join(SRC, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const FILES = {
  'multichat/styles/11-input-composer.css': ['.hs-mc-emote-preview'],
  'multichat/styles/10-emotes.css': ['.hs-mc-emote', '.hs-mc-picker-emote'],
  'content/kick-autocomplete-hook.js': ['.hs-ac-img'],
  'content/heatsync-button.js': ['.heatsync-history-thumb', '.hs-discover-thumb', '.heatsync-import-preview img'],
}
const body = (src, sel) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp(`^\\s*(?:#\\$\\{EMOTE_DROPDOWN_ID\\} )?${esc}\\s*\\{([^}]*)\\}`, 'm').exec(src)
  return m ? m[1] : null
}

describe('wide emotes keep their ratio', () => {
  for (const [file, sels] of Object.entries(FILES)) {
    for (const sel of sels) {
      test(`${sel}`, () => {
        const b = body(read(file), sel)
        expect(b).not.toBeNull()
        expect(b).not.toMatch(/aspect-ratio\s*:\s*1/)
        expect(b).not.toMatch(/object-fit\s*:\s*(fill|cover)/)
        // a fixed width beside a fixed height is the square box that slivers a wide emote
        const w = /(?:^|[;\s])width\s*:\s*([^;]+)/.exec(b)?.[1].trim()
        expect(w === undefined || /^auto/.test(w)).toBe(true)
        expect(b).toMatch(/(?:^|[;\s])height\s*:/)
      })
    }
  }
})
