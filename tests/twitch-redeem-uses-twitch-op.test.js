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
    grab(/function redeemInput\([\s\S]*?\n}\n/),
    grab(/async function redeemChannelReward\([\s\S]*?\n}\n/),
    grab(/async function sendRedeem\([\s\S]*?\n}\n/),
  ].join('\n')
  return new Function(
    'getTwitchAuthToken',
    'apolloMutate',
    'gqlProxy',
    'fetch',
    'TWITCH_GQL',
    'TWITCH_CLIENT_ID',
    'fetchChannelRewards',
    'state',
    `const _rewardsCache = state.cache\n${src}\nreturn redeemChannelReward`,
  )
}

// a reward as twitch returns it: cost a number, prompt null when it has none
const REWARD = {
  id: 'r1',
  title: 'REQUEST REVIEW',
  cost: 100000,
  prompt: null,
  isEnabled: true,
  isPaused: false,
  isInStock: true,
  isUserInputRequired: false,
}

// apollo: one answer, or a list of answers in order; rewards: what each fresh read returns, in order
function rig({ apollo, proxy, raw, rewards = [[REWARD]] }) {
  const calls = { apollo: [], proxy: [], fetch: 0, reads: 0 }
  const answers = Array.isArray(apollo) ? [...apollo] : null
  const reads = [...rewards]
  const fn = load()(
    () => 'tok',
    async (a) => {
      calls.apollo.push(a)
      return answers ? answers.shift() : apollo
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
    async () => {
      calls.reads++
      const r = reads.length > 1 ? reads.shift() : reads[0]
      return r ? { rewards: r } : null
    },
    { cache: { rewards: [REWARD] } },
  )
  return { fn, calls }
}

const redeem = (fn, text) => fn('asmongold247', '1', 'r1', text)

describe('redeemChannelReward', () => {
  test("asks twitch's own apollo client for RedeemCustomReward first, and stops when it works", async () => {
    const { fn, calls } = rig({ apollo: { ok: true }, rewards: [[{ ...REWARD, isUserInputRequired: true }]] })
    expect(await redeem(fn, 'my text')).toEqual({ ok: true })
    expect(calls.apollo).toHaveLength(1)
    expect(calls.apollo[0].searchTerm).toBe('RedeemCustomReward')
    expect(calls.apollo[0].resultField).toBe('redeemCommunityPointsCustomReward')
    expect(calls.apollo[0].variables.input.textInput).toBe('my text')
    expect(calls.proxy).toHaveLength(0)
    expect(calls.fetch).toBe(0)
  })

  test("twitch's own refusal is final: no second attempt, the code comes back", async () => {
    const { fn, calls } = rig({ apollo: { error: 'NOT_ENOUGH_POINTS' } })
    expect(await redeem(fn)).toEqual({ error: 'NOT_ENOUGH_POINTS' })
    expect(calls.apollo).toHaveLength(1)
    expect(calls.proxy).toHaveLength(0)
    expect(calls.fetch).toBe(0)
  })

  test('when apollo cannot be found the proxy is asked under the real operation name, same transaction', async () => {
    const { fn, calls } = rig({
      apollo: { error: 'apollo client or webpack module not found' },
      proxy: { data: { redeemCommunityPointsCustomReward: { redemption: { id: 'x' }, error: null } } },
    })
    expect(await redeem(fn)).toEqual({ ok: true })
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
    const r = await redeem(fn)
    expect(r.error).toContain('apollo client or webpack module not found')
    expect(r.error).toContain('no hash for RedeemCustomReward')
    expect(r.error).toContain('failed integrity check')
  })
})

describe('what is sent matches what twitch holds (PROPERTIES_MISMATCH)', () => {
  test('cost, title and prompt go out as twitch returned them, and a reward with no prompt sends null', async () => {
    const { fn, calls } = rig({ apollo: { ok: true } })
    await redeem(fn)
    expect(calls.apollo[0].variables.input).toEqual({
      channelID: '1',
      cost: 100000,
      prompt: null,
      rewardID: 'r1',
      title: 'REQUEST REVIEW',
      transactionID: expect.any(String),
    })
  })

  test('a prompt, an emoji title and odd whitespace are not trimmed, cased or cut', async () => {
    const odd = { ...REWARD, title: '  Rev\u00efew \ud83d\udd25  ', prompt: 'Link your clip.\n  Be  kind ', cost: 250 }
    const { fn, calls } = rig({ apollo: { ok: true }, rewards: [[odd]] })
    await redeem(fn)
    const input = calls.apollo[0].variables.input
    expect(input.title).toBe(odd.title)
    expect(input.prompt).toBe(odd.prompt)
    expect(input.cost).toBe(250)
    expect(typeof input.cost).toBe('number')
  })

  test('the reward is read fresh before it is spent, so a price changed since the list drew is the price sent', async () => {
    const { fn, calls } = rig({ apollo: { ok: true }, rewards: [[{ ...REWARD, cost: 90000 }]] })
    await redeem(fn)
    expect(calls.reads).toBe(1)
    expect(calls.apollo[0].variables.input.cost).toBe(90000)
  })

  test('PROPERTIES_MISMATCH re-reads once and retries once under the same transaction, then stops', async () => {
    const { fn, calls } = rig({
      apollo: [{ error: 'PROPERTIES_MISMATCH' }, { ok: true }],
      rewards: [[REWARD], [{ ...REWARD, cost: 95000, title: 'REQUEST REVIEW!' }]],
    })
    expect(await redeem(fn)).toEqual({ ok: true })
    expect(calls.reads).toBe(2)
    expect(calls.apollo).toHaveLength(2)
    expect(calls.apollo[1].variables.input.cost).toBe(95000)
    expect(calls.apollo[1].variables.input.title).toBe('REQUEST REVIEW!')
    expect(calls.apollo[1].variables.input.transactionID).toBe(calls.apollo[0].variables.input.transactionID)
  })

  test('a mismatch that stays a mismatch comes back after exactly two tries', async () => {
    const { fn, calls } = rig({ apollo: { error: 'PROPERTIES_MISMATCH' } })
    expect(await redeem(fn)).toEqual({ error: 'PROPERTIES_MISMATCH' })
    expect(calls.apollo).toHaveLength(2)
    expect(calls.reads).toBe(2)
    expect(calls.proxy).toHaveLength(0)
  })

  test('a paused or gone reward says so and spends nothing', async () => {
    const paused = rig({ apollo: { ok: true }, rewards: [[{ ...REWARD, isPaused: true }]] })
    expect(await redeem(paused.fn)).toEqual({ error: 'reward is paused' })
    expect(paused.calls.apollo).toHaveLength(0)
    const gone = rig({ apollo: { ok: true }, rewards: [[]] })
    gone.calls.reads = 0
    const r = await load()(
      () => 'tok',
      async () => ({ ok: true }),
      async () => ({}),
      async () => ({}),
      '',
      '',
      async () => null,
      { cache: null },
    )('c', '1', 'r1')
    expect(r).toEqual({ error: 'reward not found' })
  })

  test('the reward card hands the channel to the redeem, not a cost or title it cached at draw time', () => {
    const flat = API.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/,? \)/g, ')')
    expect(flat).toContain(
      'redeemChannelReward(card.dataset.channel, card.dataset.channelId, card.dataset.rewardId, text)',
    )
    expect(flat).toContain('redeemChannelReward(card.dataset.channel, card.dataset.channelId, card.dataset.rewardId)')
    expect(API).not.toMatch(/parseInt\(card\.dataset\.cost/)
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
