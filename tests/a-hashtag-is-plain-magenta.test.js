/**
 * A #tag in a chat line is the site's rule and look, on every row: found by
 * /#([a-zA-Z][a-zA-Z0-9_]{1,29})\b/ (client/utils/chat-content-pipeline.js, parseLiveHashtags),
 * drawn in plain magenta (ANSI 5, #ff00ff): no underline, no fill, no bold. Only the pointer on it
 * reverses it. A tag inside a link or an emote's picture is left alone.
 * The cases are the same as core/src/hashtag.rs in the terminal app and the desktop app's tagcard tests.
 */

import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { escapeHtml, outsideTags } from '../src/lib/utils.js'
import { mainSource } from './main-src.js'

globalThis.escapeHtml = escapeHtml
globalThis.outsideTags = outsideTags

const MAIN_SRC = mainSource()
const helper = MAIN_SRC.slice(
  MAIN_SRC.indexOf('const HASHTAG_LINK_HEAD'),
  MAIN_SRC.indexOf('// Magenta #hashtags in chat'),
)
const start = MAIN_SRC.indexOf('function highlightHashtagsInHtml(html) {')
const fnSrc = MAIN_SRC.slice(start, MAIN_SRC.indexOf('\n// Yellow >>id HeatSync thread', start))
const { highlightHashtagsInHtml } = new Function(
  `${helper}\nfunction highlightHashtagsInHtml(html) {${fnSrc.slice(fnSrc.indexOf('{') + 1)}\nreturn { highlightHashtagsInHtml }`,
)()

const tagsOf = (text) => [...highlightHashtagsInHtml(text).matchAll(/data-tag="([^"]+)"/g)].map((m) => m[1])

describe('what counts as a #tag', () => {
  test('a hash, a letter, then up to 29 letters, digits or underscores', () => {
    expect(tagsOf('go #fo_one and #Rust_2 now')).toEqual(['fo_one', 'Rust_2'])
    expect(tagsOf('#ab. #ab, (#ab) #ab!')).toEqual(['ab', 'ab', 'ab', 'ab'])
    expect(tagsOf('end#tag mid#tag')).toEqual(['tag', 'tag'])
    expect(tagsOf('##tag')).toEqual(['tag'])
    expect(tagsOf('#a#bc')).toEqual(['bc'])
  })

  test('too short, a digit or underscore first, a lone hash: no tag', () => {
    expect(tagsOf('#a #1abc #_ab # ##')).toEqual([])
  })

  test('30 in all is a tag, 31 is none', () => {
    expect(tagsOf(`#${'x'.repeat(30)}`)).toHaveLength(1)
    expect(tagsOf(`#${'x'.repeat(31)}`)).toEqual([])
  })

  test('an accent ends a tag, it does not void it', () => {
    expect(tagsOf('#tagé #naïve')).toEqual(['tag', 'na'])
  })

  test('no cap on how many', () => {
    expect(tagsOf('#tag '.repeat(20))).toHaveLength(20)
  })

  test('an emote picture and a link keep their own hash', () => {
    const img = '<img class="hs-emote" src="https://x.test/e.webp" alt="#kappa" title="#kappa">'
    expect(highlightHashtagsInHtml(img)).toBe(img)
    const link = '<a href="https://x.test/a#frag" class="hs-mc-link">https://x.test/a#frag</a>'
    expect(highlightHashtagsInHtml(link)).toBe(link)
  })
})

const stylesDir = join(import.meta.dir, '..', 'src', 'multichat', 'styles')
const css = readdirSync(stylesDir)
  .filter((f) => f.endsWith('.css'))
  .map((f) => readFileSync(join(stylesDir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''))
  .join('\n')
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }))

describe('how a #tag looks', () => {
  test('the base rule is the thread magenta with no underline, and that token is #ff00ff', () => {
    const base = rules.find((r) => r.sel === '.hs-hashtag')
    expect(base?.body).toMatch(/color:\s*var\(--hs-thread\)/)
    expect(base?.body).toMatch(/text-decoration:\s*none/)
    expect(css).toMatch(/--hs-thread:\s*var\(--hs-magenta\)/)
    expect(css).toMatch(/--hs-magenta:\s*var\(--brand-magenta\)/)
    expect(css).toMatch(/--brand-magenta:\s*#ff00ff/i)
  })

  test('no rule gives a tag an underline, a bold or a fill (the pointer on it reverses it)', () => {
    for (const r of rules) {
      if (!/hs-hashtag/.test(r.sel.replaceAll(':not(.hs-hashtag)', '')) || /:hover/.test(r.sel)) continue
      // the one fill a tag may have: the black cutout on a filled row, as a name has (a went-live title's tag)
      if (r.sel === '.hs-mc-stream-event.hs-filled .hs-evt-title .hs-hashtag') continue
      expect(r.body).not.toMatch(/text-decoration:\s*underline|font-weight:\s*(bold|[6-9]00)|background/)
    }
  })

  test('the whisper rows underline their links, never a tag', () => {
    for (const r of rules) {
      if (!/whisper-(words|text) a\b/.test(r.sel)) continue
      expect(r.sel).toContain(':not(.hs-hashtag)')
    }
  })
})
