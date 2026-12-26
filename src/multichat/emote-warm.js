// emote-warm.js — the pictures a first Tab lands on, loaded before the Tab: the emotes you use, your own (sub and
// inventory) and the global sets (twitch, 7tv, bttv, ffz), so Tab on "kappa" puts the picture in, not its name on a
// card for the length of a download. The room's own set is not warmed (thousands of files; the next five steps of
// every Tab are, catalogPreloadAhead).
//
// Never on a key: this runs once per set load, at idle, in small chunks a moment apart, and stops while the page is
// hidden. Nothing in input.js, a key or a Tab reaches it. A picture is the one file the Tab step draws (getChatResUrl),
// from the hosts the page already draws emotes from, and never one that is blocked, hidden, flagged or not https.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES).

const WARM_MAX = 600 // files held at most: the globals + yours of a viewer are a few hundred
const WARM_USED = 80 // of them, the names you send most come first
const WARM_CHUNK = 30 // files started per idle slice: the globals (~450 small files) are held within about 3s of the sets landing
const WARM_GAP_MS = 150 // between slices, so a few hundred small files never arrive as one burst
const WARM_SOURCES = ['twitch', '7tv', 'bttv', 'ffz']

/**
 * A global set in the order a first Tab is likeliest to land on it, the same rule as the desktop and terminal apps:
 * short names first (the ones typed most), then by name. Twitch lists its globals newest first, so in its own order
 * Kappa (293rd of 313) and 4Head (270th) were reached seconds after the sets landed, and a Tab on a live page before
 * that drew an empty square until the file came.
 */
const shortNamesFirst = (entries) =>
  entries.sort((a, b) => a[0].length - b[0].length || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))

/** file -> the image holding it, so the browser keeps it ready for the chip (the chip finds it complete). Never more than WARM_MAX: a run keeps what it still wants and lets the rest go */
let warmHeld = new Map()
let warmSig = ''
let warmRun = 0

/** the files to load, in the order a first Tab is likeliest to land on them: what you use, yours, then the globals */
function emoteWarmFiles() {
  const out = []
  const seen = new Set()
  const take = (name, e) => {
    if (out.length >= WARM_MAX) return
    const url = e?.url
    if (typeof url !== 'string' || !url.startsWith('https://')) return
    if (hsEmoteHiddenForViewer(e) || cwCatsOf(e)?.length || emoteIsBlocked(name, e)) return
    // the file the Tab step draws (insertCompletionWysiwyg: the match's url at the screen's rung)
    const file = getChatResUrl(url)
    if (!file || seen.has(file)) return
    seen.add(file)
    out.push(file)
  }
  const pools = [viewerPersonalEmotes, emoteCache, ...activeTabEmotePools()]
  const used = [...loadEmoteFrecency()].sort((a, b) => b[1] - a[1]).slice(0, WARM_USED)
  for (const [name] of used) {
    for (const m of pools) {
      const e = m.get(name)
      if (e) {
        take(name, e)
        break
      }
    }
  }
  for (const [name, e] of viewerPersonalEmotes) take(name, e)
  for (const src of WARM_SOURCES) {
    const of = [...emoteCache].filter(([, e]) => e.source === src)
    for (const [name, e] of shortNamesFirst(of)) take(name, e)
  }
  for (const [name, e] of emoteCache) take(name, e)
  return out
}

function warmIdle(fn, timeout) {
  // Firefox wants requestIdleCallback called on the window itself
  if (typeof window !== 'undefined' && window.requestIdleCallback) window.requestIdleCallback(fn, { timeout })
  else setTimeout(fn, 250)
}

/**
 * The sets just loaded (or changed): load their pictures at idle, once per set. Asking again for sets that are the same
 * is nothing; a page in the background waits until it is shown.
 */
function emoteWarmSchedule() {
  if (typeof Image !== 'function' || typeof document === 'undefined') return
  // a viewer on a metered connection asked the browser to save data: nothing is fetched that was not asked for
  // @ts-expect-error — not in every browser's types
  if (navigator.connection?.saveData) return
  const sig = `${emoteCache.size}|${viewerPersonalEmotes.size}|${hsWantedRung()}`
  if (sig === warmSig) return
  warmSig = sig
  const run = ++warmRun
  warmIdle(() => {
    if (run !== warmRun) return
    // what this set wants, best first: what is held and still wanted stays, the rest is let go, the rest is loaded
    const want = emoteWarmFiles()
    warmHeld = new Map(want.filter((f) => warmHeld.has(f)).map((f) => [f, warmHeld.get(f)]))
    const files = want.filter((f) => !warmHeld.has(f))
    const step = () => {
      if (run !== warmRun || (typeof mcSignal !== 'undefined' && mcSignal.aborted)) return
      if (document.hidden) {
        // shown again: this set is asked once more, from where it stopped
        document.addEventListener(
          'visibilitychange',
          () => {
            if (warmRun === run) warmSig = ''
            emoteWarmSchedule()
          },
          { once: true },
        )
        return
      }
      for (const file of files.splice(0, WARM_CHUNK)) {
        const img = new Image()
        img.src = file
        img.decode?.().catch(() => {})
        warmHeld.set(file, img)
      }
      if (files.length) setTimeout(() => warmIdle(step, 300), WARM_GAP_MS)
    }
    step()
  }, 5e2)
}
