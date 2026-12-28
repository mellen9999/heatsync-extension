/**
 * What the two box buttons' glyphs fill of their button, read in the page (one function, run by the chromium and the
 * firefox rig alike). The plus is measured by its ink: canvas measureText on the button's own font gives the pixels
 * the "+" really covers, not its line box (a "+" inks about half of the em). The logo is its image: icon-48.png is a
 * globe that touches all four sides of its square (alpha bounding box 0,0,48,48), so the image box is its ink.
 * Every ratio is over the button's inner height (no padding, no border).
 */
export type InkRead = {
  box: number
  plusBtn: { w: number; h: number }
  logoBtn: { w: number; h: number }
  plusRange: { w: number; h: number }
  plusInk: { w: number; h: number }
  logoInk: { w: number; h: number }
}

/** self-contained: it is serialized into the page */
export function readInk(): InkRead {
  const bar = document.getElementById('hs-mc-inputbar') as HTMLElement
  const att = document.getElementById('hs-mc-attach-btn') as HTMLElement
  const emo = document.getElementById('hs-mc-emote-btn') as HTMLElement
  const img = emo.querySelector('img') as HTMLElement
  void bar.offsetHeight
  const s = getComputedStyle(att)
  const node = att.firstChild as Text
  const rg = document.createRange()
  rg.selectNodeContents(node)
  const rr = rg.getBoundingClientRect()
  const cx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D
  cx.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`
  const m = cx.measureText('+')
  const ab = att.getBoundingClientRect()
  const eb = emo.getBoundingClientRect()
  const ib = img.getBoundingClientRect()
  return {
    box: (document.getElementById('hs-mc-input') as HTMLElement).getBoundingClientRect().height,
    plusBtn: { w: ab.width, h: ab.height },
    logoBtn: { w: eb.width, h: eb.height },
    plusRange: { w: rr.width, h: rr.height },
    plusInk: { w: m.actualBoundingBoxLeft + m.actualBoundingBoxRight, h: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent },
    logoInk: { w: ib.width, h: ib.height },
  }
}

/** the ratios the specs judge */
export const ratios = (m: InkRead) => ({
  plusH: m.plusInk.h / m.plusBtn.h,
  plusW: m.plusInk.w / m.plusBtn.w,
  logoH: m.logoInk.h / m.logoBtn.h,
  logoW: m.logoInk.w / m.logoBtn.w,
})
/** the glyph fills most of its button, and never the whole of it */
export const FILL = { min: 0.7, max: 0.82 }
/** the plus is drawn smaller than the logo, one size in every app (23px of 36 at 1x) */
export const PLUS = { min: 0.6, max: 0.68 }
