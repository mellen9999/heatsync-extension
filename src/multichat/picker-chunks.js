// picker-chunks.js — a far chunk of the emote picker gives its tiles back.
//
// A chunk fills as it nears the viewport (emotes.js). Filled chunks used to stay for good, so a reader who
// scrolled a big set end to end left every tile in the page: thousands of live pictures, the animated ones
// decoding in the background, and a list whose height kept moving as they loaded. The tiles go, the chunk
// keeps the height they took (nothing under the reader moves), and the same observer fills it again when it
// comes back. A screen of margin each way is kept, wider than the 300px the fill looks ahead, so a chunk is
// never given back the moment it is filled. The cursor's chunk and the one on each side stay: a step of the
// arrow keys lands in them (picker-nav.js).
//
// No import/export: concatenated into the multichat bundle (build.js).

const HS_CHUNK_KEEP_PX = 600
const HS_CHUNK_RELEASE_BATCH = 12

/**
 * Give back the filled chunks outside the keep window. Returns how many went (at most one batch).
 * @param {HTMLElement} grid the scroll root
 * @param {IntersectionObserver | undefined} obs the grid's chunk observer, told to watch a given-back chunk again
 */
function releaseFarChunks(grid, obs) {
  const vh = grid.clientHeight
  if (!vh || !obs) return 0 // hidden: no layout to measure against
  const margin = Math.max(vh, HS_CHUNK_KEEP_PX)
  const top = grid.scrollTop
  const lo = top - margin
  const hi = top + vh + margin
  const origin = grid.getBoundingClientRect().top - top
  const all = /** @type {HTMLElement[]} */ ([...grid.querySelectorAll('.hs-mc-picker-chunk')])
  const at = all.indexOf(
    /** @type {any} */ (
      grid.querySelector('.hs-mc-picker-emote-wrap[aria-selected="true"]')?.closest('.hs-mc-picker-chunk')
    ),
  )
  let released = 0
  for (let i = 0; i < all.length; i++) {
    const el = all[i]
    const first = el.firstElementChild
    const last = el.lastElementChild
    if (!first || !last || !el.classList.contains('hs-mc-chunk-ready')) continue
    if (at >= 0 && Math.abs(i - at) <= 1) continue
    const y0 = first.getBoundingClientRect().top - origin
    const y1 = last.getBoundingClientRect().bottom - origin
    if (y1 > lo && y0 < hi) continue
    const before = grid.scrollHeight
    el.replaceChildren()
    el.classList.remove('hs-mc-chunk-ready')
    el.style.minHeight = `${Math.round(y1 - y0)}px`
    // a chunk above the reader that came out a few px taller or shorter must not move what they are reading
    if (y1 <= top) grid.scrollTop += grid.scrollHeight - before
    obs.observe(el)
    if (++released >= HS_CHUNK_RELEASE_BATCH) break
  }
  return released
}

/**
 * Give far chunks back while the grid scrolls: at most every 200ms, and again until none is left to give.
 * @param {HTMLElement | null} grid
 * @param {(grid: HTMLElement) => IntersectionObserver | undefined} observerOf
 */
function wireChunkRelease(grid, observerOf) {
  if (!grid) return
  let timer = 0
  const arm = () => {
    if (timer) return
    timer = cleanup.setTimeout(() => {
      timer = 0
      if (releaseFarChunks(grid, observerOf(grid)) >= HS_CHUNK_RELEASE_BATCH) arm()
    }, 200)
  }
  cleanup.addEventListener(grid, 'scroll', arm, 'mc-picker-chunk-release', { passive: true })
}

// Exported for the tests, stripped by the bundler.
export { releaseFarChunks, wireChunkRelease }
