/**
 * The add and edit channel forms sit in one centred column. A plain `center` on a column taller than its pane puts the
 * overflow above the top as well as below, and a scroller can not scroll to above its start: the edit form's twitch row
 * was out of reach in a short panel (s30 firefox, 345px tall: "could not be scrolled into view"). `safe center` centres
 * what fits and starts at the top what does not.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../src/multichat/channel-mgmt.js', import.meta.url), 'utf8')

test('the form column centres only what fits', () => {
  const css = src.match(/const MC_FORM_PANE_CSS =\s*'([^']+)'/)?.[1] || ''
  expect(css).toContain('justify-content:safe center;')
  expect(css).not.toMatch(/justify-content:center/)
})

test('every form takes its column from the one string', () => {
  expect(src.match(/style\.cssText = MC_FORM_PANE_CSS/g)?.length).toBe(3)
})
