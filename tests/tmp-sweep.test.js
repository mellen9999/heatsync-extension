// the stale-dir sweep runs on the first mkTmp of every test and render run, against the shared /tmp
import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sweepStale } from '../scripts/lib/tmp'

const HOUR = 3600_000
const roots = []
const root = () => {
  const d = mkdtempSync(join(tmpdir(), 'sweep-root-'))
  roots.push(d)
  return d
}
const aged = (p, from, hours) => utimesSync(p, new Date(from - hours * HOUR), new Date(from - hours * HOUR))

afterEach(() => {
  setSystemTime()
  for (const d of roots.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('the stale temp sweep', () => {
  test('a run with the date set ahead removes only what the disk says is old', () => {
    const r = root()
    mkdirSync(join(r, 'hs-live'))
    mkdirSync(join(r, 'hs-old'))
    const real = lstatSync(join(r, 'hs-live')).mtimeMs
    aged(join(r, 'hs-old'), real, 5)
    setSystemTime(new Date(real + 12 * 24 * HOUR))
    expect(sweepStale(r)).toEqual(['hs-old'])
    expect(readdirSync(r)).toEqual(['hs-live'])
  })

  test("the site's rig state is never swept, however long it sits", () => {
    const r = root()
    const rig = join(r, 'hs-e2e-main')
    const profile = join(r, 'hs-e2e-prof-abc')
    mkdirSync(rig)
    mkdirSync(profile)
    writeFileSync(join(rig, 'ports'), '4100 4101 4200\n')
    const real = lstatSync(profile).mtimeMs
    for (const p of [join(rig, 'ports'), rig, profile]) aged(p, real, 9)
    expect(sweepStale(r)).toEqual(['hs-e2e-prof-abc'])
    expect(existsSync(join(rig, 'ports'))).toBe(true)
  })
})
