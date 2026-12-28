/**
 * A live room to read a leg on is chosen by what it says, not by its viewer count.
 *
 * Kick's list is ranked by viewers, and viewers are not chat: a room from the sixth on can sit under
 * a handful of lines a minute (nightly 12-28: s27's `ar` leg found no row to aim a right-click at,
 * three tries, in a room the list ranked sixth; the night before, `ar: chat never flowed`). So a
 * candidate is asked how many lines it took in the last minute (heatsync.org/api/recent, first
 * party, no browser) and only a room that took BUSY_LINES or more is read on.
 *
 * When fewer rooms than a scenario needs are busy, that scenario throws NoBusyRoom. The runner turns
 * it into a SKIP that says why, on the log, the job summary and a job annotation, and the release
 * gate reads it back (scripts/lib/release-gate.mjs). It is never a pass and never a finding: the
 * room was the problem, and a night that could not read a leg must not look like one that did.
 *
 * Pure on purpose (the probe is handed in): unit-tested in tests/e2e-busy-room.test.js.
 */

/** lines in the last WINDOW_S seconds for a room to count as busy */
export const BUSY_LINES = 30
export const WINDOW_S = 60
/** rooms asked about, in list order, before giving up */
export const PROBES = 20

export class NoBusyRoom extends Error {
  override name = 'NoBusyRoom'
}
export const isNoBusyRoom = (e: unknown): e is NoBusyRoom => (e as Error | null)?.name === 'NoBusyRoom'

/** how many of the messages (as /api/recent answers them) are newer than WINDOW_S seconds at `now` */
export function linesInWindow(messages: { ts?: string }[], now: number, windowS = WINDOW_S): number {
  let n = 0
  for (const m of messages) {
    const t = Date.parse(String(m?.ts ?? ''))
    if (Number.isFinite(t) && now - t <= windowS * 1000) n++
  }
  return n
}

export type Look = { slug: string; lines: number | null }

/**
 * The first `n` candidates that are busy, asked in order and stopped at `n`. `ask` gives a room's lines
 * in the window, or null when it could not be asked (an unanswered room is not a busy one).
 */
export async function pickBusy(
  candidates: string[],
  n: number,
  ask: (slug: string) => Promise<number | null>,
  probes = PROBES,
): Promise<{ busy: string[]; looked: Look[] }> {
  const busy: string[] = []
  const looked: Look[] = []
  for (const slug of candidates.slice(0, probes)) {
    const lines = await ask(slug).catch(() => null)
    looked.push({ slug, lines })
    if (lines !== null && lines >= BUSY_LINES) busy.push(slug)
    if (busy.length >= n) break
  }
  return { busy, looked }
}

/** the reason a scenario is skipped: what was wanted, what was looked at and what each room said */
export function noBusyReason(wanted: number, found: number, looked: Look[]): string {
  const saw = looked.length
    ? looked.map((l) => `${l.slug} ${l.lines === null ? 'no answer' : l.lines}`).join(', ')
    : 'no kick room was live to ask about'
  return `no busy kick room: wanted ${wanted} with ${BUSY_LINES}+ lines in the last ${WINDOW_S}s, found ${found} (lines each room took: ${saw})`
}
