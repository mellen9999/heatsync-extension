// page-bg.js — setting hs_page_bg: the chat shows the host page's own background instead of ANSI black.
//
// On: html gets .hs-page-bg and 30-page-bg.css drops the backdrop of the chat surfaces (overlay, tabs, list,
// composer bar), so twitch's, kick's or youtube's own dark theme shows through. No colour of ours is painted.
// Menus, cards, popovers and filled rows are not touched: they float over content and keep their solid black.
// A LIGHT host keeps black (our text is white): the class is only worn while the page behind the chat is dark.
// The page is measured once per apply and again when the host flips its theme (class/attribute on html or body).

/** @returns {number} 0..1 luminance of a computed css colour, or -1 when it paints nothing */
function hsBgLuma(css) {
  const m = /rgba?\(([^)]+)\)/.exec(css || '')
  if (!m) return -1
  const p = m[1]
    .split(/[ ,/]+/)
    .filter(Boolean)
    .map(Number)
  if (p.length < 3 || p.some(Number.isNaN)) return -1
  if (p.length > 3 && p[3] < 0.5) return -1
  return (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) / 255
}

/** Is the page behind the chat dark? First painting ancestor of the chat that is not ours; none paints = light (browser white). */
function hsHostIsDark() {
  /** @type {HTMLElement | null} */
  let el = document.getElementById('hs-mc-container')?.parentElement || document.body
  while (el) {
    if (!el.classList?.contains('hs-native-hidden')) {
      const l = hsBgLuma(getComputedStyle(el).backgroundColor)
      if (l >= 0) return l < 0.5
    }
    el = el.parentElement
  }
  return false
}

let hsPageBgWatch = null

function hsPaintPageBg() {
  const on = getSetting('hs_page_bg') === true && hsHostIsDark()
  const root = document.documentElement
  if (root.classList.contains('hs-page-bg') !== on) root.classList.toggle('hs-page-bg', on)
}

/** The setting changed or loaded. */
function hsApplyPageBg(on) {
  hsPageBgWatch?.disconnect()
  hsPageBgWatch = null
  if (!on) {
    document.documentElement.classList.remove('hs-page-bg')
    return
  }
  hsPaintPageBg()
  if (typeof MutationObserver === 'undefined') return
  hsPageBgWatch = new MutationObserver(hsPaintPageBg)
  const opt = { attributes: true, attributeFilter: ['class', 'data-theme', 'data-a-theme', 'dark', 'theme'] }
  hsPageBgWatch.observe(document.documentElement, opt)
  if (document.body) hsPageBgWatch.observe(document.body, opt)
}

export { hsApplyPageBg, hsBgLuma, hsHostIsDark }
