/**
 * A tab drawn again from its cached rows is trimmed down to the lines the buffer holds. The youtube not-live row and the
 * docked player are children of the list that are not lines: counted as lines, the trim cut the oldest line off the
 * top on every switch back (firefox spec: render-zebra-rows-firefox.ts, "keeps every line").
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const live = readFileSync(new URL('../src/multichat/main-live.js', import.meta.url), 'utf8')

test('the restored-tab trim leaves room for the rows that are not lines', () => {
  const i = live.indexOf('const notLines = ')
  expect(i).toBeGreaterThan(-1)
  const body = live.slice(i, i + 400)
  expect(body).toMatch(/\.hs-mc-empty, :scope > #hs-mc-embed-player/)
  expect(body).toMatch(/trimMessagesEl\(msgsEl, toRender\.length \+ notLines\)/)
  expect(live).not.toMatch(/trimMessagesEl\(msgsEl, toRender\.length\)/)
})
