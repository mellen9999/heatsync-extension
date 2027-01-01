/**
 * Seasons for the emote law: which month a holiday lives in, and which emote names belong to it.
 *
 * A pure leaf: no imports, no clock, no I/O. The law reads the active season from its ctx and the
 * client picks it from the device's local month; nothing here reads a Date. Adding easter or
 * valentines later is one row in SEASONS.
 *
 * Name rule. A season word counts in a name when it sits at a word edge:
 *   - it starts the name, or follows a non-letter, or starts a camelCase hump  (xmasPepe, pepe_santa, PepeSanta)
 *   - or it ends the name, the way a variant is named after its base            (pepexmas)
 * A word buried mid-lowercase (`pepesantahat`) is not matched: a miss costs one slot in a list,
 * a false hit costs a wrong emote at the top of it. `witch` is start-edge only, because it ends
 * `twitch` and `switch`. A 7tv tag counts only when it IS a season word, whole.
 * Left out on purpose: ghost, skeleton, zombie, boo — year-round emotes.
 */

export type Season = 'christmas' | 'halloween'

export interface SeasonRow {
  /** local months 1-12 the season is on */
  months: readonly number[]
  /** lowercase words */
  words: readonly string[]
}

export const SEASONS: Readonly<Record<Season, SeasonRow>> = {
  christmas: { months: [12], words: ['xmas', 'christmas', 'santa', 'holiday', 'festive', 'snowman', 'reindeer', 'grinch', 'jingle', 'candycane', 'mistletoe'] },
  halloween: { months: [10], words: ['halloween', 'spooky', 'pumpkin', 'witch', 'vampire', 'candycorn', 'trickortreat'] },
}

/** words that may not match as the tail of a longer name: they end real, unrelated names */
const START_ONLY: ReadonlySet<string> = new Set(['witch'])

const ORDER = Object.keys(SEASONS) as Season[]

/** the season a local month (1-12) is in, or null */
export function seasonOf(month: number): Season | null {
  for (const s of ORDER) if (SEASONS[s].months.includes(month)) return s
  return null
}

const HOUR = 3600_000

/**
 * When the window in which `season` is on somewhere on earth ends (ms since the epoch, UTC), or null when the
 * season is on nowhere at `nowMs`. The window runs from 14h before a season month's 1st 00:00 UTC (UTC+14 is
 * already in it) to 12h after that month's last day ends UTC (UTC-12 is the last to leave it). The server uses
 * this, never a viewer's own clock: a viewer's local date decides what THEY see; this only lets the server stop
 * answering once no viewer anywhere can be in season. Repeats every year by itself: months only, no year.
 */
export function seasonWindowEnd(season: Season, nowMs: number): number | null {
  if (!Number.isFinite(nowMs)) return null
  const { months } = SEASONS[season]
  const d = new Date(nowMs)
  const y = d.getUTCFullYear()
  const m = d.getUTCMonth()
  // the UTC month holding the instant, the one before (a zone still behind the new month) and the one after
  // (a zone already in it): a window is that month's UTC edges moved by the zone offsets
  for (const at of [m - 1, m, m + 1]) {
    if (!months.includes((((at % 12) + 12) % 12) + 1)) continue
    const start = Date.UTC(y, at, 1) - 14 * HOUR
    const end = Date.UTC(y, at + 1, 1) + 12 * HOUR
    if (nowMs >= start && nowMs < end) return end
  }
  return null
}

/** is `season` on in at least one time zone at this instant (ms since the epoch, UTC) */
export const seasonOnSomewhere = (season: Season, nowMs: number): boolean => seasonWindowEnd(season, nowMs) !== null

const isLetter = (c: string | undefined) => !!c && c.toLowerCase() !== c.toUpperCase()
const isUpper = (c: string) => c !== c.toLowerCase()
const isLower = (c: string) => c !== c.toUpperCase()

/** does the word at `pos` sit at a word edge: the start, after a non-letter, a camelCase hump, or the end (unless start-only) */
function atEdge(name: string, lower: string, word: string, pos: number): boolean {
  const prev = name[pos - 1]
  if (pos === 0 || !isLetter(prev)) return true
  if (isUpper(name[pos]) && isLower(prev)) return true
  return pos + word.length === lower.length && !START_ONLY.has(word)
}

function hasWord(name: string, lower: string, word: string): boolean {
  let pos = lower.indexOf(word)
  while (pos !== -1) {
    if (atEdge(name, lower, word, pos)) return true
    pos = lower.indexOf(word, pos + 1)
  }
  return false
}

/** does this name, or one of its 7tv tags, belong to this season */
export function isSeasonal(name: string, season: Season, tags?: readonly string[] | null): boolean {
  const lower = name.toLowerCase()
  const row = SEASONS[season]
  if (tags) for (const t of tags) if (typeof t === 'string' && row.words.includes(t.toLowerCase())) return true
  return row.words.some(w => hasWord(name, lower, w))
}

/**
 * Is `name` the season's own version of the word `typed`: seasonal, and with one season word taken out at
 * the edge the name rule matched it (and the `_`/`-` left at that seam) it spells `typed`, any case.
 * `pepeXmas`, `XmasPepe`, `pepe_santa`, `pepexmas` are christmas twins of `pepe`; `pepeHatXmas` is not
 * (what is left is `pepeHat`), and neither is `pepe` (not seasonal) or a name that is only the season word.
 */
export function isSeasonTwin(name: string, typed: string, season: Season, tags?: readonly string[] | null): boolean {
  const want = typed.toLowerCase()
  if (!want || !isSeasonal(name, season, tags)) return false
  const lower = name.toLowerCase()
  for (const word of SEASONS[season].words) {
    for (let pos = lower.indexOf(word); pos !== -1; pos = lower.indexOf(word, pos + 1)) {
      if (!atEdge(name, lower, word, pos)) continue
      const rest = name.slice(0, pos).replace(/[_-]+$/, '') + name.slice(pos + word.length).replace(/^[_-]+/, '')
      if (rest && rest.toLowerCase() === want) return true
    }
  }
  return false
}

/** the first season a name or its tags belong to, or null */
export function seasonOfName(name: string, tags?: readonly string[] | null): Season | null {
  for (const s of ORDER) if (isSeasonal(name, s, tags)) return s
  return null
}

/** a 7tv emote's `season` field: only season words in its tags count, anything else is no season */
export function seasonOfTags(tags: readonly string[] | null | undefined): Season | null {
  if (!tags) return null
  for (const s of ORDER) if (tags.some(t => typeof t === 'string' && SEASONS[s].words.includes(t.toLowerCase()))) return s
  return null
}
