/**
 * How many rows the tab on screen can draw, read off the debug probe (lib.ts dbg). The probe lists
 * every channel the page has joined: the page's own, the saved tabs (the first-run seed keeps the
 * first stream a profile opened), and the same name on the other platform, which a live tab on
 * kick joins on twitch too. Summing all of them told s20 a tab held 5839 rows when its own
 * channel held 503 (12-18 and 12-19 nightlies), so "older rows" was judged against rows no tab
 * could draw. Pure: a test runs it on a recorded probe.
 */
type Counts = Record<string, { count?: number }> | string | null | undefined
export type Probe = {
  irc?: Counts
  kick?: Counts
  currentTab?: string | null
  channels?: { id: string; twitch?: string; kick?: string }[] | string
}

const heldBy = (c: Counts, name: string | undefined): number => (c && typeof c === 'object' && name ? (c[name.toLowerCase()]?.count ?? 0) : 0)

/** `slug` is the channel the page is on: the live tab reads it on both platforms, a saved tab reads its own channels */
export function tabBuffered(d: Probe, slug: string): number {
  const saved = d.currentTab && d.currentTab !== 'live' && Array.isArray(d.channels) ? d.channels.find((c) => c.id === d.currentTab) : null
  const names = saved ? { twitch: saved.twitch, kick: saved.kick } : { twitch: slug, kick: slug }
  return heldBy(d.irc, names.twitch) + heldBy(d.kick, names.kick)
}

/** every joined channel summed: what the probe holds in all, never what a tab can draw */
export const allBuffered = (d: Probe): number =>
  [d.irc, d.kick].reduce((n: number, c) => n + (c && typeof c === 'object' ? Object.values(c).reduce((m, x) => m + (x?.count || 0), 0) : 0), 0)
