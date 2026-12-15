/**
 * Which kind of pointer sent the event we are about to act on.
 *
 * A touchscreen synthesizes a `mouseover` on the tapped element and a
 * `contextmenu` on a long press, and Chrome on Android latches `:hover` on the
 * tapped node until something else is tapped. So three separate mouse-shaped
 * affordances fire from a finger that never hovered and never leaves:
 *
 *   - the emote group highlight lit every copy of a tapped emote, permanently
 *   - the zoom tooltip opened on tap and stayed until an unrelated tap dismissed
 *     it — and that tap also did whatever it landed on
 *   - the long-press menu fired alongside the native contextmenu, so holding an
 *     emote opened the menu AND blocked the emote, with no confirmation
 *
 * `pointerdown` always precedes the synthesized mouse events, so its
 * `pointerType` is the honest answer. A media query cannot do this job: a
 * laptop with a touchscreen matches `(pointer: coarse)` for its screen while
 * its mouse is still a mouse, and every rule above wants to keep working for
 * the mouse.
 *
 * Bound once, passively, in the capture phase, so nothing can stop it first.
 */

let lastWasTouch = false

// BOUND ON IMPORT, NOT ON FIRST QUESTION. Binding lazily inside the getter
// means the listener only exists after something has already asked — and the
// first thing anyone asks about is the first gesture, which is therefore the
// one gesture that goes unguarded. A long press as the very first interaction
// with the page is exactly the case this module exists to stop.
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => {
    lastWasTouch = e.pointerType !== 'mouse'
  }, { passive: true, capture: true })
}

/** True when the most recent pointerdown came from a finger or pen. */
export function lastPointerWasTouch() {
  return lastWasTouch
}
