// The house floor is 13px for text. The notification layer (every toast, the row/tab mode line, banners) was
// 12px, its action buttons 11px, and three inline strips 11-12px, so a toast read smaller than the chat beside it.
import { describe, expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const files = [
  ...readdirSync(join(root, 'src', 'multichat', 'styles')).map((f) => join('src', 'multichat', 'styles', f)),
  'src/content/youtube-content.js',
  'src/multichat/main.js',
  'src/multichat/panel-actions.js',
]

describe('font sizes', () => {
  test('no text is set under 13px', () => {
    const bad = []
    for (const f of files) {
      const src = readFileSync(join(root, f), 'utf8')
      for (const m of src.matchAll(/font(?:-size)?:\s*(?:[0-9]{3} |bold |italic )?([0-9]+(?:\.[0-9]+)?)px/g)) {
        if (Number(m[1]) < 13) bad.push(`${f}: ${m[0]}`)
      }
    }
    expect(bad).toEqual([])
  })
})
