// page-menu — a right-click menu on a platform's own chat page (twitch, kick, youtube). A right-click there never
// acts at once: it opens this, and what it used to do (block, unblock, remove from your set) is a row in it.
// rows: [{ act, label, fn }] with the action id the shared colour map knows (shared/menu-actions.vectors.json);
// a row's number (1-9) or a click runs it, esc or a click outside shuts it. One at a time.
const HS_PAGE_MENU_KIND = { copy_name: 'copy', open: 'open' }

/**
 * @param {number} x
 * @param {number} y
 * @param {string} header what the menu is about (the emote's name)
 * @param {{ act: string, label: string, fn: () => unknown }[]} rows
 * @param {AbortSignal} [signal] shuts it when the page's script is torn down
 */
function hsPageMenu(x, y, header, rows, signal) {
  document.getElementById('hs-page-menu')?.remove()
  if (!document.getElementById('hs-page-menu-css')) {
    const css = document.createElement('style')
    css.id = 'hs-page-menu-css'
    css.textContent =
      '#hs-page-menu{position:fixed;z-index:2147483647;min-width:150px;max-width:300px;padding:2px 0;border:1px solid var(--hs-fg);border-radius:0;background:var(--hs-bg);color:var(--hs-fg);font:13px monospace;outline:0}' +
      '#hs-page-menu .hs-pm-head{padding:4px 10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '#hs-page-menu .hs-pm-item{display:flex;justify-content:space-between;gap:8px;padding:6px 10px;cursor:pointer;user-select:none;font-weight:bold}' +
      '#hs-page-menu .hs-pm-copy{color:var(--hs-green)}#hs-page-menu .hs-pm-open{color:var(--hs-cyan)}' +
      '#hs-page-menu .hs-pm-item:hover{background:var(--hs-fg);color:var(--hs-bg)}'
    ;(document.head || document.documentElement).appendChild(css)
  }
  const menu = document.createElement('div')
  menu.id = 'hs-page-menu'
  menu.tabIndex = -1
  menu.setAttribute('role', 'menu')
  menu.addEventListener('contextmenu', (e) => e.preventDefault())
  const head = document.createElement('div')
  head.className = 'hs-pm-head'
  head.textContent = header
  menu.appendChild(head)
  const keys = {}
  rows.forEach((row, i) => {
    const item = document.createElement('div')
    item.className = `hs-pm-item hs-pm-${HS_PAGE_MENU_KIND[row.act] || 'plain'}`
    item.setAttribute('role', 'menuitem')
    const label = document.createElement('span')
    label.textContent = row.label
    item.appendChild(label)
    if (i < 9) {
      const k = document.createElement('span')
      k.textContent = String(i + 1)
      item.appendChild(k)
      keys[String(i + 1)] = row.fn
    }
    item.addEventListener('click', () => {
      shut()
      row.fn()
    })
    menu.appendChild(item)
  })
  const down = (e) => {
    if (!menu.contains(e.target)) shut()
  }
  const key = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      shut()
    } else if (keys[e.key]) {
      e.preventDefault()
      const fn = keys[e.key]
      shut()
      fn()
    }
  }
  function shut() {
    menu.remove()
    document.removeEventListener('mousedown', down, true)
    document.removeEventListener('keydown', key, true)
    window.removeEventListener('blur', shut)
    signal?.removeEventListener('abort', shut)
  }
  menu.style.visibility = 'hidden'
  document.body.appendChild(menu)
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 4))}px`
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 4))}px`
  menu.style.visibility = ''
  setTimeout(() => {
    if (!menu.isConnected) return
    document.addEventListener('mousedown', down, true)
    document.addEventListener('keydown', key, true)
    window.addEventListener('blur', shut, { once: true })
    signal?.addEventListener('abort', shut, { once: true })
  }, 0)
}
