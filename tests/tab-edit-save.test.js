/**
 * Saving a tab's edit panel: "channel already added" fired on the tab being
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
  id: 'zq7',
  twitch: 'zq7',
  kick: 'zq7',
  youtube: 'https://youtube.com/@zq7',
  sendTargets: { twitch: true },
})
const single = () => ({ id: 'vorbo', twitch: 'nl_vorbo', kick: '', youtube: '' })

test('save unchanged: a merged tab and a single-leg tab are not duplicates of themselves', () => {
  const { mcChannelInputs, cfg } = load([merged(), single()])
  const [m, s] = cfg.channels
  expect(mcChannelInputs('zq7', 'zq7', 'https://youtube.com/@zq7', m).err).toBe(null)
  expect(mcChannelInputs('nl_vorbo', '', '', s).err).toBe(null)
})

test('the panel holds a stale copy after a sync swapped the objects: still not a duplicate', () => {
  const { mcChannelInputs, cfg } = load([merged(), single()])
  const held = cfg.channels[0] // what the open panel captured
  cfg.channels = cfg.channels.map((c) => ({ ...c })) // a sync from another tab
  expect(mcChannelInputs('zq7', 'zq7', 'https://youtube.com/@zq7', held).err).toBe(null)
  expect(mcChannelInputs('zq7', '', '', held).err).toBe(null) // dropping legs
  expect(mcChannelInputs('zq7', 'newkick', '', held).err).toBe(null) // changing a leg
})

test('edit to another tab’s channels is still refused, held copy or not', () => {
  const { mcChannelInputs, cfg } = load([merged(), single()])
  const held = { ...cfg.channels[0] }
  expect(mcChannelInputs('nl_vorbo', '', '', held).err).toBe('mc_twitch_exists')
  expect(mcChannelInputs('', 'vorbo', '', held).err).toBe('mc_channel_exists')
  expect(mcChannelInputs('', '', 'https://youtube.com/@zq7', cfg.channels[1]).err).toBe('mc_channel_exists')
})

test('a sync keeps the objects an open panel holds, carrying the new values', () => {
  const { mcKeepChannelObjects } = load([])
  const a = merged()
  const b = single()
  const old = [a, b]
  const next = mcKeepChannelObjects(old, [
    { id: 'zq7', twitch: 'zq7', kick: '', youtube: '' },
    { id: 'new', twitch: 'new', kick: '', youtube: '' },
  ])
  expect(next[0]).toBe(a)
  expect(a).toEqual({ id: 'zq7', twitch: 'zq7', kick: '', youtube: '' }) // sendTargets gone with the sync
  expect(next[1]).toEqual({ id: 'new', twitch: 'new', kick: '', youtube: '' })
  expect(next.length).toBe(2)
})

test('the save re-reads its tab by id, and the sync handler uses the keeper', () => {
  expect(mgmt).toContain('getChannelById(tabId)')
  expect(storage).toContain('config.channels = mcKeepChannelObjects(oldChannels, newChannels)')
})
