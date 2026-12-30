/**
 * kick-css-fix.js runs at document_start, usually before <head> exists (and, rarely, before <html>).
 * <head> is a direct child of <html> and <html> of the document, so it waits for a child and nothing
 * deeper; with `subtree` on the document it was handed a record for every node kick drew until the
 * head came, and it is only ever one early tick.
 *
 * The REAL file runs in happy-dom with the head (and once the whole <html>) taken away. The stylesheet
 * it then meets must still be swapped for the rewritten copy.
 */
import { afterEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { Window } from 'happy-dom'

const SRC = readFileSync(new URL('../src/content/kick-css-fix.js', import.meta.url), 'utf8')
const HEAVY = '.x:is(:where(.group\\/card):has(:focus) *){display:none}'

let win
afterEach(() => win?.close?.())

function start({ withoutHtml = false, answer = () => HEAVY } = {}) {
  win = new Window({ url: 'https://kick.com/zq7' })
  const document = win.document
  document.documentElement.remove?.()
  if (!withoutHtml) {
    const html = document.createElement('html')
    document.appendChild(html)
  }
  const seen = []
  class SpyObserver extends win.MutationObserver {
    observe(target, opts) {
      seen.push({ target, opts })
      return super.observe(target, opts)
    }
  }
  const asked = []
  const chrome = {
    runtime: {
      sendMessage: async (m) => {
        asked.push(m.url)
        return answer()
      },
    },
  }
  new Function('window', 'document', 'location', 'MutationObserver', 'chrome', 'browser', SRC)(
    win,
    document,
    win.location,
    SpyObserver,
    chrome,
  )
  return { document, seen, asked }
}

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms))

function sheet(document, href = 'https://assets.kick.com/_next/static/css/app.css') {
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = href
  return link
}

test('a head that arrives late is found, and its stylesheet is swapped', async () => {
  const { document, asked } = start()
  expect(document.head).toBeNull()
  const head = document.createElement('head')
  document.documentElement.appendChild(head)
  await tick()
  const link = sheet(document)
  head.appendChild(link)
  await tick(30)
  expect(asked).toEqual([link.href])
  expect(link.disabled).toBe(true)
  expect(head.querySelector('style')?.textContent).toContain(':where(.group\\/card):has(:focus) .x')
})

test('a head that was already there takes its sheets at once', async () => {
  win = new Window({ url: 'https://kick.com/zq7' })
  const link = sheet(win.document)
  win.document.head.appendChild(link)
  const asked = []
  new Function('window', 'document', 'location', 'MutationObserver', 'chrome', 'browser', SRC)(
    win,
    win.document,
    win.location,
    win.MutationObserver,
    {
      runtime: {
        sendMessage: async (m) => {
          asked.push(m.url)
          return HEAVY
        },
      },
    },
  )
  await tick(30)
  expect(asked).toEqual([link.href])
})

test('it waits for a child of <html> and nothing deeper', async () => {
  const { document, seen } = start()
  const waits = seen.filter((s) => s.target === document.documentElement)
  expect(waits.length).toBe(1)
  expect(waits[0].opts.childList).toBe(true)
  expect(waits[0].opts.subtree).toBeFalsy()
  // nothing is ever watched below the head's own children
  for (const s of seen) expect(s.opts.subtree, 'a subtree watch').toBeFalsy()
})

test('even when <html> itself is not there yet', async () => {
  const { document, seen, asked } = start({ withoutHtml: true })
  expect(document.documentElement).toBeNull()
  for (const s of seen) expect(s.opts.subtree, 'a subtree watch').toBeFalsy()
  const html = document.createElement('html')
  document.appendChild(html)
  await tick()
  const head = document.createElement('head')
  html.appendChild(head)
  await tick()
  const link = sheet(document)
  head.appendChild(link)
  await tick(30)
  expect(asked).toEqual([link.href])
  for (const s of seen) expect(s.opts.subtree, 'a subtree watch').toBeFalsy()
})

// the worker's fetch of a sheet can fail (null), and a send to a worker that has nothing to say comes back undefined or throws:
// whichever it is, kick keeps its own sheet. A switched-off link with no copy beside it is a page with a sheet missing.
for (const [name, answer] of [
  ['null', () => null],
  ['nothing', () => undefined],
  ['an empty sheet', () => ''],
  ['a throw', () => Promise.reject(new Error('worker gone'))],
]) {
  test(`a worker that answers ${name} leaves kick's own sheet on`, async () => {
    const { document } = start({ answer })
    const head = document.createElement('head')
    document.documentElement.appendChild(head)
    await tick()
    const link = sheet(document)
    head.appendChild(link)
    await tick(30)
    expect(link.disabled).toBeFalsy()
    expect(head.querySelector('style')).toBeNull()
  })
}

// the worker answers after kick's sheet has loaded (a cached sheet usually has): `disabled` on the link alone leaves that sheet
// in force, so the loaded sheet is switched off too
test('a sheet that loaded before the worker answered is switched off, not just its link', async () => {
  const { document } = start()
  const head = document.createElement('head')
  document.documentElement.appendChild(head)
  await tick()
  const link = sheet(document)
  const loaded = { disabled: false }
  Object.defineProperty(link, 'sheet', { value: loaded })
  head.appendChild(link)
  await tick(30)
  expect(link.disabled).toBe(true)
  expect(loaded.disabled).toBe(true)
})

test('a sheet still loading when the worker answered is switched off when it lands', async () => {
  const { document } = start()
  const head = document.createElement('head')
  document.documentElement.appendChild(head)
  await tick()
  const link = sheet(document)
  head.appendChild(link)
  await tick(30)
  expect(link.disabled).toBe(true)
  const landed = { disabled: false }
  Object.defineProperty(link, 'sheet', { value: landed })
  link.dispatchEvent(new win.Event('load'))
  expect(landed.disabled).toBe(true)
})
