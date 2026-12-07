/**
 * Saving a tab's edit panel (12-07): "channel already added" fired on the tab being
 * edited. The panel holds the tab's object; a config sync from another tab or device
 * (or the heal pass) swaps config.channels for fresh objects, so the duplicate check —
 * which skipped "self" by reference — found the tab itself. The check goes by tab id
 * now, and a sync keeps the objects the panel holds.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const read = (f) => readFileSync(new URL(`../src/multichat/${f}`, import.meta.url), 'utf8')
const mgmt = read('channel-mgmt.js')
const storage = read('main-storage.js')
const piece = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)))
const code = [
  piece(mgmt, 'function channelAddError(', '\n/**\n * Add many'),
  piece(mgmt, 'function parseTwitchLoginValue(', '\n// One "<platform>'),
  `${piece(storage, 'function mcKeepChannelObjects(', '\n}\n')}\n}`,
].join('\n')

function load(channels) {
  const cfg = { channels }
  const api = new Function(
    'config',
    'mcIsReservedTab',
    'normalizeYtUrl',
    `${code}\nreturn { mcChannelInputs, mcKeepChannelObjects }`,
  )(
    cfg,
    (id) => ['live', 'feed', 'settings', 'add'].includes(id),
    (u) => (u.includes('youtube.com') ? u : ''),
  )
  return { ...api, cfg }
}

const merged = () => ({
  id: 'xqc',
  twitch: 'xqc',
  kick: 'xqc',
  youtube: 'https://youtube.com/@xqc',
  sendTargets: { twitch: true },
})
const single = () => ({ id: 'kripp', twitch: 'nl_kripp', kick: '', youtube: '' })

test('save unchanged: a merged tab and a single-leg tab are not duplicates of themselves', () => {
  const { mcChannelInputs, cfg } = load([merged(), single()])
  const [m, s] = cfg.channels
  expect(mcChannelInputs('xqc', 'xqc', 'https://youtube.com/@xqc', m).err).toBe(null)
  expect(mcChannelInputs('nl_kripp', '', '', s).err).toBe(null)
})

test('the panel holds a stale copy after a sync swapped the objects: still not a duplicate', () => {
  const { mcChannelInputs, cfg } = load([merged(), single()])
  const held = cfg.channels[0] // what the open panel captured
  cfg.channels = cfg.channels.map((c) => ({ ...c })) // a sync from another tab
  expect(mcChannelInputs('xqc', 'xqc', 'https://youtube.com/@xqc', held).err).toBe(null)
  expect(mcChannelInputs('xqc', '', '', held).err).toBe(null) // dropping legs
  expect(mcChannelInputs('xqc', 'newkick', '', held).err).toBe(null) // changing a leg
})

test('edit to another tab’s channels is still refused, held copy or not', () => {
  const { mcChannelInputs, cfg } = load([merged(), single()])
  const held = { ...cfg.channels[0] }
  expect(mcChannelInputs('nl_kripp', '', '', held).err).toBe('mc_twitch_exists')
  expect(mcChannelInputs('', 'kripp', '', held).err).toBe('mc_channel_exists')
  expect(mcChannelInputs('', '', 'https://youtube.com/@xqc', cfg.channels[1]).err).toBe('mc_channel_exists')
})

test('a sync keeps the objects an open panel holds, carrying the new values', () => {
  const { mcKeepChannelObjects } = load([])
  const a = merged()
  const b = single()
  const old = [a, b]
  const next = mcKeepChannelObjects(old, [
    { id: 'xqc', twitch: 'xqc', kick: '', youtube: '' },
    { id: 'new', twitch: 'new', kick: '', youtube: '' },
  ])
  expect(next[0]).toBe(a)
  expect(a).toEqual({ id: 'xqc', twitch: 'xqc', kick: '', youtube: '' }) // sendTargets gone with the sync
  expect(next[1]).toEqual({ id: 'new', twitch: 'new', kick: '', youtube: '' })
  expect(next.length).toBe(2)
})

test('the save re-reads its tab by id, and the sync handler uses the keeper', () => {
  expect(mgmt).toContain('getChannelById(tabId)')
  expect(storage).toContain('config.channels = mcKeepChannelObjects(oldChannels, newChannels)')
})
