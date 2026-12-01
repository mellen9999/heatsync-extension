// The site underlines a link in a chat row at rest (.chat-link: blue, underline); the extension drew it blue with no
// underline until hovered, so a link read as a coloured word. The row's link is underlined at rest here too.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = readFileSync(
  join(import.meta.dir, '..', 'src', 'multichat', 'styles', '08-message-rows.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '')

describe('a link in a chat row', () => {
  test('is underlined at rest', () => {
    const i = css.indexOf('.hs-mc-msg .hs-mc-link {')
    expect(i).toBeGreaterThan(-1)
    expect(css.slice(i, css.indexOf('}', i))).toMatch(/text-decoration:\s*underline/)
  })
})
