/**
 * Which commit turned a check red, in at most `cap` probes. Pure: the caller says how to probe.
 *
 * `commits` run oldest to newest. The commit before the first one is known good (the last green
 * night) and the last one is known bad (this night), so there is a first bad commit in the list.
 * A probe answers good, bad, or skip (the commit would not build or install: it says nothing about
 * the check, so it is stepped around, never counted as an answer).
 */
export type Probe = 'good' | 'bad' | 'skip'

export type Found = {
  /** the first bad commit, when the search closed on one */
  first: string | null
  /** every commit that could still be the first bad one (one when `first` is set) */
  suspects: string[]
  /** each probe, in order */
  probes: { sha: string; answer: Probe }[]
  /** true when the cap or an unprobeable stretch stopped the search before it closed */
  open: boolean
}

export async function bisect(commits: string[], probe: (sha: string) => Promise<Probe>, cap = 6): Promise<Found> {
  const probes: Found['probes'] = []
  const skipped = new Set<number>()
  // lo: highest index known good (-1 = the commit before the list); hi: lowest index known bad
  let lo = -1
  let hi = commits.length - 1
  while (hi - lo > 1 && probes.length < cap) {
    const mid = Math.floor((lo + hi) / 2)
    // the nearest probeable index to the middle, alternating sides
    let at = -1
    for (let d = 0; d <= hi - lo; d++) {
      const cands = [mid - d, mid + d]
      at = cands.find((i) => i > lo && i < hi && !skipped.has(i)) ?? -1
      if (at !== -1) break
    }
    if (at === -1) break
    const answer = await probe(commits[at])
    probes.push({ sha: commits[at], answer })
    if (answer === 'skip') skipped.add(at)
    else if (answer === 'good') lo = at
    else hi = at
  }
  const suspects = commits.slice(lo + 1, hi + 1)
  const closed = suspects.length === 1
  return { first: closed ? suspects[0] : null, suspects, probes, open: !closed }
}
