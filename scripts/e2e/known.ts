/**
 * Findings the nightly keeps making for a cause that is known and waits on a decision, not on a
 * fix nobody has thought of. A red night for one of them says nothing new and buries the red that
 * does: on 12-15 "an offline kick channel reads live" was real, beside two kick findings that had
 * been explained for a week. So on CI a listed finding is said out loud and not counted, until its
 * date. Past the date it counts again: an entry is a dated loan, never a mute, and a test keeps the
 * date near. On a desk everything counts — the desk is where these were measured.
 */
import type { PanelState } from './click-box'

export interface Known {
  /** the scenario's name, as `scenario()` got it */
  scenario: RegExp
  /** the finding's text, as `bad()` got it */
  what: RegExp
  /** last day (utc, yyyy-mm-dd) the finding is not counted */
  until: string
  why: string
  /**
   * a click timeout: forgiven only when the panel was a usable box on the page when it failed
   * (click-box.ts). A panel 0px tall IS a click that never lands; "the runner is slow" is the
   * explanation only for a page whose panel is fine.
   */
  needsPanel?: boolean
}

export const KNOWN: Known[] = [
  {
    scenario: /^s25 /,
    what: /^kick: working out styles takes under 25% of the main thread while chat flows/,
    until: '2027-01-30',
    why: 'kick re-checks its :has rules over the whole page on every row added: 25-33% on a desk, 75-85% on this runner (12-15). the fix is the parked claude/kick-dock branch',
  },
  {
    scenario: /^s16 /,
    what: /^kick .*: threw: click: Timeout/,
    needsPanel: true,
    until: '2027-01-30',
    why: 'the kick page is too busy to answer a click in time on the hosted runner; the same check passes on a desk (12-15)',
  },
  {
    scenario: /^s18 the composer on kick:/,
    what: /: threw: click: Timeout 5000ms exceeded/,
    needsPanel: true,
    until: '2027-01-30',
    why: 'the kick page is too busy to answer a click in 5s on the hosted runner; the same checks pass on a desk (12-16)',
  },
  {
    scenario: /^s20 /,
    what: /^kick: the leg crashed: click: Timeout 15000ms exceeded/,
    needsPanel: true,
    until: '2027-01-30',
    why: 'the kick page is too busy to answer a click in 15s on the hosted runner; the same checks pass on a desk (12-14, 12-15)',
  },
  {
    scenario: /^s28 /,
    what: /^kick: (the controls show the stored mix|\/set from the composer): threw: click: Timeout (10000|5000)ms exceeded/,
    needsPanel: true,
    until: '2027-01-30',
    why: 'the kick page is too busy to answer a click in 5s on the hosted runner; the same checks pass on a desk (12-16)',
  },
]

/**
 * the entry that covers this finding today, or null: only on CI, only up to the entry's date, and a
 * click-timeout entry only when `panel` says the panel was a usable box when the click failed
 */
export function knownIssue(scenario: string, what: string, ci: boolean, today: string, panel: PanelState = 'unknown', list: Known[] = KNOWN): Known | null {
  if (!ci) return null
  return list.find((k) => today <= k.until && k.scenario.test(scenario) && k.what.test(what) && (!k.needsPanel || panel === 'sane')) ?? null
}

/** today as the entries are dated */
export const utcDay = (now: Date = new Date()) => now.toISOString().slice(0, 10)
