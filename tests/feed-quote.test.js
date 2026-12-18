/**
 * Repost and quote a feed post (the site's wire: POST /api/messages with quoted_message_id, and
 * is_repost + empty content for a repost), and the quoted post's card on a row. feed-share.js +
 * feed-quote.js run for real with stubbed globals; a helper the shipped code starts using that
 * the harness does not declare fails here by name (ReferenceError).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { t } from './en-t.js'

const SRC = join(import.meta.dir, '..', 'src', 'multichat')
const read = (f) => readFileSync(join(SRC, f), 'utf8')
const CODE = `${read('feed-share.js')}\n${read('feed-quote.js')}`

function load({ answer = { ok: true, data: { message: { base36_id: '0000zz', content: '' } } }, auth = false } = {}) {
  const calls = []
  const toasts = []
  const feedMessages = [{ base36_id: '0000aa' }]
  let rendered = 0
  const panels = []
  const g = {
    t,
    HS_CL_PUBLIC_ORIGIN: 'https://example.test',
    escapeHtml: (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`),
    unescapeHtml: (s) => String(s).replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&'),
    // the row's own renderer: server text is escaped already, a literal < is neutralised
    renderFeedContent: (s) => String(s).replace(/</g, '&lt;'),
    mcCopyToClipboard: async () => true,
    navigator: {},
    hsAuthToken: auth,
    currentTab: 'feed',
    feedMessages,
    renderFeed: () => {
      rendered++
    },
    isOpMsg: () => true,
    buildFeedEmoteRefs: (text) => (text.includes('KEKW') ? { KEKW: 'u' } : null),
    lawBox: () => null,
    apiFetch: async (path, opts) => {
      calls.push({ path, ...opts })
      return answer
    },
    hsNeedsAccount: (r) => {
      if (r?.status !== 401) return false
      toasts.push(['needs account'])
      return true
    },
    feedPostFailText: (r) => (r.status === 409 ? 'duplicate message' : 'failed to post'),
    showToast: (m, k) => toasts.push([m, k]),
    hsPanePanelOpenWith: (o) => {
      panels.push(o)
      return {}
    },
    activePanePanel: { finish: () => {} },
    document: {
      createElement: () => ({ style: {}, append() {}, addEventListener() {}, setAttribute() {}, focus() {} }),
    },
  }
  const api = new Function(
    ...Object.keys(g),
    `${CODE}\nreturn { feedQuotedHtml, feedQuoteClip, feedQuoteItems, feedLinkItems, feedRepost, feedQuoteSend }`,
  )(...Object.values(g))
  return { ...api, calls, toasts, feedMessages, panels, rendered: () => rendered }
}

const post = { base36_id: '0000ab', username: 'bob', content: 'hello &gt;&gt;12 world' }

describe('the card on a row', () => {
  test('a row with a quote shows who, its id (a post link), and the words', () => {
    const html = load().feedQuotedHtml({ quoted_message: post })
    expect(html).toContain('class="hs-feed-quoted"')
    expect(html).toContain('@bob')
    expect(html).toContain('data-id="0000ab"')
    expect(html).toContain('&gt;&gt;ab')
    expect(html).toContain('hello &gt;&gt;12 world')
  })
  test('no quote, or an answer a card cannot be made from, shows nothing', () => {
    const a = load()
    const bad = [
      {},
      { quoted_message: null },
      { quoted_message: 'x' },
      { quoted_message: { base36_id: '../x', content: 'a' } },
      { quoted_message: { base36_id: '0000ab' } },
    ]
    for (const m of bad) expect(a.feedQuotedHtml(m)).toBe('')
  })
  test('a hostile name is escaped, and an unnamed post is anonymous', () => {
    const a = load()
    const html = a.feedQuotedHtml({ quoted_message: { ...post, username: '<img src=x onerror=1>' } })
    expect(html).not.toContain('<img')
    expect(a.feedQuotedHtml({ quoted_message: { ...post, username: '' } })).toContain('@Anonymous')
  })
  test('a long post is clipped to 150 and never cut inside an entity', () => {
    const a = load()
    expect(a.feedQuoteClip('x'.repeat(200))).toBe(`${'x'.repeat(150)}...`)
    expect(a.feedQuoteClip(`${'x'.repeat(147)}&amp;yyy`)).toBe(`${'x'.repeat(147)}...`)
    expect(a.feedQuoteClip('short')).toBe('short')
  })
  test('the row builder paints it', () => {
    expect(read('social.js')).toContain('${mediaHtml}${feedQuotedHtml(m)}${feedReactionsHtml(m)}')
  })
})

describe('the menu rows', () => {
  test('repost and quote follow copy link', () => {
    expect(
      load()
        .feedLinkItems(post)
        .map((i) => i.label),
    ).toEqual(['copy link', 'repost', 'quote'])
  })
  test('none on a removed post', () => {
    expect(load().feedQuoteItems({ ...post, removed: { kind: 'spam' } })).toEqual([])
    expect(load().feedQuoteItems({})).toEqual([])
  })
})

describe('repost', () => {
  test("sends the site's body: empty words, the id, is_repost; signed out too", async () => {
    const a = load({ auth: false })
    await a.feedRepost(post)
    expect(a.calls).toHaveLength(1)
    expect(a.calls[0].path).toBe('/api/messages')
    expect(a.calls[0].method).toBe('POST')
    expect(a.calls[0].body).toEqual({ content: '', quoted_message_id: '0000ab', is_repost: true })
    expect(a.toasts).toEqual([['reposted', 'success']])
    expect(a.feedMessages[0].base36_id).toBe('0000zz')
    expect(a.rendered()).toBe(1)
  })
  test('a refusal says why and adds nothing', async () => {
    const a = load({ answer: { ok: false, status: 409 } })
    await a.feedRepost(post)
    expect(a.toasts).toEqual([['duplicate message', 'error']])
    expect(a.feedMessages).toHaveLength(1)
  })
  test('a 401 asks for an account, once', async () => {
    const a = load({ answer: { ok: false, status: 401 } })
    await a.feedRepost(post)
    expect(a.toasts).toEqual([['needs account']])
  })
})

describe('quote', () => {
  test('sends the words with the id and no repost flag, and its emotes', async () => {
    const a = load()
    expect(await a.feedQuoteSend('0000ab', 'KEKW this', false)).toBe(true)
    expect(a.calls[0].body).toEqual({
      content: 'KEKW this',
      quoted_message_id: '0000ab',
      is_repost: false,
      emote_refs: { KEKW: 'u' },
    })
  })
  test('the panel opens from the row', () => {
    const a = load()
    a.feedQuoteItems(post)[1].fn()
    expect(a.panels).toHaveLength(1)
    expect(a.panels[0].label).toBe('quote')
  })
})
