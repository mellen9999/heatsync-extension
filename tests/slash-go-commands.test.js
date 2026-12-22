import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SLASH_REGISTRY, SLASH_SECTIONS } from '../src/multichat/slash-registry.js'
import { t } from './en-t.js'

/**
 * /join /part /feed /whispers /mentions /saved /trending: the terminal and the desktop app have them, so the
 * extension's composer does too. Each one only opens a screen the extension already has (a tab, the saved list,
 * the add form) or adds / closes a channel tab through the same functions the add form and a tab's remove use.
 * Real handleSlashCommand, slash-go and channel-mgmt functions, sliced out of the source and run against a stub page.
 */
const SRC = join(import.meta.dir, '..', 'src', 'multichat')
const IN = readFileSync(join(SRC, 'input.js'), 'utf8')
const CM = readFileSync(join(SRC, 'channel-mgmt.js'), 'utf8')
const SG = readFileSync(join(SRC, 'slash-go.js'), 'utf8')
const cut = (src, name) => {
  const at = src.search(new RegExp(`(?:async )?function ${name}\\(`))
  if (at < 0) throw new Error(`no ${name}`)
  return src.slice(at, src.indexOf('\n}\n', at) + 3)
}
const load = (parts, scope) =>
  new Function(
    'scope',
    `with (scope) { ${parts.map(([s, n]) => cut(s, n)).join('\n')}\n return { ${parts.map(([, n]) => n).join(', ')} } }`,
  )(
    new Proxy(scope, {
      has: (o, k) => k in o || (typeof k === 'string' && !(k in globalThis)),
      get: (o, k) => (k in o ? o[k] : () => {}),
    }),
  )

const GO = ['join', 'part', 'feed', 'whispers', 'mentions', 'saved', 'trending']
const row = (cmd) => SLASH_REGISTRY.find((c) => c.cmd === cmd)

describe('the registry lists the navigation commands', () => {
  test('each is an extension row that needs nothing and stays on this device', () => {
    for (const cmd of GO) expect(row(cmd), cmd).toMatchObject({ on: 'ext', needs: 'none', does: 'local' })
  })
  test('each sits in a help section, and the words match the terminal where the screen is the same', () => {
    const listed = SLASH_SECTIONS.flatMap((s) => s.cmds)
    for (const cmd of GO)
      expect(
        listed.filter((c) => c === cmd),
        cmd,
      ).toHaveLength(1)
    expect(row('join')).toMatchObject({ args: '<channel>', alias: ['j'] })
    expect(row('part')).toMatchObject({ args: '[channel]', alias: ['leave', 'close'] })
    expect(row('feed').desc).toBe('open the feed tab')
    expect(row('whispers').desc).toBe('open the whispers tab')
    expect(row('mentions').desc).toBe('open the mentions tab')
  })
})

function rig({ channels = [], current = 'live' } = {}) {
  const log = []
  const config = { channels: channels.map((c) => ({ ...c })) }
  const scope = {
    config,
    currentTab: current,
    SLASH_GO_TABS: { feed: 'feed', whispers: 'whispers', mentions: 'mentions', trending: 'discover' },
    resolveSlashCmd: (text) => {
      const m = text.match(/^\/(\w+)\s*(.*)$/)
      const alias = { j: 'join', leave: 'part', close: 'part' }
      return { cmd: alias[m[1]] || m[1], rest: m[2] }
    },
    clearInput: () => log.push(['clear']),
    switchTab: (...a) => log.push(['tab', ...a]),
    openSavedView: () => log.push(['saved']),
    showToast: (m, kind) => log.push(['toast', m, kind]),
    addChannelsBulk: (entries) => {
      log.push(['add', entries])
      for (const e of entries)
        config.channels.push({ id: e.twitch || e.kick, twitch: e.twitch || '', kick: e.kick || '', youtube: '' })
      return entries.length
    },
    removeChannel: (id) => log.push(['remove', id]),
    getChannelById: (id) => config.channels.find((c) => c.id === id),
    mcIsReservedTab: (id) => ['live', 'feed', 'whispers', 'mentions', 'discover', 'add', 'settings'].includes(id),
    mcTwitchNameOk: (v) => /^[a-z0-9_]{1,25}$/.test(v),
    mcKickNameOk: (v) => /^[a-z0-9_-]{1,25}$/.test(v),
    normalizeYtUrl: (v) => v,
    MC_TABS: [],
    DEAD_TWITCH_CHAT_COMMANDS: new Set(),
    tabSlashLeg: () => ({ channel: '' }),
    t,
  }
  const fns = load(
    [
      [SG, 'slashChannelTab'],
      [SG, 'slashGo'],
      [IN, 'handleSlashCommand'],
      [CM, 'mcChannelInputs'],
      [CM, 'channelAddError'],
      [CM, 'parseTwitchLoginValue'],
      [CM, 'parseKickSlugValue'],
    ],
    scope,
  )
  return { log, config, run: (text) => fns.handleSlashCommand(text, {}) }
}

