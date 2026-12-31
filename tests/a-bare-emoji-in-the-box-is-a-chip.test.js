/**
 * A bare emoji put in the box (the picker's emoji tab, the system emoji keyboard, a paste) is the chat row's chip,
 * so it draws at the emoji size (an emote's height) and not at the box's 15px (src/multichat/composer-emoji.js,
 * carved from the real source). A glyph glued to a letter stays text, as in a chat row; an ASCII key never gets here.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'composer-emoji.js'), 'utf8')
const build = () => {
  const win = new Window()
  const doc = win.document
  doc.body.innerHTML = '<div id="hs-mc-input" contenteditable="true"></div>'
  const box = doc.getElementById('hs-mc-input')
  const run = new Function('window', 'document', 'Node', 'UNICODE_EMOJI_RE', `${SRC}\nreturn hsChipRawEmoji`)(
    win,
    doc,
    win.Node,
    /^[\p{Extended_Pictographic}\p{Emoji_Presentation}️‍]+$/u,
  )
  // the caret after `text` typed into the box, as an input event leaves it
  const put = (text, data, at = text.length, pre = '') => {
    box.innerHTML = pre
    const t = doc.createTextNode(text)
    box.appendChild(t)
    const r = doc.createRange()
    r.setStart(t, at)
    r.collapse(true)
    const sel = win.getSelection()
    sel.removeAllRanges()
    sel.addRange(r)
    return run({ data, isComposing: false })
  }
  const shape = () =>
    [...box.childNodes]
      .map((n) => (n.nodeType === 3 ? JSON.stringify(n.textContent) : `<${n.className}>${n.textContent}`))
      .join(' ')
  const caret = () => {
    const r = win.getSelection().getRangeAt(0)
    return { text: r.startContainer.textContent, at: r.startOffset }
  }
  return { box, put, shape, caret, run, win }
}

describe('a bare emoji in the box is a chip', () => {
  test('the box draws that chip centred on the text as an emote chip is, so nothing in the line moves', () => {
    const css = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles', '11-input-composer.css'), 'utf8')
    expect(css).toMatch(
      /#hs-mc-input \.hs-mc-emoji \{\s*vertical-align: round\(nearest, calc\(var\(--hs-mc-base-size, 15px\) \* 0\.33 - 0\.33em\), 1px\);/,
    )
  })
  test('the picker tile: glyph and its space', () => {
    const { put, shape, caret } = build()
    expect(put('😀 ', '😀 ')).toBe(true)
    expect(shape()).toBe('<hs-mc-emoji>😀 " "')
    expect(caret()).toEqual({ text: ' ', at: 1 })
  })
  test('the emoji keyboard: glyph alone gains the space after it', () => {
    const { put, shape, caret, box } = build()
    expect(put('hello 😀', '😀')).toBe(true)
    expect(shape()).toBe('"hello " <hs-mc-emoji>😀 " "')
    expect(caret()).toEqual({ text: ' ', at: 1 })
    expect(box.querySelector('.hs-mc-emoji').getAttribute('contenteditable')).toBe('false')
  })
  test('one in the middle of a line leaves the rest and the caret where they were', () => {
    const { put, shape, caret } = build()
    expect(put('a 🎉 bcd', '🎉', 4)).toBe(true)
    expect(shape()).toBe('"a " <hs-mc-emoji>🎉 " bcd"')
    expect(caret()).toEqual({ text: ' bcd', at: 0 })
  })
  test('a pasted run of words turns each emoji word, ZWJ and skin-tone ones whole', () => {
    const { put, shape } = build()
    expect(put('hi 👨‍👩‍👧 yo 👍🏽 ', '👨‍👩‍👧 yo 👍🏽 ')).toBe(true)
    expect(shape()).toBe('"hi " <hs-mc-emoji>👨‍👩‍👧 " yo " <hs-mc-emoji>👍🏽 " "')
  })
  test('a glyph glued to a letter stays text, as it does in a chat row', () => {
    const { put, shape } = build()
    expect(put('hi😀', '😀')).toBe(false)
    expect(shape()).toBe('"hi😀"')
  })
  test('beside another chip it keeps a space between, so the pair is not fused', () => {
    const { put, shape } = build()
    expect(put('😀 ', '😀 ', 3, '<span class="hs-mc-emoji" contenteditable="false">🔥</span>')).toBe(true)
    expect(shape()).toBe('<hs-mc-emoji>🔥 " " <hs-mc-emoji>😀 " "')
  })
  test('an ASCII key, a composition and no data never touch the box', () => {
    const { put, shape, box, run } = build()
    expect(put('x 😀 y', 'y')).toBe(false)
    expect(shape()).toBe('"x 😀 y"')
    expect(run({ data: '😀', isComposing: true })).toBe(false)
    expect(run({ data: null })).toBe(false)
    expect(box.querySelector('.hs-mc-emoji')).toBeNull()
  })
  test('the wire text stays what was put in the box', () => {
    const { put, box } = build()
    put('go 😀', '😀')
    const wire = [...box.childNodes]
      .map((n) => n.textContent)
      .join('')
      .replace(/\s+/g, ' ')
      .trim()
    expect(wire).toBe('go 😀')
  })
  test('wired once: the input hook and the composition end, ahead of the :shortcode: pass', () => {
    const input = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
    expect(input).toContain('hsChipRawEmoji(_e)')
    expect(input).toContain("addEventListener('compositionend'")
    // a recalled or restored line goes through the same chip rule
    expect(input).toContain('hsEmojiWord(part)')
    expect(input.indexOf('hsChipRawEmoji(_e)')).toBeLessThan(input.indexOf('Live emoji conversion in contenteditable'))
    expect(readFileSync(join(import.meta.dir, '..', 'build.js'), 'utf8')).toContain("'composer-emoji.js'")
  })
})
