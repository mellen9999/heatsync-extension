// list-panel.js — the keyboard list in the pane panel that follows-view.js and saved-view.js share:
// a title + count header, one row per item, a hint line, j/k or arrows to move, Enter / click on the
// selected row to open. Rows are the caller's cells; reverse video on hover and selection is css.
//
//   hsListPanel({ title, hint, rows, row, note, count, onEnter, onKey, onMove, onDone })
//     rows() → items · row(item, i) → [cells] · note() → the line shown when there are no rows
//     count() → header text · onEnter(item) · onKey(e, item) → true when it took the key
//     onMove(sel, len) after a move · onDone() when the panel closes
//   → { render, close } or null when the panel would not open
//
// No import/export: concatenated into the multichat bundle (build.js).

function hsListCell(cls, text) {
  const s = document.createElement('span')
  s.className = cls
  s.textContent = text
  return s
}

/** @param {{title:string,hint:string,rows:()=>any[],row:(it:any,i:number)=>Node[],note:()=>string,count:()=>string,onEnter:(it:any)=>void,onKey?:(e:any,it:any)=>boolean,onMove?:(sel:number,len:number)=>void,onDone?:()=>void,cls?:string}} o */
function hsListPanel({ title, hint, rows, row, note, count, onEnter, onKey, onMove, onDone, cls = '' }) {
  const page = document.createElement('div')
  page.className = `hs-fl ${cls}`.trim()
  const head = document.createElement('div')
  head.className = 'hs-fl-head'
  const counter = hsListCell('hs-fl-count', '')
  head.append(hsListCell('hs-fl-title', title), counter)
  const list = document.createElement('div')
  list.className = 'hs-fl-list'
  page.append(head, list, hsListCell('hs-fl-hint', hint))
  let sel = 0
  const render = () => {
    const items = rows()
    counter.textContent = count()
    sel = Math.min(sel, Math.max(0, items.length - 1))
    if (!items.length) return void list.replaceChildren(hsListCell('hs-fl-note', note()))
    list.replaceChildren(
      ...items.map((it, i) => {
        const el = document.createElement('div')
        el.className = `hs-fl-row${i === sel ? ' hs-fl-sel' : ''}`
        el.append(...row(it, i))
        // a click selects; a click on the selected row opens it, like Enter. Not a dblclick: a finger has
        // none (a second tap in a beat is a zoom), and a double-click is these two clicks anyway.
        el.addEventListener('click', () => {
          if (i === sel) return onEnter(it)
          sel = i
          render()
        })
        return el
      }),
    )
    list.children[sel]?.scrollIntoView?.({ block: 'nearest' })
  }
  const keys = (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return
    // typing is not the list's: a letter in a text box, or half a composed character, goes where it was meant
    const el = e.target
    if (
      e.isComposing ||
      e.keyCode === 229 ||
      el?.isContentEditable ||
      /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName || '')
    )
      return
    const items = rows()
    const move = e.key === 'j' || e.key === 'ArrowDown' ? 1 : e.key === 'k' || e.key === 'ArrowUp' ? -1 : 0
    if (move) {
      sel = Math.max(0, Math.min(items.length - 1, sel + move))
      render()
      onMove?.(sel, items.length)
    } else if (e.repeat) {
      // a held key is a move or nothing: never Enter, unsave or retry over and over
    } else if (e.key === 'Enter' && items[sel]) onEnter(items[sel])
    else if (!onKey?.(e, items[sel])) return
    e.preventDefault()
    e.stopPropagation()
  }
  if (!hsPanePanelOpenWith({ label: title, body: page, buttons: [], onKey: keys, onDone })) return null
  render()
  return { render, close: (restoreRow) => activePanePanel?.finish(false, restoreRow) }
}
