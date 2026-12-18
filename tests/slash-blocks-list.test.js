import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SLASH_REGISTRY, SLASH_SECTIONS } from '../src/multichat/slash-registry.js'

// /blocks: the list of who you blocked, with unblock, where the mutes list is (settings, system). There was no
// list of blocks anywhere in the extension, only the toggle.
const read = (...p) => readFileSync(join(import.meta.dir, '..', ...p), 'utf8')
const INPUT = read('src', 'multichat', 'input.js')
const UI = read('src', 'multichat', 'settings-ui.js')
const CARD = read('src', 'multichat', 'profile-card.js')

test('the command is in the registry, in the "this window" section, and opens settings › system', () => {
  const row = SLASH_REGISTRY.find((c) => c.cmd === 'blocks')
  expect(row).toMatchObject({ on: 'ext', needs: 'none', does: 'local', args: '' })
  expect(SLASH_SECTIONS.find((s) => s.key === 'local').cmds).toContain('blocks')
  expect(INPUT).toContain("if (cmd === 'blocks') {\n    switchTab('settings', 'system')")
  expect(INPUT).toContain("blocks: 'none'")
})

test('the system pane lists blocks right after mutes, one unblock per row', () => {
  expect(UI).toContain('_renderMutedGroup() +\n      _renderBlockedGroup() +\n      _renderPingIgnoreGroup() +')
  const fn = UI.slice(UI.indexOf('function _renderBlockedGroup'), UI.indexOf('// no pings:'))
  expect(fn).toContain('Array.from(blockedUsers)')
  expect(fn).toContain('hs-mc-unblock-btn')
  expect(fn).toContain("t('mc_settings_no_blocked')")
  expect(UI).toContain("e.target.closest('.hs-mc-unblock-btn[data-key]')")
  expect(UI).toContain('unblockListed(unblockBtn.dataset.key).then(renderSettingsTab)')
})

test('unblock goes through the account when the name is a heatsync profile, and always leaves the list', () => {
  const fn = CARD.slice(CARD.indexOf('async function unblockListed'), CARD.indexOf('async function pcToggleBlock'))
  expect(fn).toContain('await pcToggleBlock(id, name, true, platform)')
  expect(fn).toContain('blockedUsers.delete(key)')
  expect(fn).toContain("safeSendMessage({ type: 'unblock_user', username: key })")
})

test('every language has the heading, the empty line and the command help', () => {
  const dir = join(import.meta.dir, '..', 'src', '_locales')
  for (const code of readdirSync(dir)) {
    const m = JSON.parse(read('src', '_locales', code, 'messages.json'))
    for (const k of ['mc_settings_blocked_users', 'mc_settings_no_blocked', 'slash_desc_blocks', 'mc_input_unblock'])
      expect(m[k]?.message?.length, `${code} ${k}`).toBeGreaterThan(0)
  }
})
