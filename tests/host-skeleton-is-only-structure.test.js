/**
 * The committed record of each host's page (tests/fixtures/host/<host>.skeleton.json, written by
 * scripts/canary/snapshot.ts) is structure only: a node's tag, id, class tokens, computed position /
 * pointer-events / visibility, box and its parent. No text, no urls, no names, no attribute values
 * beyond id and class: the repo is public and the page is somebody's channel.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { format } from '../scripts/canary/landmarks.ts'

const DIR = join(import.meta.dir, 'fixtures', 'host')
const files = readdirSync(DIR).filter((f) => f.endsWith('.skeleton.json'))
// the hand-made shapes of 12-17 are held to the same rule
const broken = readdirSync(join(DIR, 'broken')).map((f) => join('broken', f))
const KEYS = ['box', 'cls', 'hit', 'i', 'id', 'parent', 'pe', 'pos', 'tag', 'vis']

test('a skeleton is committed for every host', () => {
  expect(files.sort()).toEqual(['kick.skeleton.json', 'twitch.skeleton.json', 'youtube.skeleton.json'])
})

for (const f of [...files, ...broken]) {
  const raw = readFileSync(join(DIR, f), 'utf8')
  const sk = JSON.parse(raw)

  test(`${f}: nodes carry structure and nothing else`, () => {
    for (const n of sk.nodes) {
      expect(Object.keys(n).sort()).toEqual(KEYS)
      expect(n.box).toHaveLength(4)
      expect(n.id.length).toBeLessThan(60)
      expect(n.id).not.toMatch(/^[0-9a-f]{16,}$/i)
    }
  })

  test(`${f}: no address, no handle, no text in it`, () => {
    expect(raw).not.toMatch(/https?:|www\.|@[a-z]/i)
  })

  test(`${f}: parents come before their children and the date is a day`, () => {
    sk.nodes.forEach((n, k) => {
      expect(n.i).toBe(k)
      if (n.parent !== null) expect(n.parent).toBeLessThan(k)
    })
    expect(sk.taken).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  test(`${f}: written the way the snapshot writes it`, () => {
    expect(format(sk)).toBe(raw)
  })
}
