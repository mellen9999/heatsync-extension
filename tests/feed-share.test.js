/**
 * Copy link and share on a feed post's row menu (the site's rule, client/utils/share-post.js): the
 * link is the post's own thread page from its id alone; a closed share sheet does nothing; a real
 * failure copies; a refused clipboard is red, never a green copied; no rows on a removed post.
 * feed-share.js and the menus' one copy path (mcCopyToClipboard) run for real.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { t } from './en-t.js'

const SRC = join(import.meta.dir, '..', 'src', 'multichat')
const read = (f) => readFileSync(join(SRC, f), 'utf8')
const SHARE = `${read('feed-share.js')}\n${read('feed-quote.js')}`
const INPUT = read('input.js')
const COPY = INPUT.slice(INPUT.indexOf('async function mcCopyToClipboard('), INPUT.indexOf('// Drop a message'))
const CAPS = `${read('menu-caps.js')}\n${read('menu-order.js')}`
const SLICE = INPUT.slice(
  INPUT.indexOf('function openUserCtxMenu('),
  INPUT.indexOf('// Expand a username/platform pair'),
)
const ORIGIN = read('chat-logs.js').match(/const HS_CL_PUBLIC_ORIGIN = '([^']+)'/)[1]

function load({ clipboard = 'ok', sheet = null } = {}) {
  const toasts = []
  const copied = []
  const g = {
    t,
    HS_CL_PUBLIC_ORIGIN: ORIGIN,
    escapeHtml: (x) => String(x),
    renderFeedContent: (x) => x,
    showToast: (m, k) => toasts.push([m, k]),
    window: {
      HS: {
        copyText: async (s) => {
          if (clipboard !== 'ok') return false
          copied.push(s)
          return true
        },
      },
    },
    navigator: sheet ? { share: sheet.share, canShare: sheet.canShare ?? (() => true) } : {},
  }
  const api = new Function(
    ...Object.keys(g),
    `${COPY}\n${SHARE}\nreturn { feedPostLink, feedLinkable, feedHasShareSheet, feedSharePost, feedCopyLink, feedLinkItems }`,
  )(...Object.values(g))
  return { ...api, toasts, copied }
}

const abort = () => Object.assign(new Error('closed'), { name: 'AbortError' })

describe('the link', () => {
  test("is the post's own thread page on the site origin, from the id alone", () => {
    const { feedPostLink } = load()
    expect(feedPostLink('abc12')).toBe(`${ORIGIN}/thread/abc12`)
    expect(feedPostLink('00002m')).toBe(`${ORIGIN}/thread/2m`)
    expect(feedPostLink('000000')).toBe(`${ORIGIN}/thread/0`)
  })
  test('a hostile id makes no link', () => {
    const { feedPostLink } = load()
    for (const bad of ['', '../x', 'a/b', 'a?b=1', 'x'.repeat(40), null, 12]) expect(feedPostLink(bad)).toBeNull()
  })
})

describe('copy link', () => {
  test('copies the link and says copied', async () => {
    const a = load()
    await a.feedCopyLink('abc12')
    expect(a.copied).toEqual([`${ORIGIN}/thread/abc12`])
    expect(a.toasts).toEqual([['url copied', 'success']])
  })
  test('a clipboard that refuses says so in red, never copied', async () => {
    const a = load({ clipboard: 'no' })
    await a.feedCopyLink('abc12')
    expect(a.toasts).toEqual([['clipboard blocked', 'error']])
  })
})

describe('share', () => {
  test('opens the sheet with the link and copies nothing', async () => {
    const share = async () => {}
    const calls = []
    const sheet = {
      share: (d) => {
        calls.push(d)
        return share()
      },
    }
    const a = load({ sheet })
    expect(await a.feedSharePost('abc12')).toBe('shared')
    expect(calls).toEqual([{ url: `${ORIGIN}/thread/abc12` }])
    expect(a.copied).toEqual([])
    expect(a.toasts).toEqual([])
  })
  test('a sheet the person closed does nothing: no copy, no toast', async () => {
    const a = load({ sheet: { share: async () => Promise.reject(abort()) } })
    expect(await a.feedSharePost('abc12')).toBe('cancelled')
    expect(a.copied).toEqual([])
    expect(a.toasts).toEqual([])
  })
  test('a sheet that really fails falls back to copying the link', async () => {
    const a = load({
      sheet: { share: async () => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })) },
    })
    expect(await a.feedSharePost('abc12')).toBe('copied')
    expect(a.copied).toEqual([`${ORIGIN}/thread/abc12`])
  })
  test('a failed sheet and a refusing clipboard is red', async () => {
    const a = load({ clipboard: 'no', sheet: { share: async () => Promise.reject(new Error('x')) } })
    expect(await a.feedSharePost('abc12')).toBe('blocked')
    expect(a.toasts).toEqual([['clipboard blocked', 'error']])
  })
  test('a sheet that cannot take the link is not opened', async () => {
    let opened = false
    const a = load({ sheet: { share: () => (opened = true), canShare: () => false } })
    expect(await a.feedSharePost('abc12')).toBe('copied')
    expect(opened).toBe(false)
  })
})

describe('the rows', () => {
  const post = { base36_id: 'abc12' }
  test('no sheet on this page: copy link only', () => {
    expect(
      load()
        .feedLinkItems(post)
        .map((i) => i.label),
    ).toEqual(['copy link', 'repost', 'quote'])
  })
  test('a sheet: copy link and share', () => {
    const a = load({ sheet: { share: async () => {} } })
    expect(a.feedLinkItems(post).map((i) => i.label)).toEqual(['copy link', 'share', 'repost', 'quote'])
  })
  test('a removed post has neither', () => {
    const a = load({ sheet: { share: async () => {} } })
    expect(a.feedLinkItems({ ...post, removed: { kind: 'spam' } })).toEqual([])
    expect(a.feedLinkItems({ ...post, deleted_at: '2026-11-30' })).toEqual([])
    expect(a.feedLinkItems({})).toEqual([])
  })

  function menuLabels(m, sheet, auth = true) {
    const a = load({ sheet })
    let shown = null
    const over = {
      t,
      showHsCtxMenu: (_x, _y, _h, items) => {
        shown = items
      },
      hsAuthToken: auth,
      isOwnFeedPost: () => false,
      feedBookmarks: new Map(),
      feedReportable: (p) => auth && !!p.base36_id,
      feedReportItem: () => ({ label: 'report' }),
      feedLinkItems: a.feedLinkItems,
      isModForSync: () => false,
      isKickModForSync: () => false,
      isYtModForSync: () => false,
      isSelf: () => false,
      isUserBlocked: () => false,
      isUserMuted: () => false,
      pingMenuItems: () => [],
      getChannelLookup: () => null,
      gateAtBoot: () => true,
      pinRoomOfRow: () => null,
      resolveIdentity: undefined,
    }
    const scope = new Proxy(over, {
      has: (_, k) => typeof k === 'string' && k !== 'items' && k !== 'msg',
      get: (o, k) => (k in o ? o[k] : k in globalThis ? globalThis[k] : () => undefined),
    })
    new Function('scope', `with (scope) { ${CAPS}; ${SLICE}; return openUserCtxMenu }`)(scope)(
      5,
      6,
      'bob',
      'heatsync',
      {
        feedDiv: {},
        feedMsg: m,
      },
    )
    return shown.filter((i) => i !== 'sep').map((i) => i.label)
  }

  test("a feed post's menu carries them, after bookmark", () => {
    const l = menuLabels(post, { share: async () => {} })
    expect(l.slice(l.indexOf('bookmark'), l.indexOf('bookmark') + 5)).toEqual([
      'bookmark',
      'copy link',
      'share',
      'repost',
      'quote',
    ])
  })
  test('signed out: copy link, share and bookmark (kept on this device) stay, report and upvote go', () => {
    const l = menuLabels(post, { share: async () => {} }, false)
    expect(l).toContain('copy link')
    expect(l).toContain('share')
    expect(l).toContain('bookmark')
    expect(l).not.toContain('report')
    expect(l).not.toContain('upvote')
  })
  test('signed in: report comes after the link rows', () => {
    const l = menuLabels(post, { share: async () => {} })
    expect(l.slice(l.indexOf('bookmark'))).toEqual(['bookmark', 'copy link', 'share', 'repost', 'quote', 'report'])
  })
  test('a removed post carries neither', () => {
    const l = menuLabels({ ...post, removed: {} }, { share: async () => {} })
    expect(l).not.toContain('share')
    expect(l).not.toContain('copy link')
  })
})
