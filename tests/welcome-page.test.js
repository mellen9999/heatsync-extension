/**
 * The welcome page a new install opens: "installed!", one line (open a stream), one close button. Nothing
 * else: people close a wall of words, hiding and showing the chat is taught by the first-run tour, and the
 * popup's "set up heatsync" link goes straight to sign-in. Run for real against happy-dom with the
 * extension apis faked: the language hydrate and the close paths are behaviour, not text.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const ROOT = join(import.meta.dir, '..')
const HTML = readFileSync(join(ROOT, 'chrome', 'welcome.html'), 'utf8')
const JS = readFileSync(join(ROOT, 'src', 'content', 'welcome.js'), 'utf8')
const EN = JSON.parse(readFileSync(join(ROOT, 'src', '_locales', 'en', 'messages.json'), 'utf8'))

const flush = (ms = 5) => new Promise((r) => setTimeout(r, ms))

// the page as the browser builds it: markup, then the script, with the extension apis faked
async function openPage({ closeWorks = true, tab = { id: 7 } } = {}) {
  const win = new Window()
  const doc = win.document
  doc.write(HTML.replace(/<script[^>]*src="welcome.js"[^>]*><\/script>/, ''))
  const calls = { windowClose: 0, removed: [] }
  let closed = false
  const chrome = {
    i18n: { getMessage: (k) => `«${k}»` },
    tabs: {
      getCurrent: async () => (closed ? undefined : tab), // a closed page has no current tab
      remove: async (id) => calls.removed.push(id),
    },
  }
  win.close = () => {
    calls.windowClose++
    if (closeWorks) closed = true // a browser that honours it takes the page with it
  }
  new Function('window', 'document', 'chrome', 'browser', JS)(win, doc, chrome, undefined)
  await flush()
  return { win, doc, calls }
}

describe('welcome page: installed, open a stream, close', () => {
  test('exactly three things: a heading, one line, one close button', async () => {
    const { doc } = await openPage()
    const main = doc.querySelector('main')
    expect([...main.children].map((el) => el.tagName)).toEqual(['H1', 'P', 'BUTTON'])
    expect(doc.querySelectorAll('a, img, footer, ol, ul, h2').length).toBe(0)
    expect(main.children[0].dataset.i18n).toBe('welcome_installed')
    expect(main.children[1].dataset.i18n).toBe('welcome_open')
    expect(main.children[2].id).toBe('hs-close-btn')
    expect(EN.welcome_installed.message).toBe('installed!')
    expect(EN.welcome_open.message).toBe('open any twitch, kick or youtube stream')
    expect(EN.welcome_close.message).toBe('close')
  })

  test('the page speaks the viewer’s language: every string is a catalog key, hydrated', async () => {
    const { doc } = await openPage()
    const keys = [...doc.querySelectorAll('[data-i18n]')].map((el) => el.dataset.i18n)
    expect(keys).toEqual(['welcome_installed', 'welcome_open', 'welcome_close'])
    for (const k of keys) expect(EN[k], k).toBeDefined()
    for (const el of doc.querySelectorAll('[data-i18n]')) expect(el.textContent).toBe(`«${el.dataset.i18n}»`)
  })

  test('close holds the focus from the start', async () => {
    const { doc } = await openPage()
    expect(doc.activeElement.id).toBe('hs-close-btn')
  })

  test('clicking close closes the window', async () => {
    const { doc, calls } = await openPage()
    doc.getElementById('hs-close-btn').click()
    expect(calls.windowClose).toBe(1)
  })

  test('Esc and Enter close it too', async () => {
    for (const key of ['Escape', 'Enter']) {
      const { win, doc, calls } = await openPage()
      doc.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true }))
      expect(calls.windowClose, key).toBe(1)
    }
    const { win, doc, calls } = await openPage()
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    expect(calls.windowClose).toBe(0)
  })

  test('a browser that refuses window.close() still loses the tab: it is removed by id', async () => {
    const { doc, calls } = await openPage({ closeWorks: false })
    doc.getElementById('hs-close-btn').click()
    expect(calls.removed).toEqual([])
    await flush(300)
    expect(calls.removed).toEqual([7])
  })

  test('a browser that honours window.close() leaves nothing for the fallback to remove', async () => {
    const { doc, calls } = await openPage({ closeWorks: true })
    doc.getElementById('hs-close-btn').click()
    await flush(300)
    expect(calls.removed).toEqual([])
  })

  test('the page does not write anything or ask for anything: no storage, no permissions, no sign-in', () => {
    expect(JS).not.toMatch(/storage|permissions|fetch\(|XMLHttpRequest/)
    expect(HTML).not.toMatch(/data-when|heatsync\.org|<a /)
  })

  test('the words the page dropped are gone from the catalog, not left to rot in 34 files', () => {
    for (const k of [
      'welcome_explain',
      'welcome_get_title',
      'welcome_get_1',
      'welcome_get_3',
      'welcome_start_title',
      'welcome_get_2',
      'welcome_s1_t',
      'welcome_s1_tour',
      'welcome_s2_t',
      'welcome_s2_d',
      'welcome_s3_t',
      'welcome_s3_d',
      'welcome_start_1',
      'welcome_optional',
      'welcome_cta_kick',
      'welcome_done_title',
      'welcome_source',
    ]) {
      expect(EN[k], k).toBeUndefined()
    }
  })

  test('hiding and showing the chat is the tour’s job, both halves', () => {
    expect(EN.mc_tour_hide_d.message).toMatch(/hide/)
    expect(EN.mc_tour_hide_d.message).toMatch(/strip/)
    expect(EN.mc_tour_hide_d.message).toMatch(/back/)
  })
})
