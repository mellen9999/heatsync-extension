// An emote picture that has not arrived draws nothing: an <img> whose file is still on its way is
// zero wide, so the chip or strip item a Tab just landed on was an empty box until the file came
// (mellen on the phone: "a lot of searched emotes are blank when tabbing thru"). A 7tv search result
// nobody has fetched yet takes a second or more on a phone, and a held Tab outruns any warm-up.
// So a picture that cannot paint yet holds its square, is stood in for by the emote's name once it has kept the
// box waiting STAND_IN_AFTER_MS (sooner, the name was a flash of text before the emote), and swapped in once it can.

const CARD_H = 28
const CARD_CHARS = 24
const CHAR_W = 8
const FONT = '13px monospace'
// a picture that lands sooner never shows its name first
export const STAND_IN_AFTER_MS = 150

const cardText = (name) => (name.length > CARD_CHARS ? `${name.slice(0, CARD_CHARS - 1)}\u2026` : name)
const cardWidth = (name) => cardText(name).length * CHAR_W + 4

// a name is drawn once per density; the cap keeps a long session of searches from holding every one
const cards = new Map()
const CARDS_MAX = 200
// can this browser read a canvas back? null = not asked yet. Firefox with resistFingerprinting (librewolf,
// tor) hands back a blank opaque image, which on a dark box is a white rectangle: no card at all there
let readable = null

/** test seam: a new session */
export function forgetCards() { cards.clear(); readable = null }

/**
 * The name as a picture: the text on nothing, drawn on a canvas at the screen's density and used
 * only as the img's background, so the browser draws no broken-image glyph (an img with no source,
 * or a failed one, does) and the chip stays the same img with the real source.
 * @param {string} name
 * @param {string} ink the text colour, read from the chip so the card follows the theme
 * @returns {string} a data: url, or '' where there is no canvas
 */
export function nameCard(name, ink = 'white') {
  const dpr = Math.max(1, Math.round(globalThis.devicePixelRatio || 1))
  if (readable === false) return ''
  const key = `${dpr}\n${ink}\n${name}`
  const kept = cards.get(key)
  if (kept !== undefined) return kept
  let url = ''
  try {
    const c = document.createElement('canvas')
    c.width = cardWidth(name) * dpr
    c.height = CARD_H * dpr
    const g = c.getContext('2d')
    if (g) {
      g.scale(dpr, dpr)
      g.font = FONT
      g.fillStyle = ink
      g.textBaseline = 'middle'
      g.fillText(cardText(name), 2, CARD_H / 2)
      // the corner no text reaches must read back transparent; a throw or any ink there is a spoofed readback
      if (readable === null) {
        try { readable = g.getImageData(0, 0, 1, 1).data[3] === 0 } catch (_) { readable = false }
      }
      if (readable) url = c.toDataURL()
    }
  } catch (_) { url = '' }
  if (readable === false) return ''
  if (cards.size >= CARDS_MAX) cards.delete(cards.keys().next().value)
  cards.set(key, url)
  return url
}

/**
 * Point `img` at `src` and, until it has painted, hold an emote's square and, past STAND_IN_AFTER_MS,
 * show the emote's name in its place (nameCard, as the img's own background; the file under it stays hidden so a cycle step never shows the last
 * step's picture under the new name). The source is set at once and never swapped for anything
 * else, so everything that reads what the chip shows (its src, its alt, its data attributes, the
 * cycle, the send) sees the real emote from the first frame. A picture already in the browser's
 * memory paints with no stand-in at all. A file that fails clears the stand-in and leaves the
 * caller's own error handling (retry, fall back to the word) in charge.
 * Call it AFTER the img's inline style is written: that write would take the stand-in with it.
 * @param {HTMLImageElement} img with its alt set to the emote's name
 * @param {string} src
 * @param {string} [srcset]
 */
export function pictureWhenReady(img, src, srcset) {
  img._hsWant = src
  if (srcset) img.srcset = srcset
  else img.removeAttribute('srcset')
  img.src = src
  if (img.complete && img.naturalWidth > 0) { clearStandIn(img); return }
  img.dataset.pending = ''
  // an emote's square is held while the file comes, and the name drawn only if it is still coming after
  // STAND_IN_AFTER_MS: a picture a moment away showed its name for a flash first, which read as text turning
  // into the emote (mellen, 12-25: "it just goes insta to the emote")
  img.style.minWidth = `${CARD_H}px`
  // the previous step's file stays on screen until the new one lands: push it out of the box
  img.style.objectPosition = '-99999px 0'
  clearTimeout(img._hsCard)
  img._hsCard = setTimeout(() => {
    img._hsCard = 0
    // the img's own window, not the global: a page that has closed (a popout, a finished test file) has none,
    // or one already torn down to a bare object with no getComputedStyle
    const view = img.ownerDocument?.defaultView
    if (typeof view?.getComputedStyle !== 'function' || img._hsWant !== src || !('pending' in img.dataset)) return
    const name = img.alt || img.dataset.emoteName || ''
    const card = nameCard(name, view.getComputedStyle(img).color || 'white')
    if (card) {
      img.style.backgroundImage = `url("${card}")`
      img.style.backgroundRepeat = 'no-repeat'
      img.style.backgroundSize = `${cardWidth(name)}px ${CARD_H}px`
    }
    img.style.minWidth = `${cardWidth(name)}px`
  }, STAND_IN_AFTER_MS)
  // one listener pair per img, however many steps a cycle takes
  if (img._hsDone) { img.removeEventListener('load', img._hsDone); img.removeEventListener('error', img._hsDone) }
  img._hsDone = () => clearStandIn(img)
  img.addEventListener('load', img._hsDone, { once: true })
  img.addEventListener('error', img._hsDone, { once: true })
}

function clearStandIn(img) {
  clearTimeout(img._hsCard)
  img._hsCard = 0
  delete img.dataset.pending
  img.style.removeProperty('background-image')
  img.style.removeProperty('background-repeat')
  img.style.removeProperty('background-size')
  img.style.removeProperty('min-width')
  img.style.removeProperty('object-position')
}

/**
 * The strip's version: its images come out of rendered markup, so each one that has not landed
 * gets its wrapper marked with the name (the stylesheet draws it before the picture) and is
 * fetched now, not when the browser decides a lazy image is near the screen — a strip that was
 * hidden a moment ago reports nothing near it.
 * @param {HTMLElement} root the strip's body, already holding the rendered html
 */
export function nameUntilLoaded(root) {
  for (const img of root.querySelectorAll('.emote-hover-wrapper > img.emote')) {
    img.loading = 'eager'
    if (img.complete && img.naturalWidth > 0) continue
    const wrap = img.parentElement
    const name = img.dataset.emoteName || img.alt || ''
    // the same wait as the chip: a picture a moment away never shows its name first
    const late = setTimeout(() => { wrap.dataset.pending = name }, STAND_IN_AFTER_MS)
    const done = () => { clearTimeout(late); delete wrap.dataset.pending }
    img.addEventListener('load', done, { once: true })
    img.addEventListener('error', done, { once: true })
  }
}
