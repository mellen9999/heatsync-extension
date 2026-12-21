/**
 * s26's reading of the saved channels list across a start: every filled leg stays, an empty one may
 * fill, and ONE leg may go: a kick leg nobody typed (the twitch name, no kickExplicit) that heatsync
 * says is not a streamer. The product drops it on a conclusive no and keeps it on any other answer
 * (src/multichat/seed-legs.js mcPruneGhostKick), so a start whose probe went unanswered keeps it and
 * the next start, that gets the answer, drops it. Which start gets the answer is the network's, so the
 * test accepts the drop whenever the same answer is in hand now (`ghosts`, read by confirmGhosts).
 */

type Entry = Record<string, unknown> & { twitch?: string; kick?: string; kickExplicit?: unknown; sendTargets?: Record<string, unknown> }

/** the kick leg nobody typed: the twitch name, kickExplicit absent (seed-legs.js mcGuessedKickLeg) */
export function guessedKick(c: Entry): string {
  const kick = String(c?.kick || '').toLowerCase()
  return kick && !c.kickExplicit && kick === String(c.twitch || '').toLowerCase() ? kick : ''
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** `after` holds everything `before` had, bar the guessed kick legs named in `ghosts` (lowercase kick names) */
export function legsKept(before: Entry[], after: Entry[], ghosts: ReadonlySet<string>): boolean {
  if (before.length !== after.length) return false
  return before.every((c, i) => {
    const y = after[i] || {}
    const dropped = !!guessedKick(c) && ghosts.has(guessedKick(c)) && !y.kick
    return Object.entries(c).every(([k, v]) => {
      if (!v) return true
      if (dropped && k === 'kick') return true
      if (dropped && k === 'sendTargets') {
        const { kick: _gone, ...rest } = v as Record<string, unknown>
        const { kick: _none, ...now } = (y.sendTargets || {}) as Record<string, unknown>
        return same(rest, now)
      }
      return same(v, y[k])
    })
  })
}

/** the guessed kick legs of a saved list that heatsync says are not streamers right now (a conclusive no) */
export async function confirmGhosts(entries: Entry[], get: (url: string) => Promise<{ streamer?: unknown } | null> = fetchInfo): Promise<Set<string>> {
  const out = new Set<string>()
  for (const name of new Set(entries.map(guessedKick).filter(Boolean))) {
    const info = await get(`https://heatsync.org/api/live/info?platform=kick&channel=${encodeURIComponent(name)}`).catch(() => null)
    if (info?.streamer === false) out.add(name)
  }
  return out
}

async function fetchInfo(url: string) {
  const r = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  return r.ok ? ((await r.json()) as { streamer?: unknown }) : null
}
