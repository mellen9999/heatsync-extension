/**
 * The channel list is saved by a chain, one write after the other, and each write's echo comes back
 * through storage.onChanged. Our own echo was recognised by being the LAST write, so a save queued behind
 * another (remove then add, add then remove, or the first-run seed then a remove) saw the earlier write's
 * echo as another tab's: the list was swapped for the older one. A removed channel came back in memory and
 * the add form refused it as "channel already exists"; an added one went missing, parted, its tab silent
 * (e2e s16, the kick round). The real writer and the real echo test, on a fake storage.
 */
import { describe, expect, test } from 'bun:test'
import { mcMergeLegs, mcWriteLegsOff } from '../src/multichat/seed-legs.js'
import { mainSource } from './main-src.js'

const SRC = mainSource()
const between = (a, b) => {
  const s = SRC.indexOf(a)
  const e = SRC.indexOf(b, s)
  if (s === -1 || e === -1) throw new Error(`marker not found: ${s === -1 ? a : b}`)
  return SRC.slice(s, e)
}
// the echo test, the record of what was last saved, the saver and its chain
const ECHO = between(
  '// Our own write coming back through storage.onChanged',
  '// What this tab last knew storage to hold',
)
const SAVE = between(
  'let _saveConfigChain = Promise.resolve()',
  '// ============================================\n// TABS POSITION SETTING',
)
const KEYS = between('let _lastPersistedChannelKeys = null', 'function _rememberPersisted')
const REMEMBER = between('function _rememberPersisted', '// Serializes saveConfig bodies')

/** A tab with a fake chrome.storage: every set lands now and its echo is held until the test hands it over. */
function tab(initial = []) {
  const stored = { cfg: { channels: initial.map((c) => ({ ...c })), enabled: true } }
  const echoes = []
  const scope = {
    config: { channels: initial.map((c) => ({ ...c })), enabled: true },
    STORAGE_KEY: 'cfg',
    mcMergeLegs,
    mcWriteLegsOff,
    _channelLookup: null,
    reconcileLegs() {},
    updateSendStrip() {},
    safeSendMessage() {},
    reportStorageWriteFailure(...a) {
      throw new Error(`write failed: ${a.join(' ')}`)
    },
    document: { dispatchEvent() {} },
    CustomEvent: class {},
    browser: {
      storage: {
        local: {
          get: async () => JSON.parse(JSON.stringify(stored)),
          set: async (o) => {
            stored.cfg = JSON.parse(JSON.stringify(o.cfg))
            echoes.push(JSON.parse(JSON.stringify(o.cfg)))
          },
        },
      },
    },
  }
  const api = new Function(
    'scope',
    `with (scope) {
      ${ECHO}
      ${KEYS}
      ${REMEMBER}
      ${SAVE}
      return { saveConfig, _isOwnConfigEcho, _rememberPersisted }
    }`,
  )(scope)
  api._rememberPersisted(scope.config.channels)
  return { ...api, scope, stored, echoes }
}

// a save's body takes its snapshot as soon as the chain reaches it: the next edit is a later write
const later = () => new Promise((r) => setTimeout(r, 0))
const X = { id: 'streamer', twitch: '', kick: 'streamer', youtube: '' }

describe('our own earlier write coming back after a later one', () => {
  test("add then remove: the first write's echo is ours, not another tab's", async () => {
    const t = tab([])
    t.scope.config.channels.push({ ...X })
    t.saveConfig()
    await later()
    t.scope.config.channels = []
    await t.saveConfig()
    expect(t.echoes).toHaveLength(2)
    const [addEcho, removeEcho] = t.echoes
    expect(t._isOwnConfigEcho(removeEcho)).toBe(true)
    expect(t._isOwnConfigEcho(addEcho), "the add's echo, arriving after the remove was queued").toBe(true)
  })

  test("remove then add: the remove's echo is ours too", async () => {
    const t = tab([X])
    t.scope.config.channels = []
    t.saveConfig()
    await later()
    t.scope.config.channels.push({ ...X })
    await t.saveConfig()
    const [removeEcho, addEcho] = t.echoes
    expect(t._isOwnConfigEcho(addEcho)).toBe(true)
    expect(t._isOwnConfigEcho(removeEcho)).toBe(true)
  })

  test("a list another tab wrote is still another tab's", async () => {
    const t = tab([])
    t.scope.config.channels.push({ ...X })
    await t.saveConfig()
    expect(t._isOwnConfigEcho({ channels: [{ id: 'someone', twitch: 'someone' }], enabled: true })).toBe(false)
    expect(t._isOwnConfigEcho(undefined)).toBe(false)
    expect(t._isOwnConfigEcho(null)).toBe(false)
  })

  test('an old write is not remembered for ever: a foreign list that happens to match it, long after, is applied', async () => {
    const t = tab([])
    t.scope.config.channels.push({ ...X })
    await t.saveConfig()
    const first = t.echoes[0]
    const realNow = Date.now
    try {
      Date.now = () => realNow() + 60_000
      t.scope.config.channels = []
      await t.saveConfig()
      expect(t._isOwnConfigEcho(first)).toBe(false)
    } finally {
      Date.now = realNow
    }
  })

  test('only a few writes are kept', async () => {
    const t = tab([])
    for (let i = 0; i < 12; i++) {
      t.scope.config.channels = [{ id: `c${i}`, twitch: `c${i}` }]
      await t.saveConfig()
    }
    expect(t._isOwnConfigEcho(t.echoes[11])).toBe(true)
    expect(t._isOwnConfigEcho(t.echoes[0])).toBe(false)
  })
})
