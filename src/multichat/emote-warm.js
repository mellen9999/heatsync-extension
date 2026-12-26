// emote-warm.js — the pictures a first Tab lands on, loaded before the Tab: the emotes you use, your own (sub and
// inventory), the global sets (twitch, 7tv, bttv, ffz) and the open room's own set, so Tab on "kappa" or on the
// room's emote puts the picture in, not an empty square for the length of a download. The room's set is taken in
// turn with the globals, so neither waits behind the other, and follows the tab: switching rooms warms the new one.
//
// Never on a key: this runs once per set load, at idle, in small chunks a moment apart, and stops while the page is
// hidden. Nothing in input.js, a key or a Tab reaches it. A picture is the one file the Tab step draws (getChatResUrl),
// from the hosts the page already draws emotes from, and never one that is blocked, hidden, flagged or not https.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES).

const WARM_USED = 80 // the names you send most, first of all
const WARM_YOURS_MAX = 800 // yours: sub, follower and other unlocked twitch emotes, kick subs, your saved set
const WARM_GLOBAL_MAX = 800 // the global sets: twitch ~310, 7tv, bttv, ffz, kick, heatsync
const WARM_ROOM_MAX = 1500 // the open room's own set: a big 7tv room is a thousand or more
const WARM_CHUNK = 50 // files started per idle slice: the globals and a big room (~2000 small files) are held ~4s after the sets land
const WARM_GAP_MS = 100 // between slices, so a room of small files never arrives as one burst
const WARM_SOURCES = ['twitch', '7tv', 'bttv', 'ffz']

/**
 * A global set in the order a first Tab is likeliest to land on it, the same rule as the desktop and terminal apps:
 * short names first (the ones typed most), then by name. Twitch lists its globals newest first, so in its own order
 * Kappa (293rd of 313) and 4Head (270th) were reached seconds after the sets landed, and a Tab on a live page before
 * that drew an empty square until the file came.
 */
const shortNamesFirst = (entries) =>
  entries.sort((a, b) => a[0].length - b[0].length || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))

/** file -> the image holding it, so the browser keeps it ready for the chip (the chip finds it complete). Never more than the caps above: a run keeps what it still wants and lets the rest go */
let warmHeld = new Map()
let warmSig = ''
let warmRun = 0

/**
 * The files to load, in the order a first Tab is likeliest to land on them: what you send most, then yours, the
 * globals and the open room's set in turn (one of each, so none waits behind another), every set short names first.
 * Everything a Tab offers without asking a search: the catalog search's own results are not here.
 */
function emoteWarmFiles() {
  const seen = new Set()
  const into = (list, cap) => (name, e) => {
    if (list.length >= cap) return
    const url = e?.url
    if (typeof url !== 'string' || !url.startsWith('https://')) return
    if (hsEmoteHiddenForViewer(e) || cwCatsOf(e)?.length || emoteIsBlocked(name, e)) return
    // the file the Tab step draws (insertCompletionWysiwyg: the match's url at the screen's rung)
    const file = getChatResUrl(url)
    if (!file || seen.has(file)) return
    seen.add(file)
    list.push(file)
  }
  const out = []
  const rooms = activeTabEmotePools()
  const pools = [viewerPersonalEmotes, emoteCache, ...rooms]
  const takeUsed = into(out, WARM_USED)
  for (const [name] of [...loadEmoteFrecency()].sort((a, b) => b[1] - a[1]).slice(0, WARM_USED)) {
    for (const m of pools) {
      const e = m.get(name)
      if (e) {
        takeUsed(name, e)
        break
      }
    }
  }
  const yours = []
  const takeYours = into(yours, WARM_YOURS_MAX)
  for (const [name, e] of shortNamesFirst([...viewerPersonalEmotes])) takeYours(name, e)
  const globals = []
  const takeGlobal = into(globals, WARM_GLOBAL_MAX)
  for (const src of WARM_SOURCES) {
    const of = [...emoteCache].filter(([, e]) => e.source === src)
    for (const [name, e] of shortNamesFirst(of)) takeGlobal(name, e)
  }
  for (const [name, e] of shortNamesFirst([...emoteCache])) takeGlobal(name, e)
  const room = []
  const takeRoom = into(room, WARM_ROOM_MAX)
  for (const m of rooms) for (const [name, e] of shortNamesFirst([...m])) takeRoom(name, e)
  for (let i = 0; i < Math.max(yours.length, globals.length, room.length); i++) {
    if (i < yours.length) out.push(yours[i])
    if (i < globals.length) out.push(globals[i])
    if (i < room.length) out.push(room[i])
  }
  return out
}

/**
 * The Tab's own list, asked once at idle for a word nobody typed, so the first Tab of a page is not the code's first
 * run: it took twice a later Tab's time (~11ms against ~5ms on a live page: the law's code read and compiled, its
 * first look at the sets). It only reads; nothing is shown, stored or fetched.
 */
function warmTabList() {
  try {
    lawPeople('ka')
    lawTabList('ka', {})
  } catch {}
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
  // the open room is part of the sets: switching tabs, or the room's list landing, is a new set
  const room = activeTabEmotePools()
    .map((m) => m.size)
    .join(',')
  const sig = `${emoteCache.size}|${viewerPersonalEmotes.size}|${hsWantedRung()}|${typeof currentTab === 'undefined' ? '' : currentTab}:${room}`
  if (sig === warmSig) return
  warmSig = sig
  const run = ++warmRun
  warmIdle(() => {
    if (run !== warmRun) return
    // what this set wants, best first: what is held and still wanted stays, the rest is let go, the rest is loaded
    warmTabList()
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
