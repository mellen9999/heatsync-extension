/**
 * A filled row (the red for-you row, an event, a rule) writes its words white, but a name in them keeps its colour
 * and paint on the black cutout the sender's name sits on, as the terminal draws it (white on the dim fill read as
 * no name at all). hsCutMentions wraps each @mention / bare-name anchor of the row's html in .hs-name-cut, which the
 * shared contrast rule exempts; the kept html is never changed.
 */
import { expect, test } from 'bun:test'
import { mainSource } from './main-src.js'

const SRC = mainSource()
const start = SRC.indexOf('function hsCutMentions(')
const hsCutMentions = new Function(`${SRC.slice(start, SRC.indexOf('\n}\n', start) + 2)}\nreturn hsCutMentions`)()

const a = (name, inner = name) =>
  `<a href="https://heatsync.org/user/${name}" class="hs-mc-user hs-mc-mention hs-mention" data-username="${name}" style="color:#ff0000">${inner}</a>`

test('a name in the words is wrapped, with its paint markup inside', () => {
  const painted = '<span class="hs-name">wol</span><span class="hs-name">lip</span>'
  const out = hsCutMentions(`hey ${a('wollip', painted)}, hi`)
  expect(out).toBe(`hey <span class="hs-name-cut">${a('wollip', painted)}</span>, hi`)
})

test('every name is wrapped on its own, and the words between stay outside', () => {
  const out = hsCutMentions(`${a('one')} and ${a('two')}`)
  expect(out).toBe(`<span class="hs-name-cut">${a('one')}</span> and <span class="hs-name-cut">${a('two')}</span>`)
})

test('plain words, links and tags are left exactly as they were', () => {
  for (const html of [
    'no names here',
    '<a href="https://example.com/x" class="hs-mc-link hs-link">example.com/x</a>',
    '<a href="https://heatsync.org/feed/tags/x" class="hs-hashtag">#x</a>',
  ])
    expect(hsCutMentions(html)).toBe(html)
})
