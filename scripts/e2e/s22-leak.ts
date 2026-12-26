/**
 * s22's "did the player hear that key?" for the clock. A live player moves itself (kick's catch-up
 * jumps ran 3 to 20s on the hosted runner), so a clock compared across a long window proves nothing.
 * A key is blamed only for what the player did right after it.
 */

export type Rec = { events: [number, string][]; samples: [number, number, boolean, string][] }
/** one key press: the page's clock just before it and just after, and its name */
export type Press = [number, number, string]

/** how long after a key the player may still be answering it */
const AFTER_MS = 300
/** seconds past wall time that no ordinary playback gets to in one such window */
const JUMP_S = 1

/**
 * Runs in the page (handed to evaluate, so it closes over nothing): the player's own events and
 * its clock, until __s22stop. Listeners sit on the media events, not on keydown: vi mode stops the
 * key on window, and a page listener would never see it.
 */
export function recordPlayer() {
  const w = window as any
  w.__s22stop?.()
  const rec: Rec = { events: [], samples: [] }
  const player = () =>
    [...document.querySelectorAll('video')]
      .filter((v) => !v.closest('#hs-mc-container'))
      .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]
  const on = (e: Event) => {
    if (e.target === player()) rec.events.push([performance.now(), e.type])
  }
  const types = ['seeking', 'ratechange', 'volumechange']
  for (const t of types) document.addEventListener(t, on, true)
  const sample = () => {
    const v = player()
    if (v) rec.samples.push([performance.now(), v.currentTime, v.paused, v.currentSrc || v.src || ''])
  }
  sample()
  const timer = setInterval(sample, 50)
  w.__s22stop = () => {
    clearInterval(timer)
    for (const t of types) document.removeEventListener(t, on, true)
    sample()
    w.__s22stop = undefined
    return rec
  }
}

export const stopPlayer = () => (window as any).__s22stop?.() as Rec | undefined

/** What the player did inside each press's window. */
export function heard({ events, samples }: Rec, presses: Press[]): string[] {
  const out: string[] = []
  for (const [from, sent, key] of presses) {
    const to = sent + AFTER_MS
    for (const [t, type] of events) if (t >= from && t <= to) out.push(`${type} after ${key}`)
    const a = [...samples].reverse().find((s) => s[0] <= from) || samples[0]
    const b = samples.find((s) => s[0] >= to) || samples[samples.length - 1]
    // a swapped source starts its clock over: no key's doing
    if (!a || !b || a[3] !== b[3]) continue
    const moved = b[1] - a[1]
    const jump = moved - (a[2] || b[2] ? 0 : (b[0] - a[0]) / 1000)
    if (jump > JUMP_S || moved < -JUMP_S) out.push(`seek ${jump.toFixed(1)}s after ${key}`)
  }
  return [...new Set(out)]
}

/** The same judgement over a stretch with no keys: every moment of it counts. */
export function stirred(rec: Rec): string[] {
  const first = rec.samples[0]?.[0] ?? 0
  const last = rec.samples[rec.samples.length - 1]?.[0] ?? 0
  const slices: Press[] = []
  for (let t = first; t < last; t += AFTER_MS) slices.push([t, t, 'no key'])
  return heard(rec, slices)
}
