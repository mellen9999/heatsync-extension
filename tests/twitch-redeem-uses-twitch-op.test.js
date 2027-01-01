import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * A channel-point redeem from the extension's twitch tab showed a bare "!" and spent nothing (1 jan 2027,
 * asmongold247, the 100k text reward). The redeem asked the MAIN-world proxy for an operation called
 * RedeemCommunityPointsCustomReward (the schema's input type, not an operation twitch ever sends), so no
 * persisted hash existed, the call fell to a raw mutation with no integrity token, and twitch refused it.
 * The reason went to a tooltip that vanished with the "!".
 *
 * Pinned: twitch's real operation name, its own apollo client first, the proxy allowlist holding the same
 * name, and the reason shown as text.
 */
const ROOT = join(import.meta.dir, '..')
const API = readFileSync(join(ROOT, 'src/multichat/twitch-api.js'), 'utf8')
const MAIN = readFileSync(join(ROOT, 'src/content/early-inject-main.js'), 'utf8')

function load() {
  const grab = (re) => {
    const m = API.match(re)
    if (!m) throw new Error(`not found: ${re}`)
    return m[0]
  }
  const src = [
    grab(/const REDEEM_OP = [^\n]+/),
    grab(/const isTwitchCode = [^\n]+/),
    grab(/async function redeemChannelReward\([\s\S]*?\n}\n/),
  ].join('\n')
  return new Function(
    'getTwitchAuthToken',
    'apolloMutate',
    'gqlProxy',
    'fetch',
    'TWITCH_GQL',
    'TWITCH_CLIENT_ID',
    `${src}\nreturn redeemChannelReward`,
  )
}

function rig({ apollo, proxy, raw }) {
  const calls = { apollo: [], proxy: [], fetch: 0 }
  const fn = load()(
    () => 'tok',
    async (a) => {
      calls.apollo.push(a)
      return apollo
    },
    async (op, vars) => {
      calls.proxy.push({ op, vars })
      if (proxy instanceof Error) throw proxy
      return proxy
    },
    async () => {
      calls.fetch++
      return raw
    },
    'https://gql.twitch.tv/gql',
    'cid',
  )
  return { fn, calls }
}

describe('redeemChannelReward', () => {
  test("asks twitch's own apollo client for RedeemCustomReward first, and stops when it works", async () => {
    const { fn, calls } = rig({ apollo: { ok: true } })
    expect(await fn('1', 'r', 100000, 'REQUEST REVIEW', 'my text')).toEqual({ ok: true })
    expect(calls.apollo).toHaveLength(1)
    expect(calls.apollo[0].searchTerm).toBe('RedeemCustomReward')
    expect(calls.apollo[0].resultField).toBe('redeemCommunityPointsCustomReward')
    expect(calls.apollo[0].variables.input.textInput).toBe('my text')
    expect(calls.proxy).toHaveLength(0)
    expect(calls.fetch).toBe(0)
  })

  test("twitch's own refusal is final: no second attempt, the code comes back", async () => {
    const { fn, calls } = rig({ apollo: { error: 'NOT_ENOUGH_POINTS' } })
    expect(await fn('1', 'r', 5, 't')).toEqual({ error: 'NOT_ENOUGH_POINTS' })
    expect(calls.proxy).toHaveLength(0)
    expect(calls.fetch).toBe(0)
  })

  test('when apollo cannot be found the proxy is asked under the real operation name, same transaction', async () => {
    const { fn, calls } = rig({
      apollo: { error: 'apollo client or webpack module not found' },
      proxy: { data: { redeemCommunityPointsCustomReward: { redemption: { id: 'x' }, error: null } } },
    })
    expect(await fn('1', 'r', 5, 't')).toEqual({ ok: true })
    expect(calls.proxy[0].op).toBe('RedeemCustomReward')
    expect(calls.proxy[0].vars.input.transactionID).toBe(calls.apollo[0].variables.input.transactionID)
    expect(calls.fetch).toBe(0)
  })

  test('every route failing still says why, all of it', async () => {
    const { fn } = rig({
      apollo: { error: 'apollo client or webpack module not found' },
      proxy: new Error('no hash for RedeemCustomReward'),
      raw: { ok: true, json: async () => ({ errors: [{ message: 'failed integrity check' }] }) },
    })
    const r = await fn('1', 'r', 5, 't')
    expect(r.error).toContain('apollo client or webpack module not found')
    expect(r.error).toContain('no hash for RedeemCustomReward')
    expect(r.error).toContain('failed integrity check')
  })
})

describe('the main-world proxy and the redeem agree', () => {
  test('both allowlists hold RedeemCustomReward, and the schema input type is no operation name', () => {
    expect(API).toMatch(/const REDEEM_OP = 'RedeemCustomReward'/)
    const gql = MAIN.slice(MAIN.indexOf('const ALLOWED_GQL_OPS = ['))
    expect(gql.slice(0, gql.indexOf(']'))).toContain("'RedeemCustomReward'")
    const mut = MAIN.slice(MAIN.indexOf('const ALLOWED_MUTATIONS = ['))
    expect(mut.slice(0, mut.indexOf(']'))).toContain("'RedeemCustomReward'")
    expect(API).not.toMatch(/gqlProxy\('RedeemCommunityPointsCustomReward'/)
  })

  test('a failed redeem puts its reason on screen, not only in a tooltip', () => {
    expect(API).toMatch(/showRewardWhy\(row, result\.error\)/)
    expect(API).toMatch(/showRewardWhy\(card\.querySelector\('\.hs-mc-reward-info'\) \|\| card, result\.error, true\)/)
  })
})
