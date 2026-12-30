/**
 * A link with a "#fragment" stays one whole link on every surface (live bug on the phone site: the underline
 * stopped at "#", "#executive" drew as a magenta tag and "-summary" was plain). Links are found first; the tag
 * pass skips a link's whole span, and a link-shaped word is never tagged even with the links setting off.
 * A real #tag outside a link stays a tag, on every row: chat lines, history, titles, whispers, the feed.
 * Same fixture in the desktop app (model/tagcard.rs) and the terminal (tui layout.rs).
 */

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import utils from '../src/lib/utils.js'
import { mainSource } from './main-src.js'

const { escapeHtml, linkifyPartialLinks, outsideTags } = utils
const METR = 'https://metr.org/blog/2026-12-01-some-post/#executive-summary'
const ROUTE = 'https://app.example.org/#/room/ab-cd.ef'
const DASH = 'https://example.org/a#sec-two.three'
const WORD_OF = { metr: METR, route: ROUTE, dash: DASH }

globalThis.escapeHtml = escapeHtml
globalThis.outsideTags = outsideTags

const MAIN = mainSource()
const head = MAIN.slice(MAIN.indexOf('const HASHTAG_LINK_HEAD'), MAIN.indexOf('// Magenta #hashtags in chat'))
const hl = MAIN.slice(
  MAIN.indexOf('function highlightHashtagsInHtml(html) {'),
  MAIN.indexOf('\n// Yellow >>id HeatSync thread'),
)
const ap = MAIN.slice(
  MAIN.indexOf('function appendTextWithHashtags(parent, text) {'),
  MAIN.indexOf('// Is the word of `s` that holds index'),
)
const win = new Window()
const doc = win.document
const mk = (links) =>
  new Function(
    'document',
    'linksEnabled',
    `${head}\n${hl}\n${ap}\nreturn { highlightHashtagsInHtml, appendTextWithHashtags, hashtagWordIsLink }`,
  )(doc, links)
const on = mk(true)
const off = mk(false)

const SOCIAL = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'social.js'), 'utf8')
const feedSrc = SOCIAL.slice(
  SOCIAL.indexOf('function renderFeedContent('),
  SOCIAL.indexOf('\nfunction formatRelativeTime'),
)
const feed = (links) =>
  new Function(
    'linksEnabled',
    'linkifyPartialLinks',
    'outsideTags',
    'escapeHtml',
    'formatText',
    'hsCurrentUsername',
    'hsNameParts',
    'emoteCache',
    'hashtagWordIsLink',
    `${feedSrc}\nreturn renderFeedContent`,
  )(
    links,
    linkifyPartialLinks,
    outsideTags,
    escapeHtml,
    (h) => h,
    'me',
    () => ({ cls: '', attrs: '', style: '', inner: '' }),
    new Map(),
    on.hashtagWordIsLink,
  )

const anchors = (html) => [...html.matchAll(/<a\s[^>]*>.*?<\/a>/gs)].map((m) => m[0])
const hrefOf = (a) => /href="([^"]*)"/.exec(a)?.[1]
const tagsIn = (html) => [...html.matchAll(/data-tag="([^"]+)"/g)].map((m) => m[1])
const nodes = (links, text) => {
  const host = doc.createElement('div')
  ;(links ? on : off).appendTextWithHashtags(host, text)
  return host
}

