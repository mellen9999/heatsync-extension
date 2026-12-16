/**
 * What a stranger's words become on a row, through the real processEmotes: markup is text, only
 * http(s) is a link, a link says where it goes, a word with a direction override in it is not a
 * link, and an honest line in any script comes out as the words that went in.
 * The look of a row (which way a name and its words read) is in scripts/render-hostile-text.ts.
 */
import { describe, expect, test } from 'bun:test'
import * as mods from '../src/lib/modifiers.js'
import utils, { escapeHtml, unescapeHtml } from '../src/lib/utils.js'
import './emote-rungs-globals.js'

const { firstPartialRedditUrl, firstPartialTweetUrl, firstPartialYtUrl, linkifyPartialLinks } = utils
Object.assign(globalThis, mods)
globalThis.escapeHtml = escapeHtml
globalThis.unescapeHtml = unescapeHtml
globalThis.cleanup = { setIntervalIfVisible: () => {}, persistInterval: () => {} }
globalThis.HS_MOD_C_HEX_RE = /^c!#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
globalThis.currentTab = 'chan-a'
globalThis.getCurrentChannel = () => 'chan-a'
globalThis.getLiveChannel = () => 'chan-a'
globalThis.linksEnabled = true
globalThis.getSetting = () => undefined
globalThis.t = (k) => k
globalThis.hsXButtonHtml = () => ''

const { bidiClosers } = await import('../src/multichat/bidi.js')
const { processEmotes } = await import('../src/multichat/emotes.js')
const room = new Map([['Zzz', { url: 'https://cdn.7tv.app/emote/z/1x.webp', source: '7tv', zeroWidth: false }]])
const draw = (text) => processEmotes(escapeHtml(text), 'chan-a', room, null, 0, true, null, null, 'twitch')
const hrefs = (html) => [...html.matchAll(/<a href="([^"]*)"/g)].map((m) => m[1])

const HONEST = [
  'مرحبا بالعالم، كيف حالك اليوم؟ 123 ok!',
  'שלום עולם, מה שלומך היום? 123 ok!',
  'สวัสดีชาวโลก วันนี้เป็นอย่างไรบ้าง',
  'नमस्ते दुनिया, आज आप कैसे हैं?',
  '日本語の文章です。元気ですか？ 한국어도 됩니다',
  'gg 🔥 👨‍👩‍👧 🇯🇵 👍🏽 plain english: (42)',
]

describe('a line in any script is drawn as the words that were sent', () => {
  for (const line of HONEST) {
    test(line.slice(0, 16), () => {
      // emoji get a picture wrapper; the words around them are untouched
      expect(draw(line).replace(/<\/?span[^>]*>/g, '')).toBe(escapeHtml(line))
    })
  }
})

describe('links', () => {
  for (const line of [
    'javascript:alert(1)',
    'data:text/html,x',
    'vbscript:x',
    'file:///etc/passwd',
    'ftp://x.example/a',
  ]) {
    test(`${line} is never a link`, () => expect(draw(line)).not.toContain('<a '))
  }
  test('a link says where it goes', () => {
    for (const url of [
      'https://heatsync.org@evil.example/x',
      'https://evil.example/"onmouseover="alert(1)',
      'https://a.example/x?y=1&z=2',
    ]) {
      const html = draw(`look ${url} ok`)
      expect(hrefs(html)).toHaveLength(1)
      const a = html.match(/<a ([^>]*)>(.*?)<\/a>/)
      expect([...a[1].matchAll(/([a-z-]+)="/g)].map((x) => x[1]).sort()).toEqual(['class', 'href', 'rel', 'target'])
      expect(a[2]).toBe(hrefs(html)[0])
    }
  })
  test('a word with a direction override in it is text, not a link', () => {
    for (const w of ['https://evil.example/‮gpj.exe', 'https://evil.example/⁧x', 'evil.example/‭x']) {
      expect(draw(`see ${w} end`)).not.toContain('<a ')
    }
    expect(draw('see https://evil.example/ok end')).toContain('<a ')
  })
})

describe('what a stranger leaves open on a direction override is closed, and a balanced line is left alone', () => {
  test('closers', () => {
    expect(bidiClosers('bob‮')).toBe('‬')
    expect(bidiClosers('bob⁧')).toBe('⁩')
    expect(bidiClosers('a‫b⁦c')).toBe('⁩‬')
    expect(bidiClosers('a‮b‬')).toBe('')
    expect(bidiClosers('a⁧b⁩')).toBe('')
    expect(bidiClosers('a‬⁩b')).toBe('')
    expect(bidiClosers('⁧‮x⁩')).toBe('')
    expect(bidiClosers('a‏b‎')).toBe('')
    expect(bidiClosers(undefined)).toBe('')
  })
  test('honest lines in other scripts get nothing', () => {
    for (const line of HONEST) expect(bidiClosers(line)).toBe('')
    expect(bidiClosers('‫مرحبا‬ hi')).toBe('')
  })
})

// the host-less and defanged passes (bare host, `site dot com`, r/sub, watch?v=, name/status/id) and the
// embeds built on them: a word holding a direction override is text on every pass, never a link, never a card
describe('a partial link with an override in its word', () => {
  const O = '\u202e'
  const I = '\u2067'
  const words = [
    `pasteboard.co/${O}gpj.exe`,
    `heatsync.org/${O}gpj.exe`,
    `heatsync.org${O}`,
    `example dot com/${I}x`,
    `example (dot) com/${I}x`,
    `r/pla${O}ce`,
    `r/sub/comments/abc123/x${O}`,
    `watch?v=dQw4w9WgXcQ${O}`,
    `x/status/1234567890123${O}`,
  ]
  test('is not linked by any pass', () => {
    for (const w of words) {
      const html = linkifyPartialLinks(escapeHtml(`go ${w} now`))
      expect(html, w).not.toContain('<a ')
    }
  })
  test('is not an embed', () => {
    for (const w of words) {
      const t = `go ${w} now`
      expect([firstPartialYtUrl(t), firstPartialRedditUrl(t), firstPartialTweetUrl(t)], w).toEqual(['', '', ''])
    }
  })
  test('honest lines and their plain neighbours keep theirs', () => {
    const honest = 'مرحبا שלום สวัสดี नमस्ते 😀 watch?v=dQw4w9WgXcQ r/place heatsync.org'
    const html = linkifyPartialLinks(escapeHtml(honest))
    expect((html.match(/<a /g) || []).length).toBe(3)
    expect(firstPartialYtUrl(honest)).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    const mixed = linkifyPartialLinks(escapeHtml(`r/place heatsync.org${O}x pasteboard.co${O} example.com`))
    expect(mixed.match(/<a href="([^"]*)"/g)).toEqual([
      '<a href="https://www.reddit.com/r/place"',
      '<a href="https://example.com"',
    ])
    expect(linkifyPartialLinks(escapeHtml('مرحبا بالعالم שלום עולם สวัสดีชาวโลก'))).toBe(
      'مرحبا بالعالم שלום עולם สวัสดีชาวโลก',
    )
  })
})
