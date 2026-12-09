import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { encodeTicket, stripWireMarks } from '../src/lib/emote-ticket.js'

/**
 * "copy message" and "quote" read a row's text by walking what follows the name. Row furniture (mod bar, stack collapse) sits there too and must stay out of the copy. The walker runs for real on a row built the way the renderer does.
 */
const INPUT = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
const s = INPUT.indexOf('const MC_ROW_FURNITURE =')
const { _extractMcMsgText } = new Function(
  'stripWireMarks',
  `${INPUT.slice(s, INPUT.indexOf('\nfunction _prefillMcInput(text) {', s))}\nreturn { _extractMcMsgText }`,
)(stripWireMarks)

function row(build) {
  const doc = new Window().document
  const el = (tag, cls, text) => {
    const n = doc.createElement(tag)
    if (cls) n.className = cls
    if (text != null) n.textContent = text
    return n
  }
  const msg = el('div', 'hs-mc-msg')
  msg.append(el('span', 'hs-mc-time', '12:01'), el('span', 'hs-mc-badge', 'M'), el('a', 'hs-mc-user', 'alice'))
  build(msg, el, doc)
  doc.body.appendChild(msg)
  return msg
}

test('emotes copy as their names, in place, and row furniture stays out', () => {
  const msg = row((m, el, doc) => {
    const text = el('span', 'hs-mc-text')
    const emote = doc.createElement('img')
    emote.alt = 'Kappa'
    text.append(emote, ' nice one ')
    m.append(': ', text, el('span', 'hs-mod-toolbar', 'ban'), el('button', 'hs-mc-stack-collapse', '-'))
  })
  expect(_extractMcMsgText(msg)).toBe('Kappa nice one')
})

test('a line that still carries its emote ticket and the dup-bypass char copies clean', () => {
  const msg = row((m, el) => m.append(': ', el('span', 'hs-mc-text', `hello there${encodeTicket(12345)} \u{E0000}`)))
  const out = _extractMcMsgText(msg)
  expect(out).toBe('hello there')
  expect([...out].every((c) => c.codePointAt(0) < 0xe0000)).toBe(true)
})

test('the hover buttons never end up in a copied line, name link or not', () => {
  const msg = row((m, el) =>
    m.append(
      ': ',
      el('span', 'hs-mc-text', 'gg'),
      el('button', 'hs-mc-hover-copy', '⧉'),
      el('button', 'hs-mc-hover-reply', '↪︎'),
    ),
  )
  expect(_extractMcMsgText(msg)).toBe('gg')
  const doc = new Window().document
  const bare = doc.createElement('div')
  bare.className = 'hs-mc-msg'
  bare.innerHTML = '<span class="x">sub gift</span><button class="hs-mc-hover-copy">⧉</button>'
  expect(_extractMcMsgText(bare)).toBe('sub gift')
})

test('the name, channel tag and plus mark stay out, even with the name inside a filled-row wrapper', () => {
  const doc = new Window().document
  const msg = doc.createElement('div')
  msg.className = 'hs-mc-msg'
  msg.innerHTML =
    '<span class="hs-mc-time">12:01</span><span class="hs-mc-badge">M</span><span class="hs-name-cut"><a class="hs-mc-user">alice</a></span><span class="hs-plus">+</span><span class="hs-mc-channel">forsen</span>: <span class="hs-mc-text">gg <img alt="Kappa"> wp</span>'
  expect(_extractMcMsgText(msg)).toBe('gg Kappa wp')
})

test('a stack copies as its words in order, with no name', () => {
  const doc = new Window().document
  const msg = doc.createElement('div')
  msg.className = 'hs-mc-msg'
  msg.innerHTML =
    '<a class="hs-mc-user">bob</a>: <span class="hs-mc-text"><span class="hs-mc-emote-wrapper"><img alt="base"><img alt="over1"><img alt="over2"><button class="hs-mc-stack-collapse">x</button></span> hi</span>'
  expect(_extractMcMsgText(msg)).toBe('base over1 over2 hi')
})

test('what sits after the body (a media tag, reactions, a sticker) is not the words', () => {
  const doc = new Window().document
  const msg = doc.createElement('div')
  msg.className = 'hs-mc-msg'
  msg.innerHTML =
    '<a class="hs-mc-user">bob</a>: <span class="hs-feed-body">a post</span> <span class="hs-feed-media-tag">[img]</span><span class="hs-feed-reactions">+1 3</span>'
  expect(_extractMcMsgText(msg)).toBe('a post')
})
