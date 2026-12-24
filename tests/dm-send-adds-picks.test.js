/**
 * A heatsync dm / twitch whisper is a send path like chat: the picks in its line join your emotes
 * through the ONE function chat uses (autoAddInputEmotes, input.js) and its gate — not a copy.
 *
 * sendMessage runs autoAddInputEmotes(text) on the whole line BEFORE the slash branch, so a
 * "/dm name line" (and /w, /r) reaches the same add with the same box. whispers.js / dm-refs.js
 * hold no add of their own. Carved out of the non-module bundle like tab-same-name-emote.test.js.
 */

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { putBackPick } from '../src/lib/emote-refs.js'
import { pickRig } from './helpers/pick-rig.js'

const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const INPUT = read('input.js')
const slice = (src, from, to) => {
  const a = src.indexOf(from)
  const b = src.indexOf(to, a)
  if (a === -1 || b === -1) throw new Error(`carve markers not found: ${from} .. ${to}`)
  return src.slice(a, b)
}
const REGISTRY = slice(INPUT, 'const recentRemoteCompletions = new Map()', '// Native twitch chat parity:')
const AUTO_ADD = slice(INPUT, 'function autoAddInputEmotes(text', '// Sticky-focus window after a send')
const PIN_STEP = slice(INPUT, 'function acPinStep(match, box)', '// Insert completion and keep cycling state')

const seven = 'https://cdn.7tv.app/emote/01DMPICK000000000000000000/2x.webp'
const pick = (name = 'DmPick', url = seven, source = '7tv') => ({
  name,
  url,
  source,
  type: 'emote',
  tier: 0,
  priority: 0,
  remote: true,
  variant: true,
})

// the send path's own slash parse, cut down to what this file needs: the command word, whisper read as w
const resolveSlashCmd = (text) => {
  const m = /^\/(\w+)(?:\s+([\s\S]*))?$/.exec(text)
  return m ? { cmd: m[1].toLowerCase() === 'whisper' ? 'w' : m[1].toLowerCase(), rest: m[2] || '' } : null
}
function rig({ blocked = [], addOk = true, global = [], signedOut = false, room = [] } = {}) {
  const calls = { add: [] }
  const roomPool = new Map(room.map((n) => [n, { url: seven, source: '7tv' }]))
  const env = {
    hsAuthToken: signedOut ? false : 'tok',
    resolveSlashCmd,
    activeTabEmotePools: () => [roomPool],
    ...pickRig(),
    putBackPick,
    acState: { active: true, matches: [], index: 0, search: '' },
    inventoryEmotes: new Set(),
    viewerPersonalEmotes: new Map(),
    blockedEmoteNames: new Set(blocked),
    pendingEmoteOps: new Set(),
    emoteCache: new Map(global.map((n) => [n, { url: 'https://x/g', source: 'heatsync', state: 'global' }])),
    addEmoteToInventory: async (...a) => {
      calls.add.push(a)
      if (addOk === 'throw') throw new Error('offline')
      return addOk
    },
    swapEmoteInInventory: async () => false,
    _hsEmoteAssetId: () => null,
    zeroWidthForSameAsset: () => false,
    lookupEmoteRenderOrder: () => null,
    senderEmoteSets: new Map(),
    hsModClassify: () => ({ kind: 'word' }),
    showCycleTooltip: () => {},
  }
  const names = Object.keys(env)
  const api = new Function(
    ...names,
    `${PIN_STEP}
     function insertCompletionKeepOpen(m) { acPinStep(m, lawBox()); trackCompletionForAutoAdd(m) }
     ${REGISTRY}
     ${AUTO_ADD}
     return { recentRemoteCompletions, insertCompletionKeepOpen, autoAddInputEmotes }`,
  )(...names.map((k) => env[k]))
  return { ...api, calls, env }
}

