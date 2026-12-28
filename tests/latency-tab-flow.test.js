// the tab-open / tab-close rig must not hang its counts on a fixed pause: kick tab-close read "layout 8 > 7" on
// two nights (12-28 02:18Z and 05:15Z) that also had "3/5 failed: result never drew" on kick's tab-open, and
// layout 5 on the nights where all five opened. The rig now waits for the tab menu's remove item, clears a tab an
// earlier repetition left behind (it would refuse the next add as a duplicate), and says what the panel showed
// when an add never opened its tab
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = readFileSync(join(import.meta.dir, '..', 'scripts/lib/latency-actions.ts'), 'utf8')

test('the remove item is waited for, in both the open and the close action', () => {
  expect(src).toContain('async function removeItem(c: Ctx)')
  const uses = src.match(/await removeItem\(c\)/g) || []
  expect(uses.length).toBe(2) // removeNewTab and tab-close
  expect(src).not.toMatch(/await sleep\(250\)\n\s+const item = await pointByText/)
})

test('a tab left by an earlier repetition is removed before the next add', () => {
  const fn = src.slice(src.indexOf('async function typeNewChannel'), src.indexOf('/** the tab menu'))
  expect(fn).toContain('await removeNewTab(c)')
  expect(fn.indexOf('removeNewTab')).toBeLessThan(fn.indexOf("tab('add')"))
})

test('an add that never opened its tab says what the panel showed', () => {
  expect(src).toContain('async function addState(c: Ctx)')
  expect(src).toContain('s = fail(`${s.err}: ${await addState(c)}`)')
})

test('an add form that never opened says where the + tab was and what sat on top of it', () => {
  expect(src).toContain('async function addTabState(c: Ctx)')
  expect(src).toContain('the add form did not open (')
  expect(src).toContain('elementFromPoint')
})

test('a remove that did not take is said, and its menu closed so it cannot sit over the + tab', () => {
  expect(src).toContain('the last remove did not take')
  const fn = src.slice(src.indexOf('async function removeNewTab'), src.indexOf('/** where the + tab is'))
  expect(fn).toContain("await c.d.press('Escape')")
})
