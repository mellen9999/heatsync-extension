/**
 * The commands that run with no heatsync account, held against this extension's own handlers.
 *
 * The truth is the site's (tests/lib/slash-signed-out.js, a byte copy of client/chat/slash-signed-out.js: what the
 * site's /commands page may say, and what its composer lets through). The registry (slash-registry.js) is shared
 * byte for byte and still words these commands as login rows; here each of them really runs signed out:
 *   /op /re       a feed post goes out as Anonymous            (signed-out-feed-post.test.js runs the post itself)
 *   /follow       kept on this device                          (local-follows.test.js runs the toggle itself)
 *   /note /delnote  a note is always written here first
 *   /block        kept on this device, a second one lifts it, and nothing is sent to an account that is not there
 * /dm waits for a login, like a whisper does.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SLASH_REGISTRY } from '../src/multichat/slash-registry.js'
import { t } from './en-t.js'
import { DEVICE_COMMANDS, FEED_POST_COMMANDS, SIGNED_OUT_COMMANDS, webNeeds } from './lib/slash-signed-out.js'

const root = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(root, ...p), 'utf8')
const INPUT = read('src', 'multichat', 'input.js')
const CARD = read('src', 'multichat', 'profile-card.js')
const carve = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)))

const named = [...FEED_POST_COMMANDS, ...DEVICE_COMMANDS, ...SIGNED_OUT_COMMANDS]
const FREED = ['op', 're', 'follow', 'unfollow', 'note', 'delnote', 'block']

describe('the site truth, against this registry', () => {
  test('every command it names is a command here', () => {
    const have = new Set(SLASH_REGISTRY.map((c) => c.cmd))
    for (const c of named) expect(have.has(c), c).toBe(true)
  })

  test('the registry words still say login for the seven, the shared file is not edited here', () => {
    for (const cmd of FREED) expect(SLASH_REGISTRY.find((c) => c.cmd === cmd).needs, cmd).toBe('login')
  })

  test('what needs an account on the page is /dm and nothing else', () => {
    const still = SLASH_REGISTRY.filter((c) => webNeeds(c) === 'login').map((c) => c.cmd)
    expect(still).toEqual(['dm'])
  })

  test('the seven are exactly the login rows the truth frees', () => {
    const freed = SLASH_REGISTRY.filter((c) => c.needs === 'login' && webNeeds(c) === 'none').map((c) => c.cmd)
    expect(freed.sort()).toEqual([...FREED].sort())
  })
})

describe('no handler of the seven stops for a login', () => {
  const branch = (from, to) => carve(INPUT, from, to)
  const gates = ['hsSignedOutGate', 'hsNeedsAccountToast', 'goToLogin', 'mc_needs_account', '!hsAuthToken']
  const branches = {
    op: branch("  if (cmd === 'op') {", '  // /color <name|#hex>'),
    re: branch('  // /re <text> — reply to the last feed [OP]', "  if (cmd === 'w') {"),
    follow: branch("  if (cmd === 'follow' || cmd === 'unfollow') {", '  // Every namespace form of a bare name'),
    note: branch("  if (cmd === 'note' || cmd === 'delnote') {", "  if (cmd === 'block') {"),
    block: branch("  if (cmd === 'block') {", '  // ── /blocks'),
  }
  for (const [name, src] of Object.entries(branches)) {
    test(`/${name}`, () => {
      expect(src.length).toBeGreaterThan(200)
      for (const g of gates) expect(src, g).not.toContain(g)
    })
  }
})

describe('/block with no account', () => {
  const BLOCK_CMD = carve(INPUT, "  if (cmd === 'block') {", '  // ── /blocks')
  const FROM_MENU = carve(INPUT, 'async function hsBlockFromMenu(', '// Build the universal action menu')
  const TOGGLE = carve(INPUT, 'async function _toggleMcBlock(', '// Per-tab hide toggle')
  const HINT = `${carve(CARD, 'function pcKickNameHint(', '\n}\n')}\n}\n`
  const PC = carve(CARD, 'async function pcToggleBlock(', '\nfunction pcDoWhisper')

  function rig({ auth, id = 'u1' }) {
    const asked = []
    const toasts = []
    const blockedUsers = new Set()
    const env = {
      blockedUsers,
      currentTab: 'chat',
      activeProfileCard: null,
      hsLocalFollowMode: () => auth === false,
      t,
      apiFetch: async (path, o) => {
        asked.push(`${o.method} ${path}`)
        return auth ? { ok: true } : { ok: false, status: 401, error: 'unauthorized' }
      },
      resolveIdentity: async () => ({ profile: id ? { id } : null }),
      expandUserAliases: async (u) => [u],
      expandUserAliasKeys: async (u, p) => [`${p}:${u}`],
      isUserBlocked: (u, p) => blockedUsers.has(`${p}:${u}`),
      showToast: (_m, k) => toasts.push(k),
      safeSendMessage: () => {},
      renderMessages: () => {},
      renderProfileCardView: () => {},
      _patchProfileCacheRel: () => {},
      clearInput: () => {},
      hostPlatform: 'twitch',
    }
    const run = new Function(
      'env',
      `const { hsLocalFollowMode, blockedUsers, currentTab, activeProfileCard, t, apiFetch, resolveIdentity, expandUserAliases,
  expandUserAliasKeys, isUserBlocked, showToast, safeSendMessage, renderMessages, renderProfileCardView,
  _patchProfileCacheRel, clearInput, hostPlatform } = env
${HINT}
${PC}
${TOGGLE}
${FROM_MENU}
return async (rest) => {
  const cmd = 'block'
  const input = {}
${BLOCK_CMD}
}`,
    )(env)
    return { run, asked, toasts, blockedUsers }
  }

  test('a typed /block keeps the block on this device, and a second one lifts it', async () => {
    const r = rig({ auth: false })
    await r.run('bob')
    expect([...r.blockedUsers]).toEqual(['twitch:bob'])
    await r.run('bob')
    expect([...r.blockedUsers]).toEqual([])
    expect(r.toasts).toEqual(['success', 'success'])
  })

  test('nothing is sent to an account that is not there', async () => {
    const r = rig({ auth: false })
    await r.run('bob')
    await r.run('bob')
    expect(r.asked).toEqual([])
  })

  test('someone who is not on heatsync is kept the same way', async () => {
    const r = rig({ auth: false, id: null })
    await r.run('ghost')
    expect([...r.blockedUsers]).toEqual(['twitch:ghost'])
    expect(r.asked).toEqual([])
  })

  test('signed in, the account is still asked', async () => {
    const r = rig({ auth: true })
    await r.run('bob')
    expect(r.asked.length).toBe(1)
    expect(r.asked[0]).toContain('POST /api/user/block/u1')
  })
})
