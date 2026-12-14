/**
 * The extension's own heap on a page it does not draw on, read as pairs.
 *
 * A page's heap is mostly the page's: twitch's directory reads 3.9-5.2MB apart from one load to the
 * next with no extension change (thumbnails and streams differ per load). Two reads taken minutes
 * apart, one side after the other, put that whole swing into the difference. So each pair is one
 * extension-off browser and one extension-on browser opened on the same page at the same moment, and
 * the number that is judged is the median of the per-pair differences.
 */

export interface Pair {
  off: number
  on: number
}

export interface Reading {
  median: number
  min: number
  max: number
  /** max - min of the per-pair differences: what one reading of this page can be off by */
  spread: number
  diffs: number[]
}

export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** A pair with a side that is not a number is a probe that failed: never a reading of 0. */
export function read(pairs: Pair[], minPairs: number): Reading {
  if (pairs.length < minPairs) throw new Error(`${pairs.length} pair(s), need ${minPairs}: too few to tell the extension from the page`)
  const diffs = pairs.map((p) => {
    if (!Number.isFinite(p.on) || !Number.isFinite(p.off)) throw new Error(`a pair with no number in it: off ${p.off}, on ${p.on}`)
    return p.on - p.off
  })
  const min = Math.min(...diffs)
  const max = Math.max(...diffs)
  return { median: median(diffs), min, max, spread: max - min, diffs }
}
