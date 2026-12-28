/**
 * "reset to defaults" sits at the top of settings: the first thing on the system page, above its first section.
 * moving it changes nothing else: one button, no confirm step, the same reset of everything.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'settings-ui.js'), 'utf8')
const fn = (name) => {
  const m = src.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}$`, 'm'))
  expect(m).not.toBeNull()
  return m[0]
}

test('the system page starts with the reset-all button, and it is drawn once', () => {
  const pane = new Function(
    `const _SET_ACTION_ROWS = [{ html: 'EXPORT' }, { html: 'IMPORT' }, { html: 'RESETALL' }]
const t = (k) => k
const _regSections = () => 'SECTIONS'
const _renderMutedGroup = () => 'MUTED'
const _renderBlockedGroup = () => 'BLOCKED'
const _renderPingIgnoreGroup = () => 'PINGS'
${fn('_renderResetAllGroup')}
${fn('_renderBackupGroup')}
${fn('_renderCategoryPaneInner')}
return _renderCategoryPaneInner('system')`,
  )()
  expect(pane.indexOf('RESETALL')).toBeGreaterThan(-1)
  expect(pane.indexOf('RESETALL')).toBeLessThan(pane.indexOf('SECTIONS'))
  expect(pane.match(/RESETALL/g)).toHaveLength(1)
})

test('the click still resets everything at once, with no confirm step', () => {
  const click = src.match(/if \(defaultsBtn\) \{[\s\S]*?\n {4}\}/)[0]
  expect(click).toContain('resetSettingsToDefaults()')
  expect(click).not.toContain('confirm')
})