describe("a dm line adds its picks through chat's own function and gate", () => {
  for (const line of ['/dm bob DmPick hi', '/w bob DmPick hi', '/r DmPick hi', 'DmPick hi']) {
    test(`${line.split(' ')[0].startsWith('/') ? line.split(' ')[0] : 'chat'}: the held pick is added once`, () => {
      const r = rig()
      r.insertCompletionKeepOpen(pick())
      const added = r.autoAddInputEmotes(line)
      expect(r.calls.add.map((a) => [a[0], a[1], a[2]])).toEqual([['DmPick', seven, '7tv']])
      return added.then((names) => expect(names).toEqual(['DmPick']))
    })
  }

  test('a name typed by hand (no pick held) adds nothing on a dm line', () => {
    const r = rig()
    r.recentRemoteCompletions.set('DmPick', { url: seven, source: '7tv', variant: true })
    expect(r.autoAddInputEmotes('/dm bob DmPick hi')).toBeNull()
    expect(r.calls.add).toEqual([])
  })

  test('a blocked name is never added', () => {
    const r = rig({ blocked: ['DmPick'] })
    r.insertCompletionKeepOpen(pick())
    expect(r.autoAddInputEmotes('/dm bob DmPick')).toBeNull()
    expect(r.calls.add).toEqual([])
  })

  test('a heatsync global name is never added (the server refuses a second one)', () => {
    const r = rig({ global: ['DmPick'] })
    r.insertCompletionKeepOpen(pick())
    expect(r.autoAddInputEmotes('/dm bob DmPick')).toBeNull()
    expect(r.calls.add).toEqual([])
  })

  test('a failed or throwing add never throws into the send: the name just is not added', async () => {
    for (const addOk of [false, 'throw']) {
      const r = rig({ addOk })
      r.insertCompletionKeepOpen(pick())
      expect(await r.autoAddInputEmotes('/dm bob DmPick')).toEqual([])
      expect(r.env.viewerPersonalEmotes.has('DmPick')).toBe(false)
    }
  })
})

describe("signed out, a whisper's pick of the room's own emote is saved: the whisper has no room", () => {
  // the room's DmPick, picked with tab in a channel's box (the room already draws it there)
  for (const line of ['/w bob DmPick hi', '/whisper bob DmPick', '/dm bob DmPick', '/r DmPick hi']) {
    test(`${line.split(' ')[0]}: added to this device's emotes, so the sent row draws it`, async () => {
      const r = rig({ signedOut: true, room: ['DmPick'] })
      r.insertCompletionKeepOpen(pick('DmPick', seven, '7tv'))
      expect(await r.autoAddInputEmotes(line)).toEqual(['DmPick'])
      expect(r.env.viewerPersonalEmotes.get('DmPick')?.url).toBe(seven)
    })
  }
  test('the same pick sent into the room is not saved: the room gives it already', () => {
    const r = rig({ signedOut: true, room: ['DmPick'] })
    r.insertCompletionKeepOpen(pick('DmPick', seven, '7tv'))
    expect(r.autoAddInputEmotes('DmPick hi')).toBeNull()
    expect(r.calls.add).toEqual([])
  })
  test('"//w" is a line sent into the room, not a whisper', () => {
    const r = rig({ signedOut: true, room: ['DmPick'] })
    r.insertCompletionKeepOpen(pick('DmPick', seven, '7tv'))
    expect(r.autoAddInputEmotes('//w bob DmPick')).toBeNull()
  })
  test('a word typed by hand in a whisper is still never saved', () => {
    const r = rig({ signedOut: true, room: ['hey'] })
    r.recentRemoteCompletions.set('hey', { url: seven, source: '7tv' })
    expect(r.autoAddInputEmotes('/w bob hey')).toBeNull()
    expect(r.calls.add).toEqual([])
  })
})

describe('one function, not a copy', () => {
  test("sendMessage adds the line's picks before it branches on a slash command", () => {
    const from = INPUT.indexOf('async function sendMessage(retry)')
    expect(from).toBeGreaterThan(-1)
    const add = INPUT.indexOf('autoAddInputEmotes(text)', from)
    const slash = INPUT.indexOf("text.startsWith('/')", from)
    expect(add).toBeGreaterThan(from)
    expect(add).toBeLessThan(slash)
  })

  test('/dm /w /r only go out through sendWhisperMessage with the composer box, and the whisper files add nothing of their own', () => {
    expect(INPUT).toContain("sendSlashWhisper('heatsync', match[1], match[2], input)")
    expect(INPUT).toContain("sendSlashWhisper('twitch', match[1], match[2], input)")
    expect(INPUT).toContain('sendWhisperMessage(target, rest.trim(), { box: input })')
    for (const f of ['whispers.js', 'dm-refs.js']) {
      const src = read(f)
      expect(src).not.toMatch(/addEmoteToInventory|swapEmoteInInventory|autoAddInputEmotes/)
    }
  })
})
