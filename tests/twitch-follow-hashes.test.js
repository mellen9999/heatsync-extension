import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The twitch follow / unfollow persisted-query hashes are seeded in two places in the extension
 * (the MAIN-world gql seed and twitch-api's fallback map) and read by a third party: the site's
 * sentinel drift canary asks gql.twitch.tv whether twitch still knows them (PersistedQueryNotFound
 * means twitch rotated one). The canary reads shared/twitch-follow-hashes.json, which the site
 * vendors byte for byte (heatsync scripts/sync-ext-copies.sh). This pins both seeds to that file,
 * so the probe can only ever ask about the hashes the extension really sends.
 */
const ROOT = join(import.meta.dir, '..')
const file = JSON.parse(readFileSync(join(ROOT, 'shared/twitch-follow-hashes.json'), 'utf8'))
const OPS = ['FollowButton_FollowUser', 'FollowButton_UnfollowUser']

const seeds = (src, op) => [...src.matchAll(new RegExp(`\\b${op}:\\s*'([0-9a-f]{64})'`, 'g'))].map((m) => m[1])

describe('shared/twitch-follow-hashes.json', () => {
  test('holds exactly the follow and unfollow hash, 64 hex each', () => {
    expect(Object.keys(file).sort()).toEqual([...OPS].sort())
    for (const op of OPS) expect(file[op]).toMatch(/^[0-9a-f]{64}$/)
  })

  for (const [where, path] of [
    ['the MAIN-world gql seed', 'src/content/early-inject-main.js'],
    ["twitch-api's fallback map", 'src/multichat/twitch-api.js'],
  ]) {
    test(`${where} sends the same hashes`, () => {
      const src = readFileSync(join(ROOT, path), 'utf8')
      for (const op of OPS) expect(seeds(src, op), `${op} in ${path}`).toEqual([file[op]])
    })
  }
})
