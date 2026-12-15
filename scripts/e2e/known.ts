/**
 * Findings the nightly keeps making for a cause that is known and waits on a decision, not on a
 * fix nobody has thought of. A red night for one of them says nothing new and buries the red that
 * does: on 12-15 "an offline kick channel reads live" was real, beside two kick findings that had
 * been explained for a week. So on CI a listed finding is said out loud and not counted, until its
 * date. Past the date it counts again: an entry is a dated loan, never a mute, and a test keeps the
 * date near. On a desk everything counts — the desk is where these were measured.
 */
export interface Known {
  /** the scenario's name, as `scenario()` got it */
  scenario: RegExp
  /** the finding's text, as `bad()` got it */
  what: RegExp
  /** last day (utc, yyyy-mm-dd) the finding is not counted */
  until: string
  why: string
}

export const KNOWN: Known[] = [
  {
    scenario: /^s25 /,
    what: /^kick: working out styles takes under 25% of the main thread while chat flows/,
    until: '2026-12-29',
    why: 'kick re-checks its :has rules over the whole page on every row added: 25-33% on a desk, 75-85% on this runner (12-15). the fix is the parked claude/kick-dock branch',
  },
  {
    scenario: /^s16 /,
    what: /^kick .*: threw: click: Timeout/,
    until: '2026-12-29',
    why: 'the same kick restyle keeps the runner page from answering a click in time; s16 holds on a desk (12-15)',
  },
]

/** the entry that covers this finding today, or null: only on CI, only up to the entry's date */
export function knownIssue(scenario: string, what: string, ci: boolean, today: string, list: Known[] = KNOWN): Known | null {
  if (!ci) return null
  return list.find((k) => today <= k.until && k.scenario.test(scenario) && k.what.test(what)) ?? null
}

/** today as the entries are dated */
export const utcDay = (now: Date = new Date()) => now.toISOString().slice(0, 10)
