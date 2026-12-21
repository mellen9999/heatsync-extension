/**
 * Youtube's captcha wall (google.com/sorry) for an ip it distrusts: the nightly's datacenter runner
 * (11-21, 11-22, 12-15). One rule for every browser the scenarios drive: a scenario whose youtube
 * page ended on the wall is marked, and on CI a youtube finding in it is youtube refusing the
 * runner, not the extension: said out loud, not counted. On a home line it still counts.
 * Nothing here gets past the wall; skipping is all it does.
 */
const walled = new Set<string>()
const WALL = /google\.com\/sorry/

export const isYtWall = (url: string) => WALL.test(url)

/** the scenario's browser landed on the wall: mark the scenario, and say so once (returns true the first time) */
export function noteYtWall(scenario: string, url: string, say: (msg: string) => void): boolean {
  if (!isYtWall(url) || walled.has(scenario)) return false
  walled.add(scenario)
  say('youtube sent this browser to google.com/sorry (its captcha wall)')
  return true
}

/** firefox has no navigation event to watch: ask the page where it ended up (a failed read is no wall) */
export async function noteFfYtWall(
  scenario: string,
  ff: { page: <T>(script: string) => Promise<T> },
  say: (msg: string) => void,
) {
  const url = await ff.page<string>('return location.href').catch(() => '')
  return noteYtWall(scenario, String(url || ''), say)
}

/** is this finding youtube's wall, not ours? only on CI, only in a scenario that met the wall, only a youtube finding */
export function excusedByYtWall(scenario: string, what: string, detail: unknown, ci: boolean): boolean {
  if (!ci || !walled.has(scenario)) return false
  const text = `${scenario} ${what} ${detail === undefined ? '' : JSON.stringify(detail)}`
  // s9 names its youtube legs yt-live-x, yt-back-to-live: no "youtube" in them
  return /youtube|\byt-|google\.com\/sorry|solveSimpleChallenge/i.test(text)
}

export const _forgetWalls = () => walled.clear()
