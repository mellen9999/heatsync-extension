// The real src/multichat/ping-gate.js gate, carved out (the file also talks to storage at load, which a
// test has no use for). `blocked(user, platform)` stands in for main-state's isUserBlocked.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', '..', 'src', 'multichat', 'ping-gate.js'), 'utf8')
export const GATE_SRC = SRC.slice(0, SRC.indexOf('function _readPingIgnores'))

/** @param {{ blocked?: (u: string, p: string) => boolean, ignores?: string[] }} [o] */
export function gateRig({ blocked = () => false, ignores = [] } = {}) {
  return new Function(
    'isUserBlocked',
    'canonPlatform',
    `${GATE_SRC}
     pingIgnores = new Set(${JSON.stringify(ignores)})
     return { senderMayPing, isPingIgnored, pingIgnoreKey, set: (a) => { pingIgnores = new Set(a) } }`,
  )(blocked, (p) => (p === 'yt' ? 'youtube' : p))
}
