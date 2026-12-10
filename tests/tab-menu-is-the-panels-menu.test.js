// The tab right-click menu (edit / remove; the live tab's; a channel's links) is appended to <body>, so it took the
// host page's font instead of the panel's, showed the browser's rounded focus ring on the focused row, and the
// channel-links menu lit its hovered row var(--hs-bg) on var(--hs-bg). Now it is square, in the panel's font, white plate on hover/focus.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = readFileSync(
  join(import.meta.dir, '..', 'src', 'multichat', 'styles', '09-tooltips-menus.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '')

const rd = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')

describe('#hs-mc-ctx-menu', () => {
  test('no inline font-family:inherit overrides the stylesheet', () => {
    for (const f of ['main-overlay.js', 'panel-actions.js'])
      expect(rd(f)).not.toMatch(/min-width:150px;[^']*font-family/)
  })
  test('takes the panel font like the other menus', () => {
    expect(css).toMatch(/#hs-mc-ctx-menu,\s*\.hs-mc-ctx\s*\{\s*font-family:\s*var\(--hs-mc-font, monospace\)/)
  })
  test('a row has no browser focus ring, and hover and focus are the white plate with black ink', () => {
    expect(css).toMatch(/#hs-mc-ctx-menu > div\s*\{\s*outline:\s*none/)
    expect(css).toMatch(
      /#hs-mc-ctx-menu > div:hover,\s*#hs-mc-ctx-menu > div:focus\s*\{\s*background:\s*var\(--hs-fg\) !important;\s*color:\s*var\(--hs-bg\) !important/,
    )
  })
})
