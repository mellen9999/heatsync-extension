/**
 * Signed out, a feed post goes out (12-09: posting needs no account, the post is Anonymous).
 *
 * Every path that writes a post — the feed composer, /op, /re, quote mode, "op to feed" on a chat
 * row — used to stop at `if (!hsAuthToken)` and toast "that needs a heatsync account". The server
 * takes a post with no account; what it answers instead is a pace (code anon_slow_down + resetIn),
 * and that refusal says how long to wait in the reader's words.
 *
 * Harness: the real shipped source, sliced out and run with stubbed globals (feed-post-toplevel.test.js).
 */

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SOCIAL_SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'social.js'), 'utf8')
const INPUT_SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
const BG_SRC = readFileSync(join(import.meta.dir, '..', 'src', 'background', '07-handle-message.js'), 'utf8')

function sliceBetween(src, startMarker, endMarker) {
  const s = src.indexOf(startMarker)
  if (s === -1) throw new Error(`start marker not found: ${startMarker}`)
  const e = src.indexOf(endMarker, s)
  if (e === -1) throw new Error(`end marker not found: ${endMarker}`)
  return src.slice(s, e)
}

const postSrc = sliceBetween(SOCIAL_SRC, '// "45s", "3m": the wait a refused post', '\nlet discoverTags = []')
const opReSrc =
  sliceBetween(INPUT_SRC, "  if (cmd === 'op') {", '  // /color <name|#hex>') +
  sliceBetween(INPUT_SRC, '  // /re <text> — reply to the last feed [OP]', "  if (cmd === 'w') {")

function harness({ answer = { ok: true, data: { message: { base36_id: '0000an', username: 'Anonymous' } } } } = {}) {
  const calls = []
  const toasts = []
  const stubs = {
    document: { getElementById: () => ({ value: 'x', dataset: {}, style: {} }) },
    hsAuthToken: false, // known signed out
    wysiwygEnabled: false,
    pendingMessage: '',
    activeThread: null,
    currentTab: 'feed',
    feedMessages: [],
    lastInlineFeedOpId: '0000op',
    apiFetch: async (path, opts) => {
      calls.push({ path, method: opts.method, body: opts.body })
      return answer
    },
    hsNeedsAccount: (r) => r?.status === 401,
    hsNeedsAccountToast: () => toasts.push(['mc_needs_account', 'info']),
    buildFeedInlineNotif: () => null,
    injectInlineNotif: () => {},
    updateCharCount: () => {},
    hideInputBar: () => {},
    updateInputPlaceholder: () => {},
    renderFeed: () => {},
    isOpMsg: () => true,
    buildFeedEmoteRefs: () => null,
    lawBox: () => null,
    clearInput: () => {},
    t: (k, subs) => (subs ? `${k}:${subs.join(',')}` : k),
    cleanup: { setTimeout: () => {} },
    log: () => {},
    showToast: (m, kind) => toasts.push([m, kind]),
  }
  const names = Object.keys(stubs)
  const made = new Function(
    ...names,
    `${postSrc}
     async function slash(cmd, rest, input) {
${opReSrc}
       return false
     }
     return { postFeedMessage, slash }`,
  )(...names.map((n) => stubs[n]))
  return { ...made, calls, toasts }
}

describe('signed out, every way to post goes out', () => {
  test('the feed composer posts', async () => {
    const h = harness()
    const posted = await h.postFeedMessage('hello from nobody')
    expect(h.calls).toEqual([{ path: '/api/messages', method: 'POST', body: { content: 'hello from nobody' } }])
    expect(posted).toMatchObject({ username: 'Anonymous' })
    expect(h.toasts.find(([m]) => m === 'mc_needs_account')).toBeUndefined()
  })

  test('/op posts a new thread', async () => {
    const h = harness()
    expect(await h.slash('op', 'a thread from nobody', {})).toBe(true)
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0].body).toEqual({ content: 'a thread from nobody' })
    expect(h.toasts).toContainEqual(['mc_input_success', 'success'])
  })

  test('/re replies to the last [OP] seen in chat', async () => {
    const h = harness()
    expect(await h.slash('re', 'a reply from nobody', {})).toBe(true)
    expect(h.calls[0].body).toEqual({ content: 'a reply from nobody', reply_to: '0000op' })
    expect(h.toasts).toContainEqual(['mc_input_success', 'success'])
  })

  test('nothing on the post path asks for an account', () => {
    for (const [name, src] of [
      ['postFeedMessage', postSrc],
      ['/op + /re', opReSrc],
      ['quote mode', sliceBetween(INPUT_SRC, 'async function sendQuoteThread(words) {', '\n}\n')],
      ['op to feed', sliceBetween(INPUT_SRC, 'async function _quickOpToFeed(username, msg) {', '\n}\n')],
    ]) {
      expect(src, name).not.toContain('hsNeedsAccountToast()')
      expect(src, name).not.toMatch(/if \(!hsAuthToken\)/)
    }
  })
})

describe('too fast without an account: the wait, in words', () => {
  const paced = (resetIn) => ({ ok: false, status: 429, code: 'anon_slow_down', resetIn, error: 'too fast' })

  test('a short wait is seconds', async () => {
    const h = harness({ answer: paced(8) })
    expect(await h.postFeedMessage('again')).toBe(false)
    expect(h.toasts).toContainEqual(['mc_anon_slow_down:8s', 'error'])
  })

  test('an hourly cap is minutes', async () => {
    const h = harness({ answer: paced(1500) })
    await h.postFeedMessage('again')
    expect(h.toasts).toContainEqual(['mc_anon_slow_down:25m', 'error'])
  })

  test('a 429 that is not the pace keeps its own line', async () => {
    const h = harness({ answer: { ok: false, status: 429 } })
    await h.postFeedMessage('again')
    expect(h.toasts).toContainEqual(['mc_social_slow_down', 'error'])
  })

  test('a reply into a locked thread says the thread is locked, not "failed to post"', async () => {
    const h = harness({ answer: { ok: false, status: 403, code: 'thread_locked', error: 'thread is locked' } })
    expect(await h.postFeedMessage('late reply', { replyTo: 'abc123' })).toBe(false)
    expect(h.toasts).toContainEqual(['mc_thread_locked', 'error'])
  })

  test('any other 403 keeps the plain failure line', async () => {
    const h = harness({ answer: { ok: false, status: 403, code: 'something_else' } })
    await h.postFeedMessage('x')
    expect(h.toasts).toContainEqual(['mc_social_failed_post', 'error'])
  })

  test('the background hands the wait through', () => {
    expect(BG_SRC).toMatch(/code: data\?\.code,\s+resetIn: data\?\.resetIn/)
  })

  test('every locale says it, with the wait', () => {
    const dir = join(import.meta.dir, '..', 'src', '_locales')
    const { readdirSync } = require('node:fs')
    for (const l of readdirSync(dir)) {
      const m = JSON.parse(readFileSync(join(dir, l, 'messages.json'), 'utf8'))
      expect(m.mc_anon_slow_down?.message, l).toContain('$1')
      expect(m.mc_thread_locked?.message, l).toBeTruthy()
    }
  })
})