describe('the screens open where the tab bar opens them', () => {
  for (const [text, tab] of [
    ['/feed', 'feed'],
    ['/whispers', 'whispers'],
    ['/mentions', 'mentions'],
    ['/trending', 'discover'],
  ]) {
    test(text, async () => {
      const r = rig({ current: 'x' })
      expect(await r.run(text)).toBe(true)
      expect(r.log).toContainEqual(['tab', tab])
    })
  }
  test('/saved opens the saved list', async () => {
    const r = rig()
    expect(await r.run('/saved')).toBe(true)
    expect(r.log).toContainEqual(['saved'])
  })
})

describe('/join', () => {
  test('a name adds a twitch tab and lands on it', async () => {
    const r = rig()
    await r.run('/join Alpha')
    expect(r.log).toContainEqual(['add', [{ twitch: 'alpha', kick: '' }]])
    expect(r.log).toContainEqual(['tab', 'alpha'])
  })
  test('kick:name adds a kick tab, and the short name works', async () => {
    const r = rig()
    await r.run('/j kick:evroom')
    expect(r.log).toContainEqual(['add', [{ twitch: '', kick: 'evroom' }]])
    expect(r.log).toContainEqual(['tab', 'evroom'])
  })
  test('a channel already here is opened, not added twice', async () => {
    const r = rig({ channels: [{ id: 'alpha', twitch: 'alpha', kick: '' }] })
    await r.run('/join alpha')
    expect(r.log.some((l) => l[0] === 'add')).toBe(false)
    expect(r.log).toContainEqual(['tab', 'alpha'])
  })
  test('nothing typed opens the add form', async () => {
    const r = rig()
    await r.run('/join')
    expect(r.log).toContainEqual(['tab', 'add'])
  })
  test('a bad name is said, nothing is added', async () => {
    const r = rig()
    await r.run('/join not a name!')
    expect(r.log.some((l) => l[0] === 'add')).toBe(false)
    expect(r.log.find((l) => l[0] === 'toast')[2]).toBe('error')
  })
})

describe('/part', () => {
  const chans = [
    { id: 'alpha', twitch: 'alpha', kick: '' },
    { id: 'evroom', twitch: '', kick: 'evroom' },
  ]
  test('no name closes the channel tab you are on', async () => {
    const r = rig({ channels: chans, current: 'alpha' })
    await r.run('/part')
    expect(r.log).toContainEqual(['remove', 'alpha'])
  })
  test('a name closes that tab, kick: or not', async () => {
    const r = rig({ channels: chans, current: 'alpha' })
    await r.run('/leave kick:evroom')
    expect(r.log).toContainEqual(['remove', 'evroom'])
  })
  test('on a page tab with no name, nothing closes and it says why', async () => {
    const r = rig({ channels: chans, current: 'feed' })
    await r.run('/close')
    expect(r.log.some((l) => l[0] === 'remove')).toBe(false)
    expect(r.log).toContainEqual(['toast', t('mc_input_no_channel'), 'error'])
  })
  test('a name that is no tab closes nothing', async () => {
    const r = rig({ channels: chans })
    await r.run('/part nobody')
    expect(r.log.some((l) => l[0] === 'remove')).toBe(false)
    expect(r.log.find((l) => l[0] === 'toast')[2]).toBe('error')
  })
})
