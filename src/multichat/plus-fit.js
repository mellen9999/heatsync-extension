// plus-fit.js — the composer's "+" button, sized by its ink.
//
// The "+" is drawn so its ink (not its em) is 64% of the button, the middle of the desktop app and the old ext sizes, and sits in the middle of it: how much of
// its em a "+" inks, and how far above the em's middle, is the font's, so it is read once off a canvas here and handed
// to the CSS as --hs-plus-k (em per button height) and --hs-plus-lift (em). A font that cannot say keeps the CSS defaults.
export function plusFit(bar) {
  const c = document.createElement('canvas').getContext('2d')
  if (!c) return
  c.font = '700 100px monospace'
  const m = c.measureText('+')
  const ink = (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) / 100
  const lift =
    (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent - m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) / 100
  if (!(ink > 0.1) || !Number.isFinite(lift)) return
  bar.style.setProperty('--hs-plus-k', (0.64 / ink).toFixed(3))
  bar.style.setProperty('--hs-plus-lift', lift.toFixed(3))
}
