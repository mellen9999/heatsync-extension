/**
 * Flair set or cleared on heatsync.org: the server sends account:changed, the
 * background relays account_changed, and the panel asks again for every flair
 * it holds, so your own rows repaint as soon as the answer lands. Before, the old badge stayed up to the 10-minute flair
 * ttl after a clear.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { t } from './en-t.js'

const dir = join(import.meta.dir, '..', 'src', 'multichat')
const strip = (s) => s.replace(/^export \{[\s\S]*?\}\s*$/m, '')
const code =
  strip(readFileSync(join(dir, 'name-marks.js'), 'utf8')) + readFileSync(join(dir, 'name-marks-data.js'), 'utf8')

const ROW = {
  flair_type: 'twitch_sub',
  broadcaster_login: 'x',
  badge_url: 'https://static-cdn.jtvnw.net/badges/v1/x/1',
}

function rig(tr = t, extra = {}) {
  let onMessage = null
  const rows = []
  const document = {
    getElementById: (id) => (id === 'hs-mc-messages' ? { querySelectorAll: () => rows } : null),
  }
  const env = {
    document,
    chrome: { runtime: { onMessage: {} } },
    cleanup: {
      addListener: (_t, fn) => {
        onMessage = fn
      },
      setTimeout: () => 1,
      setPageTimeout: () => 1,
    },
    getSetting: () => undefined,
    // the server's answer after the clear: you have no flair, the other chatter keeps theirs
    safeSendMessage: async ({ kind, ids }) => ({
      ok: true,
      body: kind === 'flair' ? { flairs: ids.includes('7') ? { 7: ROW } : {} } : { users: {} },
    }),
    getSenderEmotes: () => null,
    isSelf: (m) => m.user === 'me',
    pinAfterInPlaceUpdate: () => {},
    t: tr,
    ...extra,
  }
  const names = Object.keys(env)
  const api = new Function(
    ...names,
    `${code}; return { _hsmSets, hsMarksRowHtml, hsMarksSelfRowHtml, hsMarksRepaint }`,
  )(...names.map((k) => env[k]))
  const badge = { url: 'https://static-cdn.jtvnw.net/badges/v1/x/1', title: 'sub' }
  const row = (user, userId) => {
    const m = { user, userId, platform: 'twitch' }
    api._hsmSets.flair.map.set(userId, { v: badge, at: Date.now(), asked: 0 })
    const slot = { innerHTML: api.hsMarksRowHtml(m, userId).replace(/^<span class="hs-mc-marks">|<\/span>$/g, '') }
    rows.push({ _hsMsg: m, querySelector: () => slot })
    return slot
  }
  return { api, row, rows, send: (msg) => onMessage(msg) }
}

// the sub badge: an active plus member's mark, drawn into the marks span from the plus cache's answer
const MEMBER_SINCE = '2026-01-01T00:00:00.000Z'
const subRig = (plus, extra = {}) => {
  const asked = []
  const r = rig(t, {
    getHsPlusTenureSince: (id) => (Object.hasOwn(plus, id) ? plus[id] : undefined),
    queuePlusTenureLookup: (id) => asked.push(id),
    subBadgeHtml: (since) => `<img class="hs-sub-badge" data-since="${since}">`,
    ...extra,
  })
  return { ...r, asked }
}
const twitchRow = (api, uid = '42') => api.hsMarksRowHtml({ user: 'me', userId: uid, platform: 'twitch' }, uid)

describe('the sub badge sits in the marks span', () => {
  test('an active member wears it, a chatter with no plus does not', () => {
    const { api } = subRig({ 42: MEMBER_SINCE, 43: null })
    expect(twitchRow(api, '42')).toContain(`<img class="hs-sub-badge" data-since="${MEMBER_SINCE}">`)
    expect(twitchRow(api, '43')).not.toContain('hs-sub-badge')
  })
  test('before the answer is in: nothing drawn, the plus cache is asked', () => {
    const { api, asked } = subRig({})
    expect(twitchRow(api, '42')).not.toContain('hs-sub-badge')
    expect(asked).toEqual(['42'])
  })
  test('after the flair, before the heat badge', () => {
    const { api } = subRig({ 42: MEMBER_SINCE })
    api._hsmSets.flair.map.set('42', {
      v: { url: 'https://static-cdn.jtvnw.net/b/1', title: 'x sub' },
      at: Date.now(),
      asked: 0,
    })
    api._hsmSets.heat.map.set('me', { v: 120, at: Date.now(), asked: 0 })
    const html = twitchRow(api)
    expect(html.indexOf('hs-mark-flair')).toBeLessThan(html.indexOf('hs-sub-badge'))
    expect(html.indexOf('hs-sub-badge')).toBeLessThan(html.indexOf('hs-mark-heat'))
  })
  test('with flair and bars switched off the badge still shows: it has no switch', () => {
    const { api } = subRig(
      { 42: MEMBER_SINCE },
      { getSetting: (k) => (k === 'subFlair' || k === 'heatBars' ? false : undefined) },
    )
    expect(twitchRow(api)).toContain('hs-sub-badge')
  })
  test('the span is always there, so a late answer has a slot to land in', () => {
    const { api } = subRig({})
    expect(twitchRow(api)).toBe('<span class="hs-mc-marks"></span>')
  })
  test('never a flame or a plus, for anyone', () => {
    const { api } = subRig({ 42: MEMBER_SINCE })
    for (const uid of ['42', '43']) {
      const html = twitchRow(api, uid)
      expect(html).not.toContain('hs-mark-flame')
      expect(html).not.toContain('\u{1F525}')
      expect(html).not.toContain('hs-plus-tenure')
    }
  })
  test('a late answer repaints the row, and a lapse takes the badge off again', () => {
    const plus = {}
    const { api, rows } = subRig(plus)
    const slot = { innerHTML: '' }
    const m = { user: 'me', userId: '42', platform: 'twitch' }
    rows.push({ _hsMsg: m, querySelector: () => slot })
    plus['42'] = MEMBER_SINCE
    api.hsMarksRepaint(new Set(['42']))
    expect(slot.innerHTML).toContain('hs-sub-badge')
    plus['42'] = null
    api.hsMarksRepaint(new Set(['42']))
    expect(slot.innerHTML).not.toContain('hs-sub-badge')
  })
})

describe('the heat badge speaks the viewer language', () => {
  const pseudo = (key) => `<${key}>`
  const wearer = (tr, heat) => {
    const { api } = rig(tr)
    api._hsmSets.heat.map.set('me', { v: heat, at: Date.now(), asked: 0 })
    return api.hsMarksRowHtml({ user: 'me', userId: '42', platform: 'twitch' }, '42')
  }

  test('the level word is the hover and the label, per level', () => {
    for (const [heat, key] of [
      [10, 'spark'],
      [120, 'warm'],
      [600, 'hot'],
      [5000, 'blowing'],
    ])
      expect(wearer(pseudo, heat)).toContain(` title="&#60;mc_heat_${key}&#62;"`)
  })

  test('english is the site words', () => {
    expect(wearer(t, 5000)).toContain(' title="blowing up">')
  })
})

describe('account_changed drops your own flair', () => {
  test('every held flair is asked again; your row repaints without the old badge, others keep theirs', async () => {
    const { row, send } = rig()
    const mine = row('me', '42')
    const theirs = row('other', '7')
    expect(mine.innerHTML).toContain('hs-mark-flair')
    send({ type: 'account_changed' })
    await new Promise((r) => setTimeout(r, 0))
    expect(mine.innerHTML).not.toContain('hs-mark-flair')
    expect(theirs.innerHTML).toContain('hs-mark-flair')
  })

  test('any other message leaves the cache alone', () => {
    const { api, row, send } = rig()
    row('me', '42')
    send({ type: 'something_else' })
    expect(api._hsmSets.flair.map.get('42')?.v).toBeTruthy()
  })
})

// a send to several chats keeps whichever echo lands first: your kick or youtube copy must wear the same mark
describe('your own line on kick or youtube wears your marks', () => {
  const selfRig = (extra = {}) =>
    rig(t, {
      isSelf: (m) => (m.platform === 'kick' ? m.user === 'mekick' : m.user === 'me'),
      selfNamesFor: (p) => (p === 'twitch' ? ['me'] : ['mekick']),
      ...extra,
    })
  test('your sub badge shows on your kick row, by your twitch id', () => {
    const plus = { 42: MEMBER_SINCE }
    const { api } = selfRig({
      getHsPlusTenureSince: (id) => plus[id],
      queuePlusTenureLookup: () => {},
      subBadgeHtml: () => '<img class="hs-sub-badge">',
    })
    expect(api.hsMarksSelfRowHtml('42')).toContain('hs-sub-badge')
    expect(api.hsMarksSelfRowHtml('')).not.toContain('hs-sub-badge')
  })
  test('your twitch heat drives the bar there too', () => {
    const { api } = selfRig()
    api._hsmSets.heat.map.set('me', { v: 120, at: Date.now(), asked: 0 })
    const html = api.hsMarksSelfRowHtml('')
    expect(html).toContain('hs-mark-heat')
  })
  test('a heat change repaints your kick row; a stranger on kick stays bare', () => {
    const { api, rows } = selfRig()
    const slot = (m) => {
      const x = { innerHTML: 'old' }
      rows.push({ _hsMsg: m, querySelector: () => x })
      return x
    }
    const mine = slot({ user: 'mekick', platform: 'kick' })
    const theirs = slot({ user: 'me', platform: 'kick' })
    api._hsmSets.heat.map.set('me', { v: 120, at: Date.now(), asked: 0 })
    api.hsMarksRepaint(new Set(['me']))
    expect(mine.innerHTML).toContain('hs-mark-heat')
    expect(theirs.innerHTML).toBe('old')
  })
})
