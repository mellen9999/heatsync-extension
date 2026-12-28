// s24's second block check: a name nobody blocked is never asked about (nightly 12-26 and 12-28 counted
// "tab A shows 0/10 HaHaa blocked" on a name tab B had no row to right-click)
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { secondBlockFails } from '../scripts/e2e/native-block.ts'

const base = { X: 'POLICE', Y2: 'HaHaa', stored: ['POLICE'], aX: { n: 26, blocked: 26 }, bX: { n: 0, blocked: 0 } }

test('the 12-28 night: no second block happened, the second name is unblocked, and that is no finding', () => {
  expect(secondBlockFails({ ...base, noSecond: true, aY: { n: 10, blocked: 0 } })).toEqual([])
})

test('the second block did happen and tab A still shows the name unblocked: a finding', () => {
  const fails = secondBlockFails({ ...base, noSecond: false, stored: ['POLICE', 'HaHaa'], aY: { n: 10, blocked: 0 } })
  expect(fails).toEqual(['tab A shows 0/10 "HaHaa" blocked'])
})

test('the first name lost in storage or on a tab is a finding either way', () => {
  expect(secondBlockFails({ ...base, noSecond: true, stored: [], aY: { n: 0, blocked: 0 } })[0]).toContain(
    'storage holds []',
  )
  expect(secondBlockFails({ ...base, noSecond: true, aX: { n: 26, blocked: 20 }, aY: { n: 0, blocked: 0 } })).toEqual([
    'tab A lost "POLICE": 20/26',
  ])
  expect(secondBlockFails({ ...base, noSecond: true, bX: { n: 4, blocked: 1 }, aY: { n: 0, blocked: 0 } })).toEqual([
    'tab B lost "POLICE": 1/4',
  ])
})

test('a second block that never reached storage is a finding', () => {
  expect(secondBlockFails({ ...base, noSecond: false, aY: { n: 0, blocked: 0 } })[0]).toContain(
    'storage holds ["POLICE"]',
  )
})

test('s24 judges the second block through the one function', () => {
  expect(readFileSync(join(import.meta.dir, '..', 'scripts/e2e/s24-native.ts'), 'utf8')).toContain(
    'secondBlockFails({ stored: stored2',
  )
})
