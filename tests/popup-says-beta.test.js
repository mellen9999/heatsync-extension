// The toolbar popup names its version, and says beta beside it: reverse video (white block, black text), square,
// palette colours only, lowercase. The version is the manifest's (popup.js), written with textContent.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const html = readFileSync(join(root, 'chrome', 'popup.html'), 'utf8')
const js = readFileSync(join(root, 'src', 'content', 'popup.js'), 'utf8')
const css = html.replace(/\/\*[\s\S]*?\*\//g, '')
const rule = (sel) => {
  const i = css.indexOf(`${sel} {`)
  expect(i).toBeGreaterThan(-1)
  return css.slice(i, css.indexOf('}', i))
}

describe('the popup version line', () => {
  test('is the version and a lowercase beta mark', () => {
    expect(html).toContain('<span id="ver-n"></span> <span class="beta">beta</span>')
  })
  test('beta is reverse video: white background, black text, no radius, no new colour', () => {
    const r = rule('.beta')
    expect(r).toMatch(/background:\s*var\(--hs-fg\)/)
    expect(r).toMatch(/color:\s*var\(--hs-bg\)/)
    expect(r).not.toMatch(/radius|gradient|shadow/)
  })
  test('the version comes from the manifest, as text', () => {
    expect(js).toContain("document.getElementById('ver-n')")
    expect(js).toContain('verEl.textContent = chrome.runtime.getManifest().version')
  })
})
