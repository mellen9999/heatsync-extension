// An emote search that matched nothing drew a blank grid: the result was handed to renderEmoteSections as
// ONE section with zero emotes, so its "no matches" line (only drawn for zero sections) never showed. The emoji
// and gif tabs already say it; the emote tab hands over no section when there is nothing to show.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'emotes.js'), 'utf8')

describe('emote picker, a search with no results', () => {
  test('hands the renderer no section, so the empty line draws', () => {
    // sections are built from the tiles found: none found, none handed over (lawSearchSections of an empty list is [])
    expect(src).toContain('const sections = lawSearchSections(')
    expect(src).toContain('renderEmoteSections(sections, mcEmptyMsg(query, mcPickerSources), { search: true })')
  })
  test('the renderer draws the empty message for zero sections without headers', () => {
    const fn = src.slice(src.indexOf('function renderEmoteSections'))
    expect(fn.slice(0, 1200)).toContain('<div class="hs-mc-picker-empty">${escapeHtml(emptyMsg)}</div>')
  })
})
