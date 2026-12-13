// A real right-click on text you selected keeps the browser's own menu (copy, search the web for it, translate): a
// row menu in its place takes those away. One rule for the overlay's rows and twitch's and kick's own chat rows
// (build.js LIB_ORDER, LIB_EXTRAS['content.js']), the site's client/utils/native-menu.js. A phone long-press and the
// row keys reach the menus as a dispatched contextmenu (row-mode.js), never a trusted one, so they always get the row
// menu, whatever the press happened to select.

/**
 * @param {MouseEvent} e the contextmenu event
 * @returns {boolean} true when the browser's menu should open instead of ours
 */
export function keepsNativeMenu(e) {
  if (!e?.isTrusted) return false
  const sel = globalThis.getSelection?.()
  if (!sel || sel.isCollapsed || !sel.toString().trim()) return false
  const t = e.target
  if (typeof Node === 'undefined' || !(t instanceof Node)) return false
  for (let i = 0; i < sel.rangeCount; i++) if (sel.getRangeAt(i).intersectsNode(t)) return true
  return false
}
