import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { t } from './en-t.js'

/**
 * Follow state across platforms, real source sliced out of profile-card.js and input.js:
 *  - signed out, a follow also goes to twitch/kick through the browser's own login
 *  - "already followed on twitch" counts as following (label + toggle), so a click never doubles up
 *  - a youtube chatter with no heatsync profile reads their state by id before toggling
 *  - /follow <name> asks about the room's platform, not twitch first
 */
const SRC = join(import.meta.dir, '..', 'src', 'multichat')
const PC = readFileSync(join(SRC, 'profile-card.js'), 'utf8')
const IN = readFileSync(join(SRC, 'input.js'), 'utf8')
const cut = (_src, name) => {
  const src = [PC, IN].find((x) => new RegExp(`function ${name}\\(`).test(x))
  const at = src.search(new RegExp(`(?:async )?function ${name}\\(`))
  if (at < 0) throw new Error(`no ${name}`)
  return src.slice(at, src.indexOf('\n}\n', at) + 3)
}
const load = (src, names, scope) =>
  new Function(
    'scope',
    `with (scope) { ${names.map((n) => cut(src, n)).join('\n')}\n return { ${names.join(', ')} } }`,
  )(
    new Proxy(scope, {
      has: (o, k) => k in o || (typeof k === 'string' && !(k in globalThis)),
      get: (o, k) => (k in o ? o[k] : () => {}),
    }),
  )

function pcRig({ platform = 'twitch', known = {}, signedOut = true } = {}) {
  const propagated = []
  const scope = {
    activeProfileCard: { platform, username: 'alice', data: { ...known } },
    renderProfileCardView() {},
    _patchProfileCacheRel() {},
    showToast() {},
    t,
    hsLocalFollowMode: () => signedOut,
    hsLocalFollowSet: async () => 'ok',
    propagateFollow: async (...a) => {
      propagated.push(a)
      return {}
    },
    safeSendMessage() {},
    apiFetch: async () => ({ ok: false, error: 'Not following' }),
    hsNeedsAccount: () => false,
    console,
  }
  const fns = load(
    PC,
    ['pcRelFollowing', '_pcKnownCrossLinks', 'pcCrossTarget', 'pcToggleFollow', 'pcKickNameHint'],
    scope,
  )
  return { propagated, ...fns }
}

describe('signed out follow reaches the platforms', () => {
  test('a twitch room follow also runs the twitch leg (login, id looked up later)', async () => {
    const r = pcRig({ platform: 'twitch' })
    await r.pcToggleFollow('u1', 'Alice', false)
    expect(r.propagated).toEqual([[true, { twitch_username: 'alice' }, { resolveTwitchId: true }]])
  })
  test('a kick room follow runs the kick leg with the slug', async () => {
    const r = pcRig({ platform: 'kick' })
    await r.pcToggleFollow('kick_9', 'Alice', false)
    expect(r.propagated[0][1]).toEqual({ kick_username: 'alice' })
  })
  test('links the card already knows ride along', async () => {
    const r = pcRig({ platform: 'kick', known: { twitch_username: 'alice_tv', twitch_id: 55 } })
    await r.pcToggleFollow('kick_9', 'alice', false)
    expect(r.propagated[0][1]).toEqual({ twitch_id: '55', twitch_username: 'alice_tv', kick_username: 'alice' })
  })
  test('an unfollow goes out too', async () => {
    const r = pcRig({ platform: 'twitch' })
    await r.pcToggleFollow('u1', 'alice', true)
    expect(r.propagated[0][0]).toBe(false)
  })
})

describe('already followed on twitch counts as following', () => {
  const { pcRelFollowing } = pcRig()
  test('the twitch live check alone is following', () => {
    expect(pcRelFollowing({ followsOnTwitch: true })).toBe(true)
    expect(pcRelFollowing({ youFollow: true })).toBe(true)
    expect(pcRelFollowing({ isFollowing: false })).toBe(false)
    expect(pcRelFollowing(undefined)).toBe(false)
  })
  test('the menu label reads the card cache, no fetch', () => {
    const scope = {
      ...pcRig(),
      _profileCache: new Map(),
      _cardCache: new Map([['twitch:alice', { payload: { profile: { relationship: { followsOnTwitch: true } } } }]]),
    }
    const { hsFollowingPeek } = load(IN, ['hsRelPeek', 'hsFollowingPeek'], scope)
    expect(hsFollowingPeek('Alice', 'twitch')).toBe(true)
    expect(hsFollowingPeek('bob', 'twitch')).toBe(false)
  })
})

describe('menu follow of a chatter with no heatsync profile', () => {
  function menu(following) {
    const toggled = []
    const fetched = []
    const base = pcRig({ signedOut: false })
    const scope = {
      ...base,
      resolveIdentity: async () => ({ ok: true, profile: null }),
      resolveFollowTargetId: async () => ({ id: 'yt_UCabc' }),
      _cardCache: new Map(),
      _profileCache: new Map(),
      apiFetch: async (path) => {
        fetched.push(path)
        return { ok: true, data: { following } }
      },
      pcToggleFollow: (...a) => toggled.push(a),
      hsLocalFollowMode: () => false,
    }
    const { hsFollowFromMenu } = load(IN, ['hsRelPeek', 'hsFollowingPeek', 'hsFollowFromMenu'], scope)
    return { hsFollowFromMenu, toggled, fetched }
  }
  test('a followed youtube chatter toggles to unfollow', async () => {
    const m = menu(true)
    await m.hsFollowFromMenu('yuser', 'youtube', {})
    expect(m.fetched).toEqual(['/api/user/yt_UCabc/follow-status'])
    expect(m.toggled).toEqual([['yt_UCabc', 'yuser', true]])
  })
  test('an unfollowed one still follows', async () => {
    const m = menu(false)
    await m.hsFollowFromMenu('yuser', 'youtube', {})
    expect(m.toggled).toEqual([['yt_UCabc', 'yuser', false]])
  })
})

describe('/follow uses the room platform', () => {
  function slash(tabChannels, currentTab) {
    const asked = []
    const scope = {
      currentTab,
      config: { channels: tabChannels },
      getLiveChannel: () => null,
      hostPlatform: null,
      _profileCache: new Map(),
      _cardCache: new Map(),
      resolveSlashCmd: () => ({ cmd: 'follow', rest: ' Bob ' }),
      resolveIdentity: async (u, o) => {
        asked.push([u, o])
        return { ok: true, profile: { id: 'p1', relationship: {} } }
      },
      pcToggleFollow: async () => {},
      pcRelFollowing: (r) => !!(r && (r.youFollow || r.isFollowing || r.followsOnTwitch)),
      showToast() {},
      t,
    }
    const fns = load(
      IN,
      ['hsRelPeek', 'hsFollowingPeek', 'currentTabPlatforms', 'followRoomPlatform', 'handleSlashCommand'],
      scope,
    )
    return { asked, run: () => fns.handleSlashCommand('/follow bob', {}) }
  }
  test('a kick-only room asks about kick', async () => {
    const s = slash([{ id: 'k', kick: 'room' }], 'k')
    await s.run()
    expect(s.asked).toEqual([['bob', { platform: 'kick' }]])
  })
  test('a twitch-only room asks about twitch', async () => {
    const s = slash([{ id: 'k', twitch: 'room' }], 'k')
    await s.run()
    expect(s.asked[0][1]).toEqual({ platform: 'twitch' })
  })
  test('a room on both has no single platform, as before', async () => {
    const s = slash([{ id: 'k', twitch: 'r', kick: 'r' }], 'k')
    await s.run()
    expect(s.asked[0][1]).toEqual({})
  })
})
