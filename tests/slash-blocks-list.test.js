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
  expect(INPUT).toContain("if (cmd === 'blocks') {\n    openBlockedList()")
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

// the command lands ON the list: the pane opens, the list is scrolled into view, the keyboard is on its first row
const carve = (name) => {
  const a = UI.indexOf(`function ${name}(`)
  return UI.slice(a, UI.indexOf('\n}\n', a) + 3)
}
const fakeGroup = ({ buttons }) => {
  const calls = []
  const btn = { focus: (o) => calls.push(['focus', 'button', o]) }
  const heading = { focus: (o) => calls.push(['focus', 'heading', o]) }
  return {
    calls,
    group: {
      scrollIntoView: (o) => calls.push(['scroll', o]),
      querySelector: (sel) =>
        sel === '.hs-mc-unblock-btn' ? (buttons ? btn : null) : sel === '.hs-mc-settings-group-title' ? heading : null,
    },
  }
}
const land = (group) => {
  const calls = []
  const doc = {
    getElementById: (id) =>
      id === 'hs-mc-messages' ? { querySelector: (s) => (s === '[data-hs-blocked-list]' ? group : null) } : null,
  }
  const frames = []
  const open = new Function(
    'document',
    'switchTab',
    'requestAnimationFrame',
    `${carve('focusBlockedList')}\n${carve('openBlockedList')}\nreturn { focusBlockedList, openBlockedList }`,
  )(
    doc,
    (...a) => calls.push(['switchTab', ...a]),
    (f) => frames.push(f),
  )
  return { ...open, calls, frames }
}

test('/blocks opens settings › filters, scrolls the list to the top and focuses its first unblock button', () => {
  const { group, calls: g } = fakeGroup({ buttons: true })
  const r = land(group)
  r.openBlockedList()
  expect(r.calls).toEqual([['switchTab', 'settings', 'filters']])
  expect(g).toEqual([
    ['scroll', { block: 'start' }],
    ['focus', 'button', { preventScroll: true }],
  ])
  expect(r.frames.length).toBe(0)
})

test('an empty list puts the keyboard on its heading', () => {
  const { group, calls: g } = fakeGroup({ buttons: false })
  land(group).focusBlockedList()
  expect(g).toEqual([
    ['scroll', { block: 'start' }],
    ['focus', 'heading', { preventScroll: true }],
  ])
})

test('a pane not drawn yet is asked once more on the next frame', () => {
  const r = land(null)
  r.openBlockedList()
  expect(r.frames).toEqual([r.focusBlockedList])
  expect(r.focusBlockedList()).toBe(false)
})

test('the list heading can take focus', () => {
  expect(UI).toContain(
    '<div class="hs-mc-settings-group-title" tabindex="-1">\' +\n    escapeHtml(t(\'mc_settings_blocked_users\'))',
  )
})
