/**
 * The picker remembers where you were (picker-memory.js): close it, open it again, and the tab, the
 * search text and the scroll are back. A mouse open moves no focus; a keyboard open (hsPickerMemFocus)
 * puts the search box in focus with its text selected.
 *
 * The multichat files share one scope and have no exports, so the module is carved out and run
 * against a fake panel that holds the boxes, the grids and the listeners.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (f) => readFileSync(join(import.meta.dir, '..', f), 'utf8')

function world() {
  const log = { rendered: [], searched: [], focused: [], selected: [] }
  const els = {}
  const box = (id) =>
    (els[id] = {
      id,
      value: '',
      focus: () => log.focused.push(id),
      select: () => log.selected.push(id),
      getClientRects: () => [{}],
    })
  const grid = (id) => (els[id] = { id, scrollTop: 0 })
  for (const id of ['hs-mc-emote-search', 'hs-mc-emoji-search', 'hs-mc-gif-search']) box(id)
  for (const id of ['hs-mc-emote-grid', 'hs-mc-emoji-grid', 'hs-mc-gif-grid']) grid(id)
  const on = {}
  const picker = {
    querySelector: (s) => els[s.slice(1)] || null,
    addEventListener: (t, fn) => {
      on[t] = fn
    },
  }
  const g = {
    pickerTab: 'emotes',
    _HS_PICKER_CLICK_CTX: 'ctx',
    cleanup: { addEventListener: (el, ev, fn) => el.addEventListener(ev, fn) },
    mcCurrentTyped: '',
    mcCurrentQuery: '',
    mcRerenderSearch: (q) => log.rendered.push(q),
    mcHasExternalSource: () => true,
    mcTriggerProviderSearches: (q) => log.searched.push(q),
    requestAnimationFrame: (fn) => fn(),
  }
  const src = read('src/multichat/picker-memory.js')
  const mem = new Function(
    ...Object.keys(g),
    `${src}
    return { hsWirePickerMem, hsPickerMemFill, hsPickerMemLand, hsPickerMemFocus, hsPickerMem,
      get tab() { return pickerTab }, set tab(v) { pickerTab = v },
      get typed() { return mcCurrentTyped }, get query() { return mcCurrentQuery } }`,
  )(...Object.values(g))
  mem.hsWirePickerMem(picker)
  const type = (id, v) => {
    els[id].value = v
    on.input({ type: 'input', target: els[id] })
  }
  const scroll = (id, top) => {
    els[id].scrollTop = top
    on.scroll({ type: 'scroll', target: els[id] })
  }
  // a rebuilt panel: every box blank, every grid back at the top
  const rebuild = () => {
    for (const e of Object.values(els)) {
      if ('value' in e) e.value = ''
      if ('scrollTop' in e) e.scrollTop = 0
    }
  }
  const reopen = () => {
    mem.hsPickerMemFill(picker)
    mem.hsPickerMemLand(picker)
  }
  return { els, log, mem, picker, type, scroll, rebuild, reopen }
}

describe('picker memory', () => {
  test('close then reopen on a rebuilt panel: query, scroll back; no focus moved', () => {
    const w = world()
    w.type('hs-mc-emote-search', 'Kappa')
    w.scroll('hs-mc-emote-grid', 340)
    w.rebuild()
    w.reopen()
    expect(w.els['hs-mc-emote-search'].value).toBe('Kappa')
    expect(w.els['hs-mc-emote-grid'].scrollTop).toBe(340)
    expect(w.log.rendered).toEqual(['kappa'])
    expect(w.log.searched).toEqual(['kappa'])
    expect(w.mem.typed).toBe('Kappa')
    // a mouse open restores everything and moves no focus
    expect(w.log.focused).toEqual([])
    expect(w.log.selected).toEqual([])
  })

  test('a kept panel is not re-rendered, scroll still comes back', () => {
    const w = world()
    w.type('hs-mc-emote-search', 'pog')
    w.scroll('hs-mc-emote-grid', 90)
    w.els['hs-mc-emote-grid'].scrollTop = 0 // display:none drops the scroll
    w.log.rendered.length = 0
    w.reopen()
    expect(w.log.rendered).toEqual([])
    expect(w.els['hs-mc-emote-grid'].scrollTop).toBe(90)
  })

  test('the open tab decides which box is focused and which grid scrolls', () => {
    const w = world()
    w.type('hs-mc-emoji-search', 'smi')
    w.type('hs-mc-gif-search', 'cat')
    w.scroll('hs-mc-emoji-grid', 200)
    w.scroll('hs-mc-gif-grid', 500)
    w.rebuild()
    w.mem.tab = 'emoji'
    w.reopen()
    expect(w.els['hs-mc-emoji-search'].value).toBe('smi')
    expect(w.els['hs-mc-gif-search'].value).toBe('cat')
    expect(w.els['hs-mc-emoji-grid'].scrollTop).toBe(200)
    expect(w.els['hs-mc-gif-grid'].scrollTop).toBe(0)
    w.mem.hsPickerMemFocus(w.picker)
    expect(w.log.selected.at(-1)).toBe('hs-mc-emoji-search')
    w.mem.tab = 'gifs'
    w.reopen()
    expect(w.els['hs-mc-gif-grid'].scrollTop).toBe(500)
    w.mem.hsPickerMemFocus(w.picker)
    expect(w.log.selected.at(-1)).toBe('hs-mc-gif-search')
    expect(w.log.focused).toEqual(['hs-mc-emoji-search', 'hs-mc-gif-search'])
  })

  test('a keyboard open focuses the box and selects its text; a box not laid out takes nothing', () => {
    const w = world()
    w.type('hs-mc-emote-search', 'Kappa')
    w.reopen()
    expect(w.log.focused).toEqual([])
    w.mem.hsPickerMemFocus(w.picker)
    expect(w.log.focused).toEqual(['hs-mc-emote-search'])
    expect(w.log.selected).toEqual(['hs-mc-emote-search'])
    w.els['hs-mc-emote-search'].getClientRects = () => []
    w.mem.hsPickerMemFocus(w.picker)
    expect(w.log.focused).toEqual(['hs-mc-emote-search'])
  })

  test('typing replaces the selected query; a pick between does not clear it', () => {
    const w = world()
    w.type('hs-mc-emote-search', 'kappa')
    w.rebuild() // a pick moved the recents: the panel rebuilds
    w.reopen()
    expect(w.els['hs-mc-emote-search'].value).toBe('kappa')
    w.rebuild()
    w.reopen() // a second pick, a second reopen
    expect(w.els['hs-mc-emote-search'].value).toBe('kappa')
    // select() + typing replaces the value; the memory follows the box
    w.type('hs-mc-emote-search', 'l')
    w.rebuild()
    w.reopen()
    expect(w.els['hs-mc-emote-search'].value).toBe('l')
  })

  test('emptying the box is the explicit clear: it reopens empty', () => {
    const w = world()
    w.type('hs-mc-emote-search', 'kappa')
    w.type('hs-mc-emote-search', '')
    w.rebuild()
    w.reopen()
    expect(w.els['hs-mc-emote-search'].value).toBe('')
    expect(w.mem.query).toBe('')
    expect(w.log.searched).toEqual([])
  })

  test('wired once per panel, kept in memory only, and in the bundle and both show paths', () => {
    const src = read('src/multichat/picker-memory.js')
    expect(src).not.toMatch(/localStorage|sessionStorage|chrome\.storage/)
    expect(read('build.js')).toContain("'picker-memory.js'")
    const em = read('src/multichat/emotes.js')
    expect(em).toContain('hsWirePickerMem(picker)')
    expect((em.match(/hsPickerMemFill\(picker\)/g) || []).length).toBe(2)
    expect((em.match(/hsPickerMemLand\(picker\)/g) || []).length).toBe(2)
  })
})
