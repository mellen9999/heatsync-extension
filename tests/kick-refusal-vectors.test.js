/**
 * What kick's refusal of a chat line means is one law in every app: shared/kick-refusal.vectors.json, copied from the
 * site (scripts/sync-site-copies.sh). Every case runs through the one reader the toast and the box's lock share
 * (kickRefusalCause), the lock word (kickLockCode), the toast (explainKickSendError) and the wire answer. A field this
 * runner does not know is a failure, never a skip. The ledger line must name the file as it is.
 */
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const WIRE = readFileSync(join(import.meta.dir, '..', 'src', 'lib', 'kick-send-wire.js'), 'utf8').replace(
  /^export\s+/gm,
  '',
)
const { kickRefusalCause, kickLockCode, explainKickSendError, kickSendAnswer } = new Function(
  `${WIRE}\nreturn { kickRefusalCause, kickLockCode, explainKickSendError, kickSendAnswer }`,
)()

const DIR = join(import.meta.dir, '..', 'shared')
const raw = readFileSync(join(DIR, 'kick-refusal.vectors.json'))
const file = JSON.parse(raw.toString())
const ledger = readFileSync(join(DIR, 'kick-refusal.vectors.history'), 'utf8')
  .split('\n')
  .filter((l) => l && !l.startsWith('#'))
const TOAST = {
  banned: 'you are banned from this channel',
  followers_only: 'followers-only mode — follow the channel to chat',
  subs_only: 'subscribers-only — sub to chat here',
  slow_mode: 'slow mode — please wait a moment',
}

describe('kick refusal: the shared vectors', () => {
  test('the copy is the file the ledger ends at', () => {
    expect(ledger.at(-1).split(/\s+/)[0]).toBe(createHash('sha256').update(raw).digest('hex'))
  })
  test('says out loud that no live body is on record, and has enough cases to mean something', () => {
    expect(file.unproven).toBe(true)
    expect(file.cases.length).toBeGreaterThanOrEqual(40)
    for (const r of ['banned', 'followers_only', 'subs_only', 'slow_mode', null])
      expect(file.cases.some((c) => c.reason === r)).toBe(true)
  })
  for (const c of file.cases) {
    test(`${c.reason ?? 'null'}: ${c.note} — ${c.raw.slice(0, 60)}`, async () => {
      expect(Object.keys(c).filter((k) => !['raw', 'status', 'reason', 'note'].includes(k))).toEqual([])
      expect(kickRefusalCause(c.raw)).toBe(c.reason)
      // slow mode is a rule of the room, never a lock on you
      const lock = c.reason === 'slow_mode' ? null : c.reason
      expect(kickLockCode(c.raw)).toBe(lock)
      const ans = await kickSendAnswer({ ok: false, status: c.status, text: async () => c.raw })
      expect(ans.lock ?? null).toBe(lock)
      // the toast says what the box says, whatever the status is, unless a status answers first
      if (c.reason && c.status < 500 && c.status !== 401 && c.status !== 429)
        expect(explainKickSendError(c.status, c.raw)).toBe(TOAST[c.reason])
      else if (!c.reason)
        for (const t of Object.values(TOAST)) expect(explainKickSendError(c.status, c.raw)).not.toBe(t)
    })
  }
})
