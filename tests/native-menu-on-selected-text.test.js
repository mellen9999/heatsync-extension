// a right-click on text you selected keeps the browser's menu (copy, search for it); anything else,
// and every dispatched contextmenu (a phone long-press, the row keys), gets the row menu
import { beforeEach, describe, expect, it } from 'bun:test'
import { Window } from 'happy-dom'
import { keepsNativeMenu } from '../src/lib/native-menu.js'

const win = new Window()
globalThis.Node = win.Node
globalThis.getSelection = () => win.document.getSelection()
const doc = win.document
const click = (target, trusted = true) => ({ isTrusted: trusted, target })

describe('keepsNativeMenu', () => {
  let row
  let other
  beforeEach(() => {
    doc.body.innerHTML =
      '<div class="hs-mc-msg"><span>look at this line</span></div><div class="hs-mc-msg"><span>another one</span></div>'
    ;[row, other] = doc.querySelectorAll('span')
    doc.getSelection().removeAllRanges()
  })
  const select = (el) => {
    const r = doc.createRange()
    r.selectNodeContents(el)
    doc.getSelection().addRange(r)
  }

  it('a real right-click on the selected words keeps the browser menu', () => {
    select(row)
    expect(keepsNativeMenu(click(row))).toBe(true)
    expect(keepsNativeMenu(click(row.firstChild))).toBe(true)
  })

  it('no selection, or a click on another row: the row menu', () => {
    expect(keepsNativeMenu(click(row))).toBe(false)
    select(row)
    expect(keepsNativeMenu(click(other))).toBe(false)
  })

  it('a dispatched contextmenu (long-press, row keys) always gets the row menu', () => {
    select(row)
    expect(keepsNativeMenu(click(row, false))).toBe(false)
  })
})
