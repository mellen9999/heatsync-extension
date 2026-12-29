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
/**
 * lines in the window at which a room is too hot to read a leg on: /api/recent answers its last 200
 * lines, so a room whose whole answer sits inside the minute is at least that and may be many times it
 * (nightly 12-29: cuffem filled it and flowed ~600 rows a 45s window against ~150 in a room that took
 * 114 lines; the kick page starved, clicks and presses timed out in three jobs). A hot room is read on
 * only when too few calmer busy ones are live.
 */
export const HOT_LINES = 200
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
 * The first `n` candidates that are busy, asked in order and stopped at `n`; a hot room (HOT_LINES or
 * more) waits behind the calmer busy ones and fills a seat only when the list runs out of them. `ask`
 * gives a room's lines in the window, or null when it could not be asked (an unanswered room is not a
 * busy one).
 */
export async function pickBusy(
  candidates: string[],
  n: number,
  ask: (slug: string) => Promise<number | null>,
  probes = PROBES,
): Promise<{ busy: string[]; looked: Look[] }> {
  const calm: string[] = []
  const hot: string[] = []
  const looked: Look[] = []
  for (const slug of candidates.slice(0, probes)) {
    const lines = await ask(slug).catch(() => null)
    looked.push({ slug, lines })
    if (lines !== null && lines >= HOT_LINES) hot.push(slug)
    else if (lines !== null && lines >= BUSY_LINES) calm.push(slug)
    if (calm.length >= n) break
  }
  return { busy: [...calm, ...hot].slice(0, n), looked }
}

/**
 * The first `n` candidates that are not hot, for a check that needs a kick page but no chat flow (s28's
 * settings controls): a room under HOT_LINES first, in list order; hot and unanswered ones fill the seats
 * left only when the list runs out. Never short while candidates last: a calm night is not a skip here.
 */
export async function pickCool(
  candidates: string[],
  n: number,
  ask: (slug: string) => Promise<number | null>,
  probes = PROBES,
): Promise<string[]> {
  const cool: string[] = []
  const rest: string[] = []
  for (const slug of candidates.slice(0, probes)) {
    const lines = await ask(slug).catch(() => null)
    if (lines !== null && lines < HOT_LINES) cool.push(slug)
    else rest.push(slug)
    if (cool.length >= n) break
  }
  return [...cool, ...rest, ...candidates.slice(probes)].slice(0, n)
}

/** the reason a scenario is skipped: what was wanted, what was looked at and what each room said */
export function noBusyReason(wanted: number, found: number, looked: Look[]): string {
  const saw = looked.length
    ? looked.map((l) => `${l.slug} ${l.lines === null ? 'no answer' : l.lines}`).join(', ')
    : 'no kick room was live to ask about'
  return `no busy kick room: wanted ${wanted} with ${BUSY_LINES}+ lines in the last ${WINDOW_S}s, found ${found} (lines each room took: ${saw})`
}

/**
 * The numeric kick user id 7tv holds for a kick slug, from 7tv's `users(query)` answer: the same read the
 * add-on makes before it fetches a kick channel's set (src/background/03-identity-cosmetics.js). null when
 * 7tv has no such kick connection, which means the room has no 7tv set and no 7tv/bttv/ffz emote of its own
 * (bttv and ffz carry no kick channels). A numeric id only: a slug would 404 every later read.
 */
export function kickIdIn7tv(users: unknown, slug: string): string | null {
  if (!Array.isArray(users)) return null
  for (const u of users) {
    for (const c of (u as { connections?: { platform?: string; id?: unknown; username?: string }[] })?.connections ?? []) {
      if (c?.platform === 'KICK' && String(c.username ?? '').toLowerCase() === slug.toLowerCase() && /^\d+$/.test(String(c.id ?? ''))) return String(c.id)
    }
  }
  return null
}
