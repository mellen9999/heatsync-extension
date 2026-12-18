import { expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { SLASH_REGISTRY } from '../src/multichat/slash-registry.js'

// here /follow also follows on twitch and kick (where the browser is logged in), so the help line says so;
// the site's line (descWeb) says follow on heatsync only, because the site does that and nothing else.
const root = join(import.meta.dir, '..')

test('the follow lines say mirrored, and the site has its own', () => {
  for (const cmd of ['follow', 'unfollow']) {
    const row = SLASH_REGISTRY.find((c) => c.cmd === cmd)
    expect(row.desc).toBe(`${cmd} on heatsync, mirrored to twitch and kick`)
    expect(row.descWeb).toBe(`${cmd} on heatsync`)
  }
})

test('it is true: the toggle the command runs hands the follow on to twitch and kick', () => {
  const pc = readFileSync(join(root, 'src', 'multichat', 'profile-card.js'), 'utf8')
  const body = pc.slice(pc.indexOf('async function pcToggleFollow'), pc.indexOf('async function pcToggleFollow') + 6000)
  expect(body).toContain('propagateFollow(targetFollowing')
  const input = readFileSync(join(root, 'src', 'multichat', 'input.js'), 'utf8')
  expect(input).toContain('await pcToggleFollow(id, u, yf)')
})

test('every language says it in its own words, not the english', () => {
  const dir = join(root, 'src', '_locales')
  const en = JSON.parse(readFileSync(join(dir, 'en', 'messages.json'), 'utf8'))
  for (const code of readdirSync(dir)) {
    const m = JSON.parse(readFileSync(join(dir, code, 'messages.json'), 'utf8'))
    for (const k of ['slash_desc_follow', 'slash_desc_unfollow']) {
      expect(m[k].message, `${code} ${k}`).toContain('heatsync')
      expect(m[k].message, `${code} ${k}`).toContain('twitch')
      expect(m[k].message, `${code} ${k}`).toContain('kick')
      if (code !== 'en') expect(m[k].message, `${code} ${k}`).not.toBe(en[k].message)
    }
  }
})