describe('a link with a fragment is one whole link', () => {
  test.each(Object.entries(WORD_OF))('a text node row (%s): title, history, search, pinned', (_n, url) => {
    const host = nodes(true, `read ${url} now`)
    const links = [...host.querySelectorAll('a.hs-mc-link')]
    expect(links).toHaveLength(1)
    expect(links[0].getAttribute('href')).toBe(url)
    expect(links[0].textContent).toBe(url)
    expect(host.querySelector('a.hs-hashtag')).toBeNull()
    expect(host.textContent).toBe(`read ${url} now`)
  })

  test('links off: the address stays whole plain text, still no tag in it', () => {
    const host = nodes(false, `read ${METR} now`)
    expect(host.querySelector('a')).toBeNull()
    expect(host.textContent).toBe(`read ${METR} now`)
  })

  test('a bare host/path with a fragment is whole too', () => {
    const host = nodes(true, 'see metr.org/blog/x#executive-summary ok')
    const a = host.querySelector('a.hs-mc-link')
    expect(a?.getAttribute('href')).toBe('https://metr.org/blog/x#executive-summary')
    expect(host.querySelector('a.hs-hashtag')).toBeNull()
  })

  test('a chat line already linked by the emote pass: the tag pass leaves its span alone', () => {
    for (const url of Object.values(WORD_OF)) {
      const html = `<a href="${url}" target="_blank" rel="noopener noreferrer" class="hs-mc-link hs-link">${url}</a>`
      expect(on.highlightHashtagsInHtml(`x ${html} y`)).toBe(`x ${html} y`)
    }
  })

  test('links off in a chat line (plain text address): no tag cut out of it', () => {
    for (const url of Object.values(WORD_OF)) {
      expect(off.highlightHashtagsInHtml(`read ${url} ok`)).toBe(`read ${url} ok`)
    }
  })

  test('a defanged link keeps its fragment: partial links run before the tags', () => {
    const html = linkifyPartialLinks('go heatsync (dot) org/a#frag-two ok')
    expect(on.highlightHashtagsInHtml(html)).toBe(html)
    expect(anchors(html)).toHaveLength(1)
    // a tag followed by a host-looking tail is a tag and plain text, not a link
    const t = linkifyPartialLinks('#rust.dev')
    expect(anchors(t)).toHaveLength(0)
  })

  test('the feed: a link with a fragment is one anchor, no tag or mention nested in it', () => {
    for (const url of [...Object.values(WORD_OF), 'https://x.com/@someone/status/1#top-bit']) {
      const html = feed(true)(`see ${url.replace(/&/g, '&amp;')} ok`)
      const a = anchors(html)
      expect(a).toHaveLength(1)
      expect(hrefOf(a[0])).toBe(url)
      expect(a[0]).not.toContain('hs-hashtag')
      expect(a[0]).not.toContain('hs-mention')
      expect(tagsIn(html)).toEqual([])
    }
  })

  test('the feed with links off: the address stays whole text', () => {
    const html = feed(false)(`see ${METR} ok`)
    expect(html).toBe(`see ${METR} ok`)
  })
})

describe('a real tag outside a link is still a tag', () => {
  test('text nodes: a plain tag and a title with a link and a tag', () => {
    const plain = nodes(true, 'so #Rust_2 (#ab) done#tag ok')
    expect([...plain.querySelectorAll('a.hs-hashtag')].map((a) => a.textContent)).toEqual(['#Rust_2', '#ab', '#tag'])
    const title = nodes(true, `new post ${METR} #metr #ai-safety`)
    expect([...title.querySelectorAll('a.hs-hashtag')].map((a) => a.textContent)).toEqual(['#metr', '#ai'])
    expect(title.querySelector('a.hs-mc-link')?.getAttribute('href')).toBe(METR)
    // the tag ends where the site's word edge does: a dash, a dot, an accent
    expect(title.textContent).toBe(`new post ${METR} #metr #ai-safety`)
  })

  test('html rows: tags beside a link', () => {
    const a = `<a href="${METR}" class="hs-mc-link hs-link">${METR}</a>`
    const out = on.highlightHashtagsInHtml(`#one ${a} (#two) #three-x`)
    expect(tagsIn(out)).toEqual(['one', 'two', 'three'])
    expect(anchors(out).filter((x) => x.includes('hs-mc-link'))).toEqual([a])
  })

  test('the feed: a tag beside a link', () => {
    const html = feed(true)(`#one ${METR} #two`)
    expect(tagsIn(html)).toEqual(['one', 'two'])
    expect(anchors(html).filter((x) => x.includes('hs-mc-link'))).toHaveLength(1)
  })

  test('a tag with a dash or a dot ends at the same edge as the site', () => {
    expect(tagsIn(on.highlightHashtagsInHtml('#executive-summary #ab.cd'))).toEqual(['executive', 'ab'])
  })
})

describe('linear time', () => {
  test('a long run of hashes and of link-shaped words stays fast', () => {
    const t0 = performance.now()
    on.highlightHashtagsInHtml(`${'#a'.repeat(5000)} ${'#ab/'.repeat(2000)} ${'x.y.z.'.repeat(2000)}#tag`)
    nodes(true, `${'#a'.repeat(5000)} ${'a.b/#c-d '.repeat(2000)}`)
    expect(performance.now() - t0).toBeLessThan(1500)
  })
})
