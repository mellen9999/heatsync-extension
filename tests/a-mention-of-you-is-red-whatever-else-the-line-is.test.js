/**
 * A line that names you is the red for-you row, even when it is also one of the said lines that carry a fill
 * of their own. The row's class came from one ternary, and twitch's highlighted message, a redeem and a super
 * chat sat above the mention branch, so a line that was both was teal or navy and the mention never showed.
 * The kind still shows: its label line (highlight / redeem) and the super chat's amount chip are separate spans.
 *
 * The class chain and rowFill are carved from source and run for real. Native twitch / kick chat (overlay off)
 * paints the same red on the row the extension marks `hs-mentioned`.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const MSGS = readFileSync(new URL('../src/multichat/main-messages.js', import.meta.url), 'utf8')
const FILL = readFileSync(new URL('../src/multichat/fill-family.js', import.meta.url), 'utf8')
const BUTTON = readFileSync(new URL('../src/content/heatsync-button.js', import.meta.url), 'utf8')
const CONTENT = readFileSync(new URL('../src/content/content.js', import.meta.url), 'utf8')

const rowFill = (() => {
  const from = FILL.indexOf('const NAVY_NOTICES')
  const src = FILL.slice(from, FILL.indexOf('\n}', FILL.indexOf('function rowFill(')) + 2)
  return new Function(`${src}\nreturn rowFill`)()
})()

// the real class chain, fed the same names it reads in main-messages.js
const rowClass = (() => {
  const from = MSGS.indexOf('  const rowCls =')
  const to = MSGS.indexOf('  const channelSpan')
  if (from < 0 || to < 0) throw new Error('class chain not found')
  const src = FILL.slice(
    FILL.indexOf('const HIGHLIGHT_KINDS'),
    FILL.indexOf('\n', FILL.indexOf('const HIGHLIGHT_KINDS')),
  )
  return new Function(
    'm',
    'tabId',
    'isMention',
    'noticeKind',
    `${src}\nconst isKicksEvent = false, isMembership = false, isSuperChat = !!m.superChat\n${MSGS.slice(from, to)}\nreturn cls`,
  )
})()
const fillOf = (cls) => rowFill({ className: cls, classList: { contains: (c) => cls.split(' ').includes(c) } })
const draw = (m, pinged) => rowClass(m, 'live', () => pinged, '')

describe('a mention of you wins the row', () => {
  for (const [name, flag] of [
    ['a twitch highlighted message', { isHighlighted: true }],
    ['a points redeem', { redeemed: true }],
    ['a super chat', { superChat: true }],
  ]) {
    test(`${name} that names you is red`, () => {
      expect(fillOf(draw({ type: 'chat', ...flag }, true))).toBe('red')
    })
    test(`${name} that does not name you keeps its own fill`, () => {
      expect(fillOf(draw({ type: 'chat', ...flag }, false))).not.toBe('red')
      expect(fillOf(draw({ type: 'chat', ...flag }, false))).not.toBe('')
    })
  }
  test('a plain line that names you is red, one that does not has no fill', () => {
    expect(fillOf(draw({ type: 'chat' }, true))).toBe('red')
    expect(fillOf(draw({ type: 'chat' }, false))).toBe('')
  })
  test('a notice never turns into a mention row', () => {
    expect(draw({ type: 'usernotice' }, true)).not.toContain('hs-row-mention')
  })
  test('the kind still says what it is: the label spans stay', () => {
    expect(MSGS).toContain('hs-mc-redeem-label')
    expect(MSGS).toContain('hs-mc-highlight-label')
  })
})

describe('native twitch / kick chat', () => {
  test('the line the extension marks mentioned wears the for-you red, not black', () => {
    const rules = [...BUTTON.matchAll(/rules\.push\('([^']*hs-mentioned[^']*)'\)/g)].map((m) => m[1])
    const fills = rules.filter((r) =>
      /^\.(?:chat-line__message\.hs-mentioned|hs-mentioned\.chat-line__message|hs-mentioned) \{ background-color:/.test(
        r,
      ),
    )
    expect(fills).toHaveLength(3)
    for (const r of fills) expect(r).toContain('var(--brand-fill-red)')
  })
  test('a highlight-rule match does not repaint a mentioned line black (more specific, so it wins)', () => {
    expect(CONTENT).toMatch(
      /\.hs-keyword-match\.hs-mentioned\s*\{\s*background-color: var\(--brand-fill-red\) !important/,
    )
  })
})
