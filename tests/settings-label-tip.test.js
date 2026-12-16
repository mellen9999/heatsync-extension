/**
 * On a touch screen the settings hover tooltip cannot be reached (a finger never hovers), so a tap on a setting's dotted label
 * opens its explanation inside the row, a second tap closes it, another label closes the first, and the tap does not flip the
 * setting. A mouse click is left alone. src/lib/label-tip.js + pointer-kind.js are the site's copies; these run them as the
 * bundle has them (wrapped by scopeSiteModule). scripts/render/settings-label-tip.ts taps a real label in the real panel.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { scopeSiteModule } from '../scripts/lib/scope-site-module.mjs'

const ROOT = join(import.meta.dir, '..')
const lib = (f) => readFileSync(join(ROOT, 'src', 'lib', f), 'utf8')

let win
let doc
let tips
let flips
const finger = () => press('touch')
const mouse = () => press('mouse')
function press(pointerType) {
  const e = new win.Event('pointerdown', { bubbles: true })
  e.pointerType = pointerType
  doc.dispatchEvent(e)
}
const click = (el, detail = 1) =>
  el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true, detail }))
const tipTexts = () => [...doc.querySelectorAll('.hs-label-tip')].map((n) => n.textContent)
const label = (n) => doc.getElementById(`l${n}`)

beforeEach(() => {
  win = new Window()
  doc = win.document
  doc.body.innerHTML = `<div id="root">
    <div class="hs-mc-setting-row" id="r1"><button class="hs-mc-toggle-pill" id="p1"></button><span class="hs-mc-setting-label" id="l1" data-tip="first words">one</span></div>
    <div class="hs-mc-setting-row" id="r2"><button class="hs-mc-toggle-pill"></button><span class="hs-mc-setting-label" id="l2" data-tip="second words">two</span></div>
    <div class="hs-mc-setting-row"><span class="hs-mc-setting-label" id="l3">no tip</span></div>
    <div class="hs-mc-setting-row"><span class="hs-mc-setting-label" id="l4" data-tip="muted words">mute at <input id="n4" type="number" value="25"> users</span></div>
    <div id="hs-settings-tip" class="visible"></div></div>`
  const scope = new Function(
    'document',
    'Element',
    `${scopeSiteModule(lib('pointer-kind.js'), 'hsPointerKind')}
${scopeSiteModule(lib('label-tip.js'), 'hsLabelTip', { lastPointerWasTouch: 'hsPointerKind.lastPointerWasTouch' })}
return hsLabelTip`,
  )(doc, win.Element)
  flips = 0
  // a row's own pill is the one control that flips
  doc.getElementById('root').addEventListener('click', (e) => {
    if (e.target.closest('.hs-mc-toggle-pill')) flips++
  })
  tips = scope.labelTips(doc.getElementById('root'), {
    label: '.hs-mc-setting-label[data-tip]',
    text: (el) => el.dataset.tip || '',
    place: (el, node) => {
      doc.getElementById('hs-settings-tip')?.classList.remove('visible')
      return (el.closest('.hs-mc-setting-row') || el.parentElement).appendChild(node)
    },
  })
  tips.arm()
})
afterEach(() => tips.destroy())

describe('a tap on a setting label (touch)', () => {
  test('opens its tip inside the row, closes on a second tap, never flips anything', () => {
    finger()
    click(label(1))
    expect(tipTexts()).toEqual(['first words'])
    expect(doc.getElementById('r1').lastElementChild.className).toBe('hs-label-tip')
    expect(flips).toBe(0)
    click(label(1))
    expect(tipTexts()).toEqual([])
    expect(flips).toBe(0)
  })

  test('another label closes the first; aria follows', () => {
    finger()
    click(label(1))
    click(label(2))
    expect(tipTexts()).toEqual(['second words'])
    expect(label(1).getAttribute('aria-expanded')).toBe('false')
    expect(label(1).hasAttribute('aria-describedby')).toBe(false)
    expect(label(2).getAttribute('aria-expanded')).toBe('true')
    expect(label(2).getAttribute('aria-describedby')).toBe(doc.querySelector('.hs-label-tip').id)
  })

  test('the floating hover tooltip is dropped when the inline tip opens', () => {
    finger()
    click(label(1))
    expect(doc.getElementById('hs-settings-tip').classList.contains('visible')).toBe(false)
  })

  test('a label with no tip is left alone', () => {
    finger()
    click(label(3))
    expect(tipTexts()).toEqual([])
    expect(label(3).hasAttribute('tabindex')).toBe(false)
  })
})

describe('a label that holds its own control', () => {
  test("stays a plain cell, and a tap into the control is the control's", () => {
    finger()
    expect(label(4).hasAttribute('tabindex')).toBe(false)
    expect(label(4).hasAttribute('role')).toBe(false)
    let reached = 0
    doc.getElementById('n4').addEventListener('click', () => reached++)
    click(doc.getElementById('n4'))
    expect(reached).toBe(1)
    expect(tipTexts()).toEqual([])
  })

  test('its words still open the tip on a tap', () => {
    finger()
    click(label(4))
    expect(tipTexts()).toEqual(['muted words'])
  })
})

describe('mouse and keyboard', () => {
  test('a mouse click shows no tip', () => {
    mouse()
    click(label(1))
    expect(tipTexts()).toEqual([])
  })

  test('the label is reachable and Enter / Space open and close the tip', () => {
    mouse()
    expect(label(1).getAttribute('tabindex')).toBe('0')
    expect(label(1).getAttribute('role')).toBe('button')
    const key = (k) =>
      label(1).dispatchEvent(new win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
    key('Enter')
    expect(tipTexts()).toEqual(['first words'])
    key(' ')
    expect(tipTexts()).toEqual([])
    expect(flips).toBe(0)
  })

  test("Escape closes an open tip and goes no further; with none open it is the panel's", () => {
    mouse()
    const key = (k) =>
      label(1).dispatchEvent(new win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
    let panelSaw = 0
    doc.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') panelSaw++
    })
    key('Enter')
    expect(tipTexts()).toEqual(['first words'])
    key('Escape')
    expect(tipTexts()).toEqual([])
    expect(label(1).getAttribute('aria-expanded')).toBe('false')
    expect(panelSaw).toBe(0)
    key('Escape')
    expect(panelSaw).toBe(1)
  })
})

describe('the panel wires it', () => {
  test('settings-ui arms the labels after a draw and gates the hover tooltip on touch', () => {
    const src = readFileSync(join(ROOT, 'src', 'multichat', 'settings-ui.js'), 'utf8')
    expect(src).toContain('hsLabelTip.labelTips(msgsEl, {')
    expect(src).toContain('_setLabelTips?.arm()')
    expect(src).toContain('if (hsPointerKind.lastPointerWasTouch()) return')
  })
})
