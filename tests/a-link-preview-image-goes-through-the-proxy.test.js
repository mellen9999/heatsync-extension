/**
 * The link-preview tooltip never loads a chat sender's og:image straight from the viewer's browser.
 * An image on a host the extension does not already trust is routed through heatsync's image proxy (so that host
 * never sees the viewer's ip); a non-https or unparseable image is dropped.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const TIPS = read('src', 'multichat', 'tooltips.js')
const EMBED = read('src', 'multichat', 'feed-embed.js')
const cut = (src, start, end) => {
  const s = src.indexOf(start)
  if (s === -1) throw new Error(`marker not found: ${start}`)
  return src.slice(s, src.indexOf(end, s))
}
const direct = cut(EMBED, 'const HS_IMG_DIRECT_HOSTS = ', '\nfunction hsProxyImg(')
const proxy = cut(EMBED, 'function hsProxyImg(', '\nfunction ytEmbed(')
const render = `${cut(TIPS, 'function renderLinkPreview(', '\n}\n')}\n}\n`

function renderWith(data) {
  const win = new Window()
  const doc = win.document
  const tip = doc.createElement('div')
  const fn = new Function(
    'document',
    'positionTooltipAtElement',
    `let _linkTargetEl = null\n${direct}\n${proxy}\n${render}\nreturn renderLinkPreview`,
  )(doc, () => {})
  fn(tip, data, 'https://example.test/page')
  return [...tip.querySelectorAll('img')].map((i) => i.getAttribute('src'))
}

describe('link preview image', () => {
  test('an unknown host goes through the heatsync image proxy', () => {
    const srcs = renderWith({ title: 't', image: 'https://tracker.example.test/pixel.png?u=1' })
    expect(srcs).toEqual([
      `https://heatsync.org/api/img?url=${encodeURIComponent('https://tracker.example.test/pixel.png?u=1')}`,
    ])
  })
  test('a plain-http image is proxied too, never loaded from the host', () => {
    const srcs = renderWith({ title: 't', image: 'http://tracker.example.test/a.png' })
    expect(srcs).toHaveLength(1)
    expect(srcs[0].startsWith('https://heatsync.org/api/img?url=')).toBe(true)
  })
  test('a trusted cdn image is served directly', () => {
    expect(renderWith({ title: 't', image: 'https://cdn.7tv.app/emote/x/1x.webp' })).toEqual([
      'https://cdn.7tv.app/emote/x/1x.webp',
    ])
  })
  test('a non-web or garbage image is dropped', () => {
    expect(renderWith({ title: 't', image: 'data:image/png;base64,AAAA' })).toEqual([])
    expect(renderWith({ title: 't', image: 'javascript:void(0)' })).toEqual([])
    expect(renderWith({ title: 't', image: 'https://' })).toEqual([])
  })
})
