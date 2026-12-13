// YouTube theatre with chat on the right: the player row left a black band under the video (YT's
// theatre min-height outranked our height) and the title row ran under the panel (laid out for the
// whole window, centred). Both are pinned here.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..', 'src', 'multichat')
const SRC = readFileSync(join(ROOT, 'youtube-host.js'), 'utf8')
const CSS = readFileSync(join(ROOT, 'styles', '17-platform-position.css'), 'utf8')

const fnSrc = (name) => {
  const start = SRC.indexOf(`function ${name}(`)
  return SRC.slice(start, SRC.indexOf('\n}\n', start) + 2)
}

function stand({ theater }) {
  const style = () => {
    const s = {
      removeProperty(p) {
        s[p === 'min-height' ? 'minHeight' : p] = ''
      },
      setProperty() {},
    }
    return s
  }
  const els = { '#full-bleed-container': { style: style() }, '#player-full-bleed-container': { style: style() } }
  const flexy = { hasAttribute: (a) => a === 'theater' && theater }
  const mp = { getBoundingClientRect: () => ({ height: 390, bottom: 446 }) }
  const doc = {
    body: { classList: { contains: () => false } },
    documentElement: { style: { removeProperty() {}, setProperty() {} } },
    querySelector: (sel) => els[sel] || null,
  }
  const hsQuery = (key) => (key === 'yt:watch-flexy-any' ? flexy : mp)
  const run = new Function(
    'document',
    'hsQuery',
    'chatPosition',
    `${fnSrc('_hsClearYtFullBleed')}${fnSrc('_hsSetYtBelowTop')}; return _hsSetYtBelowTop`,
  )(doc, hsQuery, 'right')
  return { run, els, flexy }
}

describe('youtube theatre, chat on the right', () => {
  test('the player row is the real player tall, min-height too (no black band under the video)', () => {
    const { run, els } = stand({ theater: true })
    run()
    for (const el of Object.values(els)) {
      expect(el.style.height).toBe('390px')
      expect(el.style.minHeight).toBe('390px')
    }
  })

  test('leaving theatre hands both back to youtube', () => {
    const s = stand({ theater: true })
    s.run()
    const out = stand({ theater: false })
    out.els['#full-bleed-container'].style = s.els['#full-bleed-container'].style
    out.run()
    expect(out.els['#full-bleed-container'].style.height).toBe('')
    expect(out.els['#full-bleed-container'].style.minHeight).toBe('')
  })

  test('the title row starts at the left and ends where the panel begins, gated like every player rule', () => {
    const gate = 'body:not(.hs-player-safe).hs-platform-yt:not(.hs-offline).hs-chat-right ytd-watch-flexy[theater]'
    expect(CSS).toContain(`${gate} #columns {\n      justify-content: flex-start !important;`)
    const primary = CSS.slice(CSS.indexOf(`${gate} #primary {`))
    expect(primary.slice(0, primary.indexOf('}'))).toContain('max-width: calc(100% - var(--hs-chat-w, 340px)')
  })
})
