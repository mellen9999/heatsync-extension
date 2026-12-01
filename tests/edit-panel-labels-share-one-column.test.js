// The edit panel's rows put their control after the label: with `min-width: 56px` a long label ("go-live toast",
// "mute sound and alerts here") pushed its button right of where the twitch / kick / youtube inputs start. Every
// label is one fixed column now, so a long one wraps inside it and all the controls start at the same x.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'channel-mgmt.js'), 'utf8')

describe('edit panel rows', () => {
  test('no label is a minimum width that a long word can grow', () => {
    expect(src).not.toContain('min-width:56px')
  })
  test('the six labelled rows share the fixed column', () => {
    expect(src.match(/font-weight:700;flex:0 0 84px;/g)?.length).toBe(6)
  })
})
