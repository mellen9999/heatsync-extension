import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import chrome from '../src/manifests/chrome.json' with { type: 'json' }
import firefox from '../src/manifests/firefox.json' with { type: 'json' }

// The side panel is an extension page, so its own CSP (not the host page's) decides which frames may load.
// frame-src once named only web.kick.com: a pressed youtube card made a 356x383 black frame with no error
// code (chrome: "Framing 'https://www.youtube.com/' violates ... frame-src"). Every frame the embed builders
// can make has to be named there, one host each, no wildcard. The hosts are read from the builders
// themselves, so a new provider that is not in the CSP fails here, not in somebody's side panel.

const src = readFileSync(new URL('../src/multichat/feed-embed.js', import.meta.url), 'utf8')

const frameSrc = (csp) =>
  new Set(
    csp
      .split(';')
      .map((p) => p.trim().split(/\s+/))
      .find((t) => t[0] === 'frame-src')
      ?.slice(1),
  )

// the address of every <iframe ...> a builder writes, and every provider origin the dock's player table names
const builderHosts = () => {
  const hosts = new Set()
  for (const tag of src.matchAll(/<iframe\b[^>]*>/g)) {
    const m = tag[0].match(/\ssrc="(https:\/\/[^/"?]+)/)
    if (m) hosts.add(m[1])
  }
  for (const m of src.matchAll(/\borigin: '(https:\/\/[^'/]+)'/g)) hosts.add(m[1])
  // youtube's frame is built by ytFrame from two named origins (the player's, and heatsync's page the panel uses)
  for (const m of src.matchAll(/^const YT_\w*ORIGIN = '(https:\/\/[^'/]+)'/gm)) hosts.add(m[1])
  return hosts
}

const csps = [
  ['chrome', chrome.content_security_policy.extension_pages],
  ['firefox', firefox.content_security_policy],
]

test('the builders name the hosts this test expects (a regex that reads nothing proves nothing)', () => {
  const hosts = builderHosts()
  for (const h of [
    'https://www.youtube.com',
    'https://player.twitch.tv',
    'https://clips.twitch.tv',
    'https://player.kick.com',
    'https://heatsync.org',
    'https://w.soundcloud.com',
  ])
    expect(hosts.has(h)).toBe(true)
})

for (const [name, csp] of csps) {
  test(`${name}: frame-src names every host an embed builder frames`, () => {
    const allowed = frameSrc(csp)
    const missing = [...builderHosts()].filter((h) => !allowed.has(h))
    expect(missing).toEqual([])
  })

  test(`${name}: frame-src is exact https hosts, no wildcard, no scheme-only source`, () => {
    for (const h of frameSrc(csp)) expect(h).toMatch(/^https:\/\/[a-z0-9.-]+$/)
    expect(frameSrc(csp).has('*')).toBe(false)
  })
}

test('chrome and firefox frame-src stay in parity', () => {
  expect([...frameSrc(chrome.content_security_policy.extension_pages)].sort()).toEqual(
    [...frameSrc(firefox.content_security_policy)].sort(),
  )
})
