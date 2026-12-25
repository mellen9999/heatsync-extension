import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const rd = (...p) => readFileSync(join(import.meta.dir, '..', ...p), 'utf8')

let win = null
afterEach(() => win?.happyDOM.close())

/** the real vi-mode.js over a live composer, vi on, in insert mode */
function boot() {
  win = new Window({ url: 'https://www.twitch.tv/x' })
  const doc = win.document
  win.localStorage.setItem('heatsync-extension-settings', JSON.stringify({ viMode: true }))
  new Function(
    'window',
    'document',
    'localStorage',
    'location',
    'Node',
    'Event',
    'KeyboardEvent',
    'browser',
    'chrome',
    rd('src', 'content', 'vi-mode.js'),
  )(win, doc, win.localStorage, win.location, win.Node, win.Event, win.KeyboardEvent, undefined, undefined)
  if (doc.readyState === 'loading') doc.dispatchEvent(new win.Event('DOMContentLoaded'))

  const input = doc.createElement('input')
  input.id = 'hs-mc-input'
  doc.body.appendChild(input)
  input.focus()
  input.dispatchEvent(new win.FocusEvent('focusin', { bubbles: true }))
  input.value = 'hello Kappa'
  input.setSelectionRange(11, 11)

  const heard = []
  input.addEventListener('keydown', (e) => heard.push(e.key))
  const press = (key) => input.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  const normal = () => input.classList.contains('hs-vi-normal')
  return { doc, input, heard, press, normal }
}

describe('vi mode: one Escape reaches normal mode', () => {
  test('with an overlay owning Escape: normal mode, and the overlay hears the same press', () => {
    const { input, heard, press, normal } = boot()
    let open = true
    win.__hsEscOwned = () => open
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') open = false
    })
    press('Escape')
    expect(normal()).toBe(true)
    expect(heard).toEqual(['Escape'])
    expect(open).toBe(false)
  })

  // the report: vi on, part of an emote name, Tab completes it, one Escape
  test('after a Tab completion: one Escape is normal mode and the emote stays', async () => {
    const { doc, input: plain } = boot()
    plain.remove()
    const box = doc.createElement('div')
    box.id = 'hs-mc-input'
    box.setAttribute('contenteditable', 'true')
    box.textContent = 'hi Kap'
    doc.body.appendChild(box)
    box.focus()
    box.dispatchEvent(new win.FocusEvent('focusin', { bubbles: true }))

    // the composer's own predicate, over the state a Tab leaves behind
    const src = rd('src', 'multichat', 'input.js')
    const from = src.indexOf('window.__hsEscOwned = () => {')
    const predicate = src.slice(from, src.indexOf('\n}\n', from) + 3)
    const closed = { active: false }
    const ac = { active: false }
    new Function(
      'window',
      'document',
      'emojiAcState',
      'mentionAcState',
      'slashAcState',
      'acState',
      'replyState',
      'quoteState',
      predicate,
    )(win, doc, closed, closed, closed, ac, null, null)

    box.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault()
        box.textContent = 'hi Kappa '
        ac.active = true
      } else if (e.key === 'Escape') ac.active = false
    })
    const press = (key) => box.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))

    press('Tab')
    expect(win.__hsEscOwned()).toBe(true)
    press('Escape')
    expect(box.classList.contains('hs-vi-normal')).toBe(true)
    expect(ac.active).toBe(false)
    await new Promise((r) => setTimeout(r)) // the cursor resync after the overlay closed
    expect(box.classList.contains('hs-vi-normal')).toBe(true)
    expect(box.textContent).toBe('hi Kappa ')
  })

  test('the next key after that Escape is a motion, not text', () => {
    const { input, press } = boot()
    win.__hsEscOwned = () => true
    press('Escape')
    press('0')
    expect(input.selectionStart).toBe(0)
    expect(input.value).toBe('hello Kappa')
  })

  test('nothing open: normal mode, key kept to vi, kick / youtube popups told to close', () => {
    const { doc, heard, press, normal } = boot()
    let told = 0
    doc.addEventListener('heatsync-vi-escape', () => told++)
    press('Escape')
    expect(normal()).toBe(true)
    expect(heard).toEqual([])
    expect(told).toBe(1)
  })

  test('each native popup owner closes on that signal', () => {
    expect(rd('src/content/kick-autocomplete-hook.js')).toContain("'heatsync-vi-escape', hideEmoteDropdown")
    expect(rd('src/content/youtube-content.js')).toContain("'heatsync-vi-escape', hideAutocomplete")
    expect(rd('src/content/content.js')).toContain("'heatsync-vi-escape', resetTabComplete")
  })
})
