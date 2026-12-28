/**
 * The empty box places its own line: align-content centres nothing in a box with no line, so the caret stood at the
 * top until the first character. scripts/render/box-caret.ts reads the real caret in three engines.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles', '11-input-composer.css'), 'utf8')

test('the empty box starts its line where a centred 20px line starts', () => {
  const rule = css.match(/#hs-mc-input\[contenteditable\]:empty \{([^}]*)\}/)
  expect(rule).not.toBeNull()
  expect(rule[1]).toContain('padding-top: calc((var(--hs-box-row) - 20px) / 2)')
  expect(rule[1]).toContain('align-content: normal')
})
