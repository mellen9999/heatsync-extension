import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bgSource } from './bg-src.js'

/**
 * Kick dropped its XSRF-TOKEN cookie; the session_token cookie (the Bearer) is
 * the login. Every gate asks readKickSession().signedIn, and the XSRF header
 * rides only when the cookie does. Values are never read out here.
 */
const BG = bgSource()
const WIRE = readFileSync(join(import.meta.dir, '..', 'src', 'lib', 'kick-send-wire.js'), 'utf8')
const MOD_WIRE = readFileSync(join(import.meta.dir, '..', 'src', 'lib', 'kick-mod-wire.js'), 'utf8')
const CONTENT = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'content.js'), 'utf8')
const carve = (from, to) => BG.slice(BG.indexOf(from), BG.indexOf(to, BG.indexOf(from)))

const world = (jar) => {
  const browser = {
    cookies: { get: async ({ name }) => (jar[name] ? { value: jar[name] } : null) },
    tabs: { query: async () => [] },
  }
  const src = `${carve('async function readKickSession', '// Is this browser signed in to youtube')}\n${carve('async function relayPostability', '// The claim gate')}\nreturn { readKickSession, relayPostability }`
  return new Function('browser', 'readYoutubeSignedIn', src)(browser, async () => true)
}

describe('kick signed in = session_token', () => {
  test('session_token alone: signed in, postable', async () => {
    const w = world({ session_token: 's' })
    expect((await w.readKickSession()).signedIn).toBe(true)
    expect((await w.relayPostability('kick', 'x')).reason).toBe(null)
  })
  test('xsrf alone or nothing: not logged in', async () => {
    for (const jar of [{ 'XSRF-TOKEN': 'x' }, {}]) {
      const w = world(jar)
      expect((await w.readKickSession()).signedIn).toBe(false)
      expect((await w.relayPostability('kick', 'x')).reason).toBe('kick_not_logged_in')
    }
  })
})

describe('no gate reads the XSRF cookie as the login', () => {
  test('background gates use signedIn', () => {
    expect(BG).not.toMatch(/if \(!cookie\?\.value\)/)
    expect(BG).not.toMatch(/name: 'XSRF-TOKEN'[\s\S]{0,80}\n\s*if \(!cookie/)
    expect(BG.match(/name: 'XSRF-TOKEN'/g).length).toBe(1)
  })
  test('the X-XSRF-TOKEN header is set only when the cookie came along', () => {
    expect(CONTENT).not.toMatch(/'X-XSRF-TOKEN': decodeURIComponent/)
    // every kick call's headers are built in the shared wire files, none in the page relay
    expect(CONTENT.match(/if \(message\.xsrfToken\) \S+\['X-XSRF-TOKEN'\]/g)).toBeNull()
    expect(MOD_WIRE.match(/if \(message\.xsrfToken\) \S+\['X-XSRF-TOKEN'\]/g).length).toBe(2)
    expect(WIRE.match(/if \(message\.xsrfToken\) \S+\['X-XSRF-TOKEN'\]/g).length).toBe(1)
    expect(BG).toMatch(/if \(cookie\?\.value\) followHeaders\['X-XSRF-TOKEN'\]/)
  })
})
