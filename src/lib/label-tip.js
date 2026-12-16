/**
 * The explanation behind a setting's dotted label, for a finger and a keyboard.
 *
 * A mouse gets the floating hover tooltip (each surface keeps its own). A finger
 * never hovers, so on touch that tooltip is switched off (pointer-kind.js) and
 * the explanation would be unreachable. Here a tap on the dotted label opens the
 * tip as plain text in the flow, right under the row; a second tap closes it;
 * opening another closes the first. The tap explains, it does not flip the
 * setting: the control flips, the label explains. A mouse click on the label is
 * left alone, so desktop behaves exactly as before.
 *
 * Enter / Space on the focused label (and a screen reader's activation, which
 * arrives as a click with no pointer) open it too; Escape closes it. Nothing is stored.
 *
 * One piece for every settings surface; each one says what its label is, where
 * its tip text lives and where the tip goes (see the callers).
 *
 * @module utils/label-tip
 */

import { lastPointerWasTouch } from './pointer-kind.js'

let open = null // { label, node } — one tip open at a time, across surfaces
let seq = 0

// a label can hold its own control (safety's "mute names ≥ [25] users muted"):
// that control is the user's, and a button role around it would nest one
// interactive thing inside another
const CONTROL = 'input, select, textarea, button, a[href], [contenteditable="true"]'

function close() {
  if (!open) return
  open.label.setAttribute('aria-expanded', 'false')
  open.label.removeAttribute('aria-describedby')
  open.node.remove()
  open = null
}

/**
 * @param {Element} root  surface container; clicks are caught here
 * @param {object} cfg
 * @param {string} cfg.label  selector of the dotted label
 * @param {(label: Element) => string} cfg.text  the tip text ('' = nothing to show)
 * @param {(label: Element, tip: HTMLElement) => Element} cfg.place  put the tip in the page,
 *   return the node to remove when it closes
 * @returns {{ arm: () => void, destroy: () => void }}
 */
export function labelTips(root, { label, text, place }) {
  const toggle = (el) => {
    const was = open?.label === el
    close()
    if (was) return
    const tip = document.createElement('div')
    tip.className = 'hs-label-tip'
    tip.id = `hs-label-tip-${++seq}`
    tip.textContent = text(el)
    open = { label: el, node: place(el, tip) }
    el.setAttribute('aria-expanded', 'true')
    el.setAttribute('aria-describedby', tip.id)
    // a mouse tooltip left up by a hybrid device would sit on top of this
    document.getElementById('hs-settings-tooltip')?.classList.remove('visible')
  }

  const onClick = (e) => {
    const t = e.target
    if (!(t instanceof Element)) return
    if (t.closest('.hs-label-tip')) { e.stopPropagation(); return } // reading is not a row-tap
    const el = t.closest(label)
    if (!el || !root.contains(el) || !text(el)) return
    if (t.closest(CONTROL) && el.contains(t.closest(CONTROL))) return // a tap into the label's own control is the control's
    // a finger, or a click that came with no pointer (assistive tech): explain.
    // a mouse click falls through untouched.
    if (!lastPointerWasTouch() && e.detail !== 0) return
    e.stopPropagation()
    toggle(el)
  }

  const onKey = (e) => {
    // Escape puts the tip away, the way every open explanation does; focus stays where it was
    if (e.key === 'Escape' && open && root.contains(open.label)) { e.stopPropagation(); close(); return }
    if (e.key !== 'Enter' && e.key !== ' ') return
    const el = e.target instanceof Element ? e.target.closest(label) : null
    if (!el || el !== e.target || !text(el)) return
    e.preventDefault()
    e.stopPropagation()
    toggle(el)
  }

  root.addEventListener('click', onClick, true)
  root.addEventListener('keydown', onKey, true)

  return {
    // after every render: make each tipped label reachable by keyboard + screen reader.
    // a label holding a control stays a plain cell (its text still opens the tip on a tap)
    arm() {
      for (const el of root.querySelectorAll(label)) {
        if (el.hasAttribute('tabindex') || !text(el) || el.querySelector(CONTROL)) continue
        el.setAttribute('tabindex', '0')
        el.setAttribute('role', 'button')
        el.setAttribute('aria-expanded', 'false')
      }
    },
    destroy() {
      root.removeEventListener('click', onClick, true)
      root.removeEventListener('keydown', onKey, true)
      if (open && root.contains(open.label)) close()
    },
  }
}
