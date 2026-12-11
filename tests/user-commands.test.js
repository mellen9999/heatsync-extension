/**
 * Your own slash commands (`/gg` → `good game {1}`), two halves:
 *
 *  - the rule: shared/user-commands.ts, the site's file byte for byte, as the multichat bundle carries it
 *    (`hsUserCmds`). The cases are the site's own (tests/unit/user-commands.test.ts there), so a rule that
 *    drifts here fails before it reaches a send.
 *  - the glue (src/multichat/user-commands.js): the list, which words are built-ins (the real registry), who and
 *    where you are, the refusal a person sees, and the autocomplete rows. Carved out and run against stubbed
 *    bundle globals.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SLASH_REGISTRY } from '../src/multichat/slash-registry.js'

const U = globalThis.hsUserCmds
const { MAX_CMDS, MAX_NAME, MAX_EXP } = U
const ctx = { channel: 'somechan', user: 'me' }
const none = () => false
const builtin = (n) => n === 'me' || n === 'ban'

describe('the shared rule: names', () => {
  test('one regex: a-z 0-9 _ - up to 32, lowercased on the way in', () => {
    expect(U.cmdName('GG')).toBe('gg')
    expect(U.cmdName('/gg')).toBe('gg')
    expect(U.cmdName('a-b_c9')).toBe('a-b_c9')
    expect(U.cmdName('x'.repeat(MAX_NAME))).toBeTruthy()
    for (const bad of ['', 'x'.repeat(MAX_NAME + 1), 'a b', 'a/b', 'é', 'a.b', '__proto__!', '😀']) {
      expect(U.cmdName(bad)).toBeNull()
    }
  })
  test('prefix names are different commands', () => {
    const list = { g: 'one', gg: 'two' }
    expect(U.resolveUserCommand('/g x', list, ctx, none)).toEqual({ text: 'one' })
    expect(U.resolveUserCommand('/gg x', list, ctx, none)).toEqual({ text: 'two' })
    expect(U.resolveUserCommand('/ggg x', list, ctx, none)).toBeNull()
  })
})

describe('the shared rule: saving', () => {
  test('adds, replaces, and keeps a change possible at the cap', () => {
    expect(U.withCommand({}, 'GG', '  good game \u0007 ').list).toEqual({ gg: 'good game' })
    const full = {}
    for (let i = 0; i < MAX_CMDS; i++) full[`c${i}`] = 'x'
    expect(U.withCommand(full, 'extra', 'x')).toEqual({ fail: 'full' })
    expect('list' in U.withCommand(full, 'c1', 'changed')).toBe(true)
  })
  test('refuses a bad name or empty / too long text', () => {
    expect(U.withCommand({}, 'a b', 'x')).toEqual({ fail: 'name' })
    expect(U.withCommand({}, 'ok', '   ')).toEqual({ fail: 'text' })
    expect(U.withCommand({}, 'ok', 'x'.repeat(MAX_EXP + 1))).toEqual({ fail: 'text' })
    expect('list' in U.withCommand({}, 'ok', 'x'.repeat(MAX_EXP))).toBe(true)
  })
  test('removes one without touching the rest or the input', () => {
    const list = { a: '1', b: '2' }
    expect(U.withoutCommand(list, 'a')).toEqual({ b: '2' })
    expect(list).toEqual({ a: '1', b: '2' })
    expect(U.withoutCommand(list, 'zz')).toBe(list)
  })
  test('the stored list is a whole valid one or nothing', () => {
    expect(U.validCommands({})).toBe(true)
    expect(U.validCommands({ gg: 'good game' })).toBe(true)
    for (const bad of [
      null,
      [],
      'x',
      3,
      { 'a b': 'x' },
      { gg: '' },
      { gg: 5 },
      { gg: 'x'.repeat(MAX_EXP + 1) },
      { GG: 'x' },
    ]) {
      expect(U.validCommands(bad)).toBe(false)
    }
    const big = {}
    for (let i = 0; i <= MAX_CMDS; i++) big[`c${i}`] = 'x'
    expect(U.validCommands(big)).toBe(false)
    delete big.c0
    expect(U.validCommands(big)).toBe(true)
  })
})

describe('the shared rule: expansion', () => {
  test('fills words, the rest, the line, the channel and the user', () => {
    expect(U.expandTemplate('{1}-{2}', 'a b c', ctx)).toEqual({ text: 'a-b' })
    expect(U.expandTemplate('{2+}!', 'a b  c d', ctx)).toEqual({ text: 'b  c d!' })
    expect(U.expandTemplate('hi {input}', 'x y', ctx)).toEqual({ text: 'hi x y' })
    expect(U.expandTemplate('{user} @ {channel}', '', ctx)).toEqual({ text: 'me @ somechan' })
  })
  test('refuses a missing word instead of sending a hole', () => {
    expect(U.expandTemplate('{2}', 'a', ctx)).toEqual({ fail: 'missing' })
    expect(U.expandTemplate('{input}', '', ctx)).toEqual({ fail: 'missing' })
    expect(U.expandTemplate('{channel}', '', { channel: '', user: null })).toEqual({ fail: 'missing' })
    expect(U.expandTemplate('{user}', '', { channel: 'c', user: null })).toEqual({ fail: 'missing' })
  })
  test('unknown braces stay as typed; characters, not bytes', () => {
    expect(U.expandTemplate('{nope} {', '', ctx)).toEqual({ text: '{nope} {' })
    expect(U.expandTemplate('日本語 {1}', '😀', ctx)).toEqual({ text: '日本語 😀' })
    expect(U.expandTemplate('{{1}}', 'a', ctx)).toEqual({ text: '{{1}}' })
  })
  test('the expanded line is what is limited, not the template', () => {
    expect(U.expandTemplate('{input}', 'y'.repeat(MAX_EXP + 1), ctx)).toEqual({ fail: 'result' })
    expect(U.expandTemplate('{input}', 'y'.repeat(MAX_EXP), ctx)).toEqual({ text: 'y'.repeat(MAX_EXP) })
  })
  test('a built-in name always wins; an expansion that is another of yours is a loop', () => {
    expect(U.resolveUserCommand('/me hi', { me: 'mine' }, ctx, builtin)).toBeNull()
    expect(U.resolveUserCommand('/ME hi', { me: 'mine' }, ctx, none)).toEqual({ text: 'mine' })
    const list = { a: '/b now', b: '/a now', c: '/me waves', d: 'hello /a' }
    expect(U.resolveUserCommand('/a', list, ctx, builtin)).toEqual({ fail: 'loop', name: 'a' })
    expect(U.resolveUserCommand('/c', list, ctx, builtin)).toEqual({ text: '/me waves' })
    expect(U.resolveUserCommand('/d', list, ctx, builtin)).toEqual({ text: 'hello /a' })
    expect(U.resolveUserCommand('/constructor', {}, ctx, none)).toBeNull()
    expect(U.resolveUserCommand('/__proto__', {}, ctx, none)).toBeNull()
  })
})

// ── the glue ─────────────────────────────────────────────────────────────────

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'user-commands.js'), 'utf8')

function rig({ list = {}, tab = 'chan1', channels, live = '', self = {}, account = '' } = {}) {
  const store = { hs_user_commands: list }
  const seen = { receipts: [], toasts: [], flashes: 0, sets: [] }
  const scope = {
    SLASH_REGISTRY,
    hsUserCmds: U,
    hsTabLegs: { ytLegKey: (v) => `yt:${v}` },
    getSetting: (k) => store[k],
    setSetting: (k, v) => {
      seen.sets.push([k, v])
      store[k] = v
      return true
    },
    currentTab: tab,
    config: { channels: channels ?? [{ id: 'chan1', twitch: 'chan1', kick: 'chan1k' }] },
    getLiveChannel: () => live,
    selfNamesFor: (p) => (self[p] ? [self[p]] : []),
    selfHsAccount: account,
    t: (k) => k,
    beginCmdReceipt: (text) => ({ text }),
    settleCmdReceipt: (r, ok, reason) => seen.receipts.push([r.text, ok, reason]),
    showToast: (m, kind) => seen.toasts.push([m, kind]),
    flashInputError: () => {
      seen.flashes++
    },
    convertEmojiShortcodes: (s) => s.replace(':smile:', '🙂'),
  }
  const api = new Function(
    'scope',
    `with (scope) { ${SRC}\nreturn { hsUserCmdList, hsUserCmdIsBuiltin, hsUserCmdChannel, hsUserCmdUser, hsUserCmdLine, hsUserCmdSend, hsUserCmdSuggest, hsUserCmdSave, hsUserCmdRemove, SLASH_WORD_RE } }`,
  )(scope)
  return { ...api, store, seen, scope }
}

describe('the list', () => {
  test('a damaged stored list expands nothing', () => {
    const r = rig({ list: { 'bad name': 'x', gg: 'good game' } })
    expect(r.hsUserCmdList()).toEqual({})
    expect(r.hsUserCmdLine('/gg')).toBeNull()
  })
  test('built-ins are every command and alias of the registry, and an object own word', () => {
    const r = rig()
    for (const n of ['follow', 'ban', 'me', 'shrug', 'to', 'hl', 'vote', 'testnotices', 'constructor', '__proto__']) {
      expect(r.hsUserCmdIsBuiltin(n), n).toBe(true)
    }
    expect(r.hsUserCmdIsBuiltin('gg')).toBe(false)
  })
})

describe('what a typed line becomes', () => {
  test('/gg hello expands; a name with a dash works; a built-in keeps its name', () => {
    const r = rig({ list: { gg: 'good game {1}', 'ty-all': 'thanks everyone', shrug: 'mine' } })
    expect(r.hsUserCmdLine('/gg hello')).toEqual({ text: 'good game hello' })
    expect(r.hsUserCmdLine('/ty-all')).toEqual({ text: 'thanks everyone' })
    expect(r.hsUserCmdLine('/shrug hi')).toBeNull()
    expect(r.hsUserCmdLine('/nothing here')).toBeNull()
    expect(r.hsUserCmdLine('plain text')).toBeNull()
  })
  test("{channel} is the tab the box is in, {user} is you on that room's platform", () => {
    const r = rig({
      list: { here: '{user} in {channel}' },
      channels: [{ id: 'chan1', kick: 'chan1k' }],
      self: { twitch: 'tw', kick: 'kk' },
    })
    expect(r.hsUserCmdLine('/here')).toEqual({ text: 'kk in chan1k' })
    const both = rig({ list: { here: '{user} in {channel}' }, self: { twitch: 'tw', kick: 'kk' } })
    expect(both.hsUserCmdLine('/here')).toEqual({ text: 'tw in chan1' })
  })
  test('the live tab names its own channel; a youtube-only tab its handle; you with no name are refused', () => {
    const live = rig({ list: { c: '{channel}' }, tab: 'live', live: 'streamer' })
    expect(live.hsUserCmdLine('/c')).toEqual({ text: 'streamer' })
    const yt = rig({ list: { c: '{channel}' }, channels: [{ id: 'chan1', youtube: '@someone' }] })
    expect(yt.hsUserCmdLine('/c')).toEqual({ text: 'yt:@someone' })
    const noName = rig({ list: { me2: '{user}' } })
    expect(noName.hsUserCmdLine('/me2')).toEqual({ fail: 'missing', name: 'me2' })
    expect(rig({ list: { me2: '{user}' }, account: 'heatname' }).hsUserCmdLine('/me2')).toEqual({ text: 'heatname' })
  })
})

describe('the send', () => {
  test('an expansion comes back as the text to send, emoji shortcodes made', () => {
    const r = rig({ list: { gg: 'good game {1} :smile:' } })
    expect(r.hsUserCmdSend('/gg hello', {})).toBe('good game hello 🙂')
    expect(r.hsUserCmdSend('/follow x', {})).toBeNull() // not yours: the router has it
  })
  test('an expansion that starts a built-in word comes back as text: the send refuses it like typed text', () => {
    const r = rig({ list: { ban2: '/ban someone', wave: '/me waves' } })
    expect(r.hsUserCmdSend('/ban2', {})).toBe('/ban someone')
    expect(r.hsUserCmdSend('/wave', {})).toBe('/me waves')
  })
  test('a refusal leaves a ✗ row, a toast and a flash, and says so with false', () => {
    const r = rig({ list: { gg: 'good game {1}', x: '/y now', y: 'ok' } })
    expect(r.hsUserCmdSend('/gg', {})).toBe(false)
    expect(r.hsUserCmdSend('/x', {})).toBe(false)
    expect(r.seen.receipts).toEqual([
      ['/gg', false, 'mc_usercmd_missing'],
      ['/x', false, 'mc_usercmd_bad_result'],
    ])
    expect(r.seen.toasts.map((x) => x[1])).toEqual(['error', 'error'])
    expect(r.seen.flashes).toBe(2)
  })
})

describe('autocomplete', () => {
  test('your commands whose name starts with what is typed, after the built-ins; digits, _ and - are typed', () => {
    const r = rig({ list: { gg: 'good game', 'ty-all': 'thanks', g2: 'x' } })
    expect(r.hsUserCmdSuggest('g').map((c) => c.cmd)).toEqual(['gg', 'g2'])
    expect(r.hsUserCmdSuggest('ty-')).toEqual([{ cmd: 'ty-all', desc: 'thanks', args: '', user: true }])
    expect(r.hsUserCmdSuggest('zz')).toEqual([])
    expect(r.SLASH_WORD_RE.test('/ty-al')).toBe(true)
    expect(r.SLASH_WORD_RE.test('/g2')).toBe(true)
    expect(r.SLASH_WORD_RE.test('/gg hello')).toBe(false)
  })
  test('a long text is cut for the row; a name that is a built-in now is not offered', () => {
    const r = rig({ list: { long: 'y'.repeat(100), ban: 'old' } })
    expect([...r.hsUserCmdSuggest('long')[0].desc].length).toBe(48)
    expect(r.hsUserCmdSuggest('ba')).toEqual([])
  })
})

describe('the form', () => {
  test.each(['follow', 'ban', 'me', 'shrug', '/Ban', 'constructor', '__proto__', 'to'])(
    'refuses %s: already a command, nothing saved',
    (name) => {
      const r = rig()
      expect(r.hsUserCmdSave(name, 'x')).toEqual({ fail: 'taken' })
      expect(r.seen.sets).toEqual([])
    },
  )
  test('a free name saves; a bad name or text says which', () => {
    const r = rig()
    expect(r.hsUserCmdSave('GG', ' good game ')).toEqual({ ok: true })
    expect(r.store.hs_user_commands).toEqual({ gg: 'good game' })
    expect(r.hsUserCmdSave('a b', 'x')).toEqual({ fail: 'name' })
    expect(r.hsUserCmdSave('ok', '   ')).toEqual({ fail: 'text' })
  })
  test('a save and a remove start from the list as it is now', () => {
    const r = rig({ list: { aa: 'one' } })
    r.hsUserCmdSave('bb', 'two')
    r.store.hs_user_commands = { ...r.store.hs_user_commands, cc: 'from another tab' }
    r.hsUserCmdSave('dd', 'four')
    expect(r.store.hs_user_commands).toEqual({ aa: 'one', bb: 'two', cc: 'from another tab', dd: 'four' })
    r.hsUserCmdRemove('bb')
    expect(Object.keys(r.store.hs_user_commands)).toEqual(['aa', 'cc', 'dd'])
  })
})
