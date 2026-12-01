// An emote search that matched nothing drew a blank grid: the flat result was handed to renderEmoteSections as
// ONE section with zero emotes, so its "no matches" line (only drawn for zero sections) never showed. The emoji
// and gif tabs already say it; the emote tab hands over no section when there is nothing to show.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'emotes.js'), 'utf8')

describe('emote picker, a search with no results', () => {
  test('hands the renderer no section, so the empty line draws', () => {
    expect(src).toMatch(/const flatSection = flatEntries\.length \? \[[^\]]*\] : \[\]/)
    expect(src).toContain('renderEmoteSections(flatSection, mcEmptyMsg(query, mcPickerSources), { noHeaders: true })')
  })
  test('the renderer draws the empty message for zero sections without headers', () => {
    const fn = src.slice(src.indexOf('function renderEmoteSections'))
    expect(fn.slice(0, 1200)).toContain('<div class="hs-mc-picker-empty">${escapeHtml(emptyMsg)}</div>')
  })
})
