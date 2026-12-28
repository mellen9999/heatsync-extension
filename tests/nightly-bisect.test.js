// the red-night trace finds the first bad commit in a few probes: the search itself, with a stand-in probe
import { describe, expect, test } from 'bun:test'
import { bisect } from '../scripts/nightly/bisect.ts'

const shas = (n) => Array.from({ length: n }, (_, i) => `c${i}`)
/** a probe that answers bad from `first` on, and counts its calls */
const probeFrom = (list, first, skip = []) => {
  const calls = []
  const probe = async (sha) => {
    calls.push(sha)
    if (skip.includes(sha)) return 'skip'
    return list.indexOf(sha) >= list.indexOf(first) ? 'bad' : 'good'
  }
  return { probe, calls }
}

describe('bisect', () => {
  test('finds the first bad commit of 30 in at most 6 probes, whichever it is', async () => {
    const list = shas(30)
    for (const first of list) {
      const { probe, calls } = probeFrom(list, first)
      const found = await bisect(list, probe, 6)
      expect(found.first, first).toBe(first)
      expect(calls.length, first).toBeLessThanOrEqual(5)
    }
  })

  test('one commit in the range needs no probe: it is the one', async () => {
    const { probe, calls } = probeFrom(['a'], 'a')
    const found = await bisect(['a'], probe)
    expect(found.first).toBe('a')
    expect(calls).toEqual([])
  })

  test('the cap stops it with the commits that are still suspects', async () => {
    const list = shas(64)
    const { probe, calls } = probeFrom(list, 'c40')
    const found = await bisect(list, probe, 3)
    expect(calls.length).toBe(3)
    expect(found.open).toBe(true)
    expect(found.first).toBe(null)
    expect(found.suspects).toContain('c40')
    expect(found.suspects.length).toBeLessThan(10)
  })

  test('a commit that will not build is stepped around, not counted as an answer', async () => {
    const list = shas(9)
    const { probe } = probeFrom(list, 'c6', ['c3'])
    const found = await bisect(list, probe, 6)
    expect(found.first).toBe('c6')
    expect(found.probes.find((p) => p.sha === 'c3')?.answer).toBe('skip')
  })

  test('when every commit in the stretch will not build it says where it stopped', async () => {
    const list = shas(4)
    const { probe } = probeFrom(list, 'c3', ['c0', 'c1', 'c2'])
    const found = await bisect(list, probe, 6)
    expect(found.first).toBe(null)
    expect(found.open).toBe(true)
    expect(found.suspects).toEqual(['c0', 'c1', 'c2', 'c3'])
  })
})
