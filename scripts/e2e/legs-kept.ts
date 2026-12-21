/**
 * s26's reading of the saved channels list across a start: every filled leg stays, an empty one may
 * fill, and ONE leg may go: a kick leg nobody typed (the twitch name, no kickExplicit). The product drops
 * it when heatsync says that kick channel is no streamer and keeps it on any other answer (src/multichat/
 * seed-legs.js mcPruneGhostKick), so a start whose probe went unanswered keeps it and a later start drops
 * it. Which start gets the answer is the network's. The leg is a guess the extension made, not something
 * the user saved, so its drop is no loss; a typed kick leg, or any other field, never goes.
 */

type Entry = Record<string, unknown> & { twitch?: string; kick?: string; kickExplicit?: unknown; sendTargets?: Record<string, unknown> }

/** the kick leg nobody typed: the twitch name, kickExplicit absent (seed-legs.js mcGuessedKickLeg) */
export function guessedKick(c: Entry): string {
  const kick = String(c?.kick || '').toLowerCase()
  return kick && !c.kickExplicit && kick === String(c.twitch || '').toLowerCase() ? kick : ''
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** `after` holds everything `before` had, bar the guessed kick legs it dropped (with their send target) */
export function legsKept(before: Entry[], after: Entry[]): boolean {
  if (before.length !== after.length) return false
  return before.every((c, i) => {
    const y = after[i] || {}
    const dropped = !!guessedKick(c) && !y.kick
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
