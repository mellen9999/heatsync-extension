// composer-chip-fit.js — the room a modified chip takes in the composer.
//
// A modifier word changes a chip with a transform (hsModApplyToImg), and a transform moves
// nothing in the line: `LICK w!` painted the picture twice as wide over a box the line still
// held at its old size. The part that grew drew past the composer's edge or over the text
// after it, and the caret, which sits after the layout box, was underneath.
//
// So the line keeps room for what the chip paints. The chip's margins are the difference
// between the box it paints and the box it lays out, so the text and the caret start after
// the picture and the line is as tall as it. And the scale is held so that box fits the
// composer (a 192px picture cannot be twice as wide in a 240px box: it is as wide as the
// box lets it be, in the same proportion).
//
// Chat rows do the same with a wrapper and a ResizeObserver (main-messages.js); the composer's
// chip is a bare img in a box that is itself resized, so the box asks for it.

// the side margin a chip has with no modifier: `#hs-mc-input .hs-input-emote` (styles/11-input-composer.css)
const HS_CHIP_GAP = 2

/** The box a chip paints, from the box it lays out: turned, then scaled, both about its centre (the order hsModTransformStr writes). */
function hsChipPaintBox(w, h, sx, sy, rotate) {
  const r = (rotate * Math.PI) / 180
  const c = Math.abs(Math.cos(r))
  const s = Math.abs(Math.sin(r))
  return { w: Math.abs(sx) * (w * c + h * s), h: Math.abs(sy) * (w * s + h * c) }
}

/** Set `prop` only when it changes: a fit that finds the chip as it left it writes nothing. */
function hsChipStyle(img, prop, value) {
  if (!value) {
    if (img.style.getPropertyValue(prop)) img.style.removeProperty(prop)
  } else if (img.style.getPropertyValue(prop) !== value) img.style.setProperty(prop, value, 'important')
}

/**
 * One chip, laid out at w x h: its margins make room for the box it paints, and its scale is
 * held so that box is no wider than maxW and no taller than the largest scale a word may ask.
 */
function hsFitChip(img, w, h, maxW) {
  const { mods, hue } = hsModRead(img)
  const fx = hsModComposeAll(mods, hue)
  if (fx.sx === 1 && fx.sy === 1 && !fx.rotate) return
  let { sx, sy } = fx
  let box = hsChipPaintBox(w, h, sx, sy, fx.rotate)
  const keep = Math.min(1, maxW / box.w, (h * HS_MOD_MAX_SCALE) / box.h)
  if (keep < 1) {
    sx *= keep
    sy *= keep
    box = { w: box.w * keep, h: box.h * keep }
  }
  // the ceiling, so the room is never a hair short of the picture (rounding error first)
  const mx = Math.ceil((box.w - w) / 2 - 1e-6)
  const my = Math.ceil((box.h - h) / 2 - 1e-6)
  // inside a stack the cell has no gap of its own
  const gap = img.parentElement?.classList.contains('hs-input-stack') ? 0 : HS_CHIP_GAP
  hsChipStyle(img, 'transform', hsModTransformStr(sx, sy, fx.rotate))
  hsChipStyle(img, 'margin', mx || my ? `${my}px ${gap + mx}px` : '')
}

/** Every modified chip in the composer, fitted to its width. Reads every size first, then writes. */
function hsFitComposerChips(box) {
  const chips = box?.querySelectorAll?.('img[data-hs-mods]')
  if (!chips?.length) return
  const cs = getComputedStyle(box)
  const maxW = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 2 * HS_CHIP_GAP
  if (!(maxW > 0)) return // not drawn: the box is observed, so the fit comes when it is
  const sized = [...chips].map((img) => [img, img.offsetWidth, img.offsetHeight])
  for (const [img, w, h] of sized) if (w && h) hsFitChip(img, w, h, maxW)
}
