import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * A "chat is exploding" row carries no permalink, here as on the site: the row itself opens that chat. The
 * owner's call: the ¶ was noise on a row that already does the one thing it is for.
 */
const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-messages.js'), 'utf8')
const start = SRC.indexOf("if (m.type === 'moment') {")
const block = SRC.slice(start, SRC.indexOf('\n  }\n', start))

describe('the heat spike row', () => {
  test('draws its label and words, and no link to the moment page', () => {
    expect(start).toBeGreaterThan(0)
    expect(block).toContain('\\u{1F30B}')
    expect(block).not.toContain('[🔥]')
    expect(block).not.toContain('borderLeftColor')
    expect(block).toContain('platformMarkHtml(')
    expect(block).not.toContain('<a ')
    expect(block).not.toContain('heatsync.org/moment')
    expect(block).not.toContain('¶')
  })

  test('a press on the row still opens that chat', () => {
    expect(block).toContain("div.addEventListener('click'")
    expect(block).toContain("t('mc_main_open_chat'")
  })
})
