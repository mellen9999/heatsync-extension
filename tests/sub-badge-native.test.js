/**
 * The sub badge on twitch's and kick's own chat (src/content/content.js): a sender's name takes the badge before it
 * when the paints answer says they are an active plus member, and gives it back when they are not. The block is
 * carved out of the content script (it is one big closure) and run with a small fake page.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'content.js'), 'utf8')
const from = SRC.indexOf('  function queueHsNativeSub(')
const end = SRC.indexOf("  /** A sender's name on a native row")
const to = SRC.indexOf('\n  }\n', end) + 5
const BLOCK = SRC.slice(from, to)

class Node {
  constructor(cls = '') {
    this.cls = cls
    this.dataset = {}
    this.kids = []
    this.parentNode = null
    this.classList = { contains: (c) => this.cls.split(' ').includes(c) }
  }
  insertBefore(el, ref) {
    el.parentNode = this
    this.kids.splice(this.kids.indexOf(ref), 0, el)
    return el
  }
  append(el) {
    el.parentNode = this
    this.kids.push(el)
    return el
  }
  remove() {
    if (this.parentNode) this.parentNode.kids.splice(this.parentNode.kids.indexOf(this), 1)
    this.parentNode = null
  }
  get previousElementSibling() {
    const i = this.parentNode?.kids.indexOf(this) ?? -1
    return i > 0 ? this.parentNode.kids[i - 1] : null
  }
}

function rig(plusById = {}) {
  const asked = []
  const names = new Set()
  let timer = null
  const env = {
    HS_PAINT_BATCH: 50,
    HS_PAINT_CACHE_MAX: 3,
    hsSubCache: new Map(),
    hsSubPending: new Set(),
    hsSubTimer: null,
    cleanup: {
      setTimeout: (fn) => {
        timer = fn
        return 1
      },
    },
    stampHsNativePaint: () => {}, // the paint is another unit (the paints tests)
    buildSubBadge: (since) => new Node(`hs-sub-badge since-${since}`),
    document: { querySelectorAll: () => [...names] },
    // the answer: ids it confirms (a key in paints), and the plus map. `unconfirmed` ids are left out of paints
    safeSendMessage: async ({ userIds }) => {
      asked.push(userIds)
      return {
        paints: Object.fromEntries(userIds.filter((id) => !rig.unconfirmed.has(id)).map((id) => [id, null])),
        plus: plusById,
      }
    },
  }
  // the consts of the real scope are lets here so the block can run
  const keys = Object.keys(env)
  const api = new Function(
    ...keys,
    `${BLOCK}\nreturn { stampHsNativeSender, stampHsNativeSub, flushHsNativeSubBatch, hsSubCache, setTimer: () => hsSubTimer }`,
  )(...keys.map((k) => env[k]))
  const row = () => {
    const parent = new Node('line')
    const name = new Node('chat-author__display-name')
    parent.append(name)
    names.add(name)
    return { parent, name }
  }
  return { api, asked, row, fire: () => timer?.() }
}
rig.unconfirmed = new Set()

const wait = () => new Promise((r) => setTimeout(r, 0))
const badges = (parent) => parent.kids.filter((k) => k.cls.includes('hs-sub-badge'))

describe('the sub badge on native rows', () => {
  test('the carve found the block', () => {
    expect(BLOCK).toContain('function stampHsNativeSender')
    expect(BLOCK).toContain('function placeHsNativeSub')
  })

  test('an active member: asked once, the badge lands right before the name, with the months that came', async () => {
    const r = rig({ 42: '2026-01-01T00:00:00.000Z' })
    const a = r.row()
    r.api.stampHsNativeSub(a.name, '42')
    expect(badges(a.parent)).toHaveLength(0) // not yet: the answer is on its way
    r.fire()
    await wait()
    expect(r.asked).toEqual([['42']])
    expect(badges(a.parent)).toHaveLength(1)
    expect(a.name.previousElementSibling.cls).toContain('since-2026-01-01')
    expect(a.parent.kids.indexOf(a.name)).toBe(1)
  })

  test('a chatter with no plus: asked, answered, nothing drawn, and not asked again', async () => {
    const r = rig({})
    const a = r.row()
    r.api.stampHsNativeSub(a.name, '7')
    r.fire()
    await wait()
    expect(badges(a.parent)).toHaveLength(0)
    const b = r.row()
    r.api.stampHsNativeSub(b.name, '7')
    expect(r.asked).toEqual([['7']])
    expect(badges(b.parent)).toHaveLength(0)
  })

  test('a known member is badged at once, never twice', async () => {
    const r = rig({ 42: '2026-01-01T00:00:00.000Z' })
    const a = r.row()
    r.api.stampHsNativeSub(a.name, '42')
    r.fire()
    await wait()
    const b = r.row()
    r.api.stampHsNativeSub(b.name, '42')
    r.api.stampHsNativeSub(b.name, '42')
    expect(badges(b.parent)).toHaveLength(1)
    expect(r.asked).toHaveLength(1)
  })

  test('a recycled row (the name now belongs to someone else) drops the old badge', async () => {
    const r = rig({ 42: '2026-01-01T00:00:00.000Z' })
    const a = r.row()
    r.api.stampHsNativeSub(a.name, '42')
    r.fire()
    await wait()
    expect(badges(a.parent)).toHaveLength(1)
    r.api.stampHsNativeSub(a.name, '7') // another chatter takes the row; not yet answered
    expect(badges(a.parent)).toHaveLength(0)
  })

  test('an answer that leaves an id out is a hiccup, not "no plus": asked again, never cached', async () => {
    rig.unconfirmed = new Set(['42'])
    const r = rig({ 42: '2026-01-01T00:00:00.000Z' })
    const a = r.row()
    r.api.stampHsNativeSub(a.name, '42')
    r.fire()
    await wait()
    expect(r.api.hsSubCache.has('42')).toBe(false)
    expect(badges(a.parent)).toHaveLength(0)
    rig.unconfirmed = new Set()
    r.fire()
    await wait()
    expect(r.api.hsSubCache.get('42')).toBe('2026-01-01T00:00:00.000Z')
    expect(badges(a.parent)).toHaveLength(1)
  })

  test('the cache is bounded', async () => {
    const r = rig({})
    for (const id of ['1', '2', '3', '4', '5']) {
      const a = r.row()
      r.api.stampHsNativeSub(a.name, id)
      r.fire()
      await wait()
    }
    expect(r.api.hsSubCache.size).toBeLessThanOrEqual(3)
  })
})

describe('wired in', () => {
  test('a sender stamps paint and badge together, on the twitch row, the late-cosmetics pass and the kick row', () => {
    expect(SRC.match(/stampHsNativeSender\(/g)).toHaveLength(4) // the definition and three call sites
    expect(SRC).toContain(
      'if (!isKick && twitchUid && usernameElement) stampHsNativeSender(usernameElement, twitchUid)',
    )
    expect(SRC).toContain('stampHsNativeSender(nameEl, userId)')
    expect(SRC).toContain('stampHsNativeSender(nameEl, `kick_${cosmetic.kickId}`)')
  })
  test('an @mention of someone is not a sender: it takes the paint only', () => {
    const mention = SRC.slice(
      SRC.indexOf('function applyMentionCosmetics'),
      SRC.indexOf('function applyMentionCosmetics') + 900,
    )
    expect(mention).toContain('stampHsNativePaint(el, uid)')
    expect(mention).not.toContain('stampHsNativeSub')
  })
  test('the badge is asked for whether or not name paints are on', () => {
    const q = BLOCK.slice(
      BLOCK.indexOf('function queueHsNativeSub('),
      BLOCK.indexOf('async function flushHsNativeSubBatch'),
    )
    expect(q).not.toContain('hsPaintsEnabled')
  })
})
