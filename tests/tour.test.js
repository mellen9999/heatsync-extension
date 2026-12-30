import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SETTINGS } from '../src/lib/settings-schema.js'
import { mainSource } from './main-src.js'

/**
 * First-run tour card (tour.js): three cards, one idea each (your look, the row menu, how to chat and hide). The look
 * switches are a thin skin over the real settings: every one writes the registry key the settings panel writes. tour.js runs for real against a happy-dom
 * document with the registry, storage and mod caches faked; wiring checks read the sources.
 */
const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const SRC = read('src', 'multichat', 'tour.js')
const FLAT = SRC.replace(/\s+/g, ' ') // the formatter may wrap a row over lines
const MAIN = mainSource()
const SETTINGS_UI = read('src', 'multichat', 'settings-ui.js')
const BUILD = read('build.js')
const EN = JSON.parse(read('src', '_locales', 'en', 'messages.json'))

import { Window } from 'happy-dom'

const def = (key) => SETTINGS.find((s) => s.key === key)
const STEPS = JSON.parse(/const TOUR_STEPS = (\[[^\]]*\])/.exec(SRC)[1].replace(/'/g, '"'))

describe('tour: the switches are the real settings', () => {
  const LOOK = ['hs_page_bg', 'zebra', 'fontSize']

  test('the tour source names exactly the three look rows', () => {
    const named = [...SRC.matchAll(/key: '([A-Za-z_]+)'/g)].map((m) => m[1])
    expect(named).toEqual(LOOK)
    for (const key of LOOK) expect(def(key), key).toBeDefined()
  })

  test("the look rows wear the settings' own labels and keep the shipped defaults", () => {
    for (const key of LOOK) {
      expect(def(key), key).toBeDefined()
      expect(FLAT).toContain(`key: '${key}', labelKey: '${def(key).labelKey}'`)
    }
    expect(def('hs_page_bg').default).toBe(false)
    expect(def('zebra').default).toBe(false)
    expect(def('fontSize').default).toBe(15)
    const sizes = JSON.parse(/sizes: (\[[^\]]*\])/.exec(SRC)[1])
    expect(sizes).toEqual([13, 15])
    for (const px of sizes) expect(def('fontSize').options.map((o) => o.value)).toContain(px)
  })

  test('every string the card and its settings row use exists in en, and no retired card keeps its words', () => {
    const keys = new Set([...SRC.matchAll(/\b(mc_[a-z_0-9]+)\b/g)].map((m) => m[1]).filter((k) => !k.endsWith('_')))
    keys.add('mc_set_tour')
    keys.add('mc_set_tour_tip')
    keys.add('mc_set_tour_btn')
    for (const id of STEPS) {
      keys.add(`mc_tour_${id}_t`)
      if (id !== 'look') keys.add(`mc_tour_${id}_d`)
    }
    for (const k of keys) expect(EN[k], k).toBeDefined()
    for (const id of ['cmd', 'find', 'tabs', 'settings', 'switches']) {
      expect(EN[`mc_tour_${id}_t`], id).toBeUndefined()
      expect(EN[`mc_tour_${id}_d`], id).toBeUndefined()
    }
    for (const k of ['timestamps', 'hover_reply', 'vi', 'mod']) expect(EN[`mc_tour_${k}_tip`], k).toBeUndefined()
  })

  test('the tour is exactly three cards, in order: look, menu, send', () => {
    expect(STEPS).toEqual(['look', 'menu', 'send'])
  })

  test('the cards teach what a new viewer cannot find', () => {
    const body = (id) => EN[`mc_tour_${id}_d`].message
    expect(`${EN.mc_tour_menu_t.message} ${body('menu')}`).toContain('right-click')
    // the welcome page no longer teaches this: the tour does, both halves (the button, the strip back)
    expect(body('send')).toMatch(/hide/)
    expect(body('send')).toMatch(/strip/)
    expect(body('send')).toMatch(/back/)
    // how to send: log in on the platform itself, and no heatsync account (the card is never "type in the box")
    expect(EN.mc_tour_send_t.message).toMatch(/twitch\.tv \/ kick\.com/)
    expect(body('send')).toMatch(/sign in on each site once/)
    expect(body('send')).toMatch(/no account/)
    expect(body('send')).not.toMatch(/type in the box/)
    // and the way on to everything the tour no longer covers
    expect(EN.mc_tour_more.message).toContain('settings')
  })

  test('each teaching card is one or two short lines', () => {
    for (const id of STEPS.slice(1)) {
      expect(EN[`mc_tour_${id}_t`].message.length, `${id} title`).toBeLessThanOrEqual(30)
      expect(EN[`mc_tour_${id}_d`].message.length, `${id} line`).toBeLessThanOrEqual(90)
    }
  })
})

describe('tour: wiring', () => {
  test('tour.js is in the build list, after the pin bar', () => {
    const list = BUILD.slice(BUILD.indexOf('const MULTICHAT_MODULES = ['))
    expect(list.indexOf("'tour.js'")).toBeGreaterThan(list.indexOf("'pin-bar.js'"))
    expect(list.indexOf("'tour.js'")).toBeLessThan(list.indexOf("'settings-ui.js'"))
  })

  test('main.js starts it once at init and re-syncs it on every render', () => {
    expect(MAIN).toContain("if (typeof initTour === 'function') initTour()")
    expect(MAIN).toContain("if (typeof tourSync === 'function') tourSync(id)")
  })

  test('settings › ? carries the "show the tour again" button, and search finds it', () => {
    expect(SETTINGS_UI).toContain('data-action="show-tour"')
    expect(SETTINGS_UI).toContain("action === 'show-tour'")
    expect(SETTINGS_UI).toContain('tourReopen()')
    expect(SETTINGS_UI).toContain('_setHelpActionRows()')
    expect(SETTINGS_UI).toMatch(/hay: '[^']*\btour\b/)
  })

  test('nothing in the card takes focus on its own or listens at the document', () => {
    expect(SRC).not.toMatch(/document\.addEventListener|window\.addEventListener/)
    // .focus() appears exactly three times: back to the composer when the card closes, on an explicit
    // reopen, and when the control the viewer was on hides itself (back on card 1, next on the last)
    expect([...SRC.matchAll(/\.focus\(\)/g)].length).toBe(3)
    // no printable key is bound: the composer owns those
    expect(SRC).not.toMatch(/e\.key === '[a-zA-Z0-9]'/)
  })
})

describe('tour: behavior', () => {
  let win
  let doc
  let store // the fake chrome.storage.local
  let onChanged // listeners
  let values // the fake settings registry
  let sets // every setSetting call, in order
  let toasts
  let tab
  let api

  const fire = (area, changes) => {
    for (const fn of onChanged) fn(changes, area)
  }
  const flush = () => new Promise((r) => setTimeout(r, 5))

  // a fresh module instance, like a fresh page load, over the shared storage
  async function boot({ seen, step, getFails, setFails } = {}) {
    if (seen !== undefined) store.hs_tour_seen = seen
    if (step !== undefined) store.hs_tour_card = typeof step === 'number' ? STEPS[step] : step
    const make = new Function(
      'document',
      't',
      'getSetting',
      'setSetting',
      'MC_WIRE_CTX',
      'scheduleScrollPin',
      'showToast',
      'browser',
      'chrome',
      'cleanup',
      'switchTab',
      'renderSettingsTab',
      `let currentTab = ${JSON.stringify(tab)}
      let isScrolledUp = false
      ${SRC}
      return {
        initTour, tourSync, tourReopen,
        seenNow: () => tourSeen,
      }`,
    )
    const calls = { tabs: [], settingsRenders: 0, pins: 0 }
    const m = make(
      doc,
      (k) => k,
      (k) => values[k],
      (k, v) => {
        sets.push([k, v])
        values[k] = v
        return true
      },
      'ctx-a',
      () => {
        calls.pins++
      },
      (msg, kind) => toasts.push([msg, kind]),
      {
        storage: {
          local: {
            get: async (k) => {
              if (getFails) throw new Error('storage down')
              const out = {}
              for (const key of [].concat(k)) if (key in store) out[key] = store[key]
              return out
            },
            set: async (o) => {
              if (setFails) throw new Error('quota')
              const changes = {}
              for (const [k, v] of Object.entries(o)) {
                changes[k] = { oldValue: store[k], newValue: v }
                store[k] = v
              }
              fire('local', changes)
            },
            remove: async (k) => {
              const changes = {}
              for (const key of [].concat(k)) {
                changes[key] = { oldValue: store[key] }
                delete store[key]
              }
              fire('local', changes)
            },
          },
        },
      },
      { storage: { onChanged: { addListener: (fn) => onChanged.push(fn) } } },
      { addListener: (target, fn) => target.addListener(fn), setTimeout: (fn, ms) => setTimeout(fn, ms) },
      (id) => calls.tabs.push(id),
      () => {
        calls.settingsRenders++
      },
    )
    m.calls = calls
    return m
  }

  const card = () => doc.getElementById('hs-mc-tour')
  const rowEl = (key) => card()?.querySelector(`[data-tour-key="${key}"]`)
  const shown = () => !!card() && !card().hidden
  const btn = (name) => card()?.querySelector(`.hs-mc-tour-${name}`)
  const stepNow = () => Number(card()?.dataset.tourShown)
  const LAST = STEPS.length - 1
  const LOOK_KEYS = ['hs_page_bg', 'zebra', 'fontSize']
  // the card the viewer is on, as they read it
  const reading = () => ({
    n: card().querySelector('.hs-mc-tour-n').textContent,
    title: card().querySelector('.hs-mc-tour-t').textContent,
    line: card().querySelector('.hs-mc-tour-d').hidden ? '' : card().querySelector('.hs-mc-tour-d').textContent,
  })
  // open on the look card, the one that holds the switches
  const bootSwitches = async (opts = {}) => {
    const m = await boot(opts)
    m.initTour()
    await flush()
    return m
  }

  beforeEach(() => {
    win = new Window()
    doc = win.document
    doc.body.innerHTML =
      '<div id="hs-mc-overlay"><div id="hs-mc-pinbar" hidden></div><div id="hs-mc-messages"></div></div>' +
      '<div id="hs-mc-inputbar"><div id="hs-mc-input" contenteditable="true" tabindex="0"></div></div>'
    store = {}
    onChanged = []
    values = {
      hs_page_bg: false,
      zebra: false,
      fontSize: 15,
    }
    sets = []
    toasts = []
    tab = 'live'
    api = null
  })
  afterEach(() => {
    win.close()
  })

  test('first open: the card appears once the flag says unseen, above the pane, never inside it', async () => {
    api = await boot()
    api.initTour()
    expect(card()).toBeNull() // flag not read yet: nothing drawn
    await flush()
    expect(shown()).toBe(true)
    const msgs = doc.getElementById('hs-mc-messages')
    expect(card().nextElementSibling).toBe(msgs)
    expect(msgs.contains(card())).toBe(false)
    expect(doc.getElementById('hs-mc-inputbar').contains(card())).toBe(false)
  })

  test('it never takes focus: the composer keeps it while the card appears', async () => {
    const input = doc.getElementById('hs-mc-input')
    input.focus()
    api = await boot()
    api.initTour()
    await flush()
    expect(shown()).toBe(true)
    expect(doc.activeElement).toBe(input)
  })

  test('an unreadable flag means no card (do not nag when we cannot tell)', async () => {
    api = await boot({ getFails: true })
    api.initTour()
    await flush()
    expect(card()).toBeNull()
    expect(api.seenNow()).toBe(true)
  })

  test('already seen: no card, now or after a render', async () => {
    api = await boot({ seen: true })
    api.initTour()
    await flush()
    api.tourSync('live')
    expect(card()).toBeNull()
  })

  test('the look card holds the three switches, and the other two cards are plain words', async () => {
    api = await boot()
    api.initTour()
    await flush()
    for (let i = 0; i <= LAST; i++) {
      expect(stepNow()).toBe(i)
      const own = i === 0 ? LOOK_KEYS : []
      expect([...card().querySelectorAll('.hs-mc-tour-row')].map((b) => b.dataset.tourKey)).toEqual(LOOK_KEYS)
      for (const b of card().querySelectorAll('.hs-mc-tour-row')) {
        expect(b.hidden, `card ${i + 1} ${b.dataset.tourKey}`).toBe(!own.includes(b.dataset.tourKey))
      }
      expect(card().querySelector('.hs-mc-tour-d').hidden).toBe(own.length > 0)
      if (i < LAST) btn('next').click()
    }
  })

  test('clicking a switch writes the REAL key, both directions, and repaints', async () => {
    api = await bootSwitches()
    for (const key of ['hs_page_bg', 'zebra']) {
      expect(rowEl(key).getAttribute('aria-checked')).toBe('false')
      rowEl(key).click()
      expect(sets.at(-1)).toEqual([key, true])
      expect(rowEl(key).getAttribute('aria-checked')).toBe('true')
      expect(rowEl(key).classList.contains('on')).toBe(true)
      rowEl(key).click()
      expect(sets.at(-1)).toEqual([key, false])
      expect(rowEl(key).getAttribute('aria-checked')).toBe('false')
    }
    expect(sets.length).toBe(4)
  })

  test('a switch flipped in settings (or another tab) shows up on the card', async () => {
    api = await bootSwitches()
    values.zebra = true
    fire('sync', { ui_settings: { oldValue: {}, newValue: { zebra: true } } })
    await flush()
    expect(rowEl('zebra').getAttribute('aria-checked')).toBe('true')
  })

  test('the settings panel is re-rendered when it is the tab on screen, so its switch flips too', async () => {
    tab = 'settings'
    api = await bootSwitches()
    rowEl('zebra').click()
    expect(api.calls.settingsRenders).toBe(1)
  })

  describe('the cards', () => {
    test('card 1 is your look, counted "1/3", with next and skip but no back, and no arrow', async () => {
      api = await boot()
      api.initTour()
      await flush()
      expect(reading()).toEqual({
        n: '1/3',
        title: 'mc_tour_look_t',
        line: '',
      })
      expect(doc.getElementById('hs-mc-tour-arrow')).toBeNull()
      expect(btn('back').hidden).toBe(true)
      expect(btn('next').hidden).toBe(false)
      expect(btn('more').hidden).toBe(true)
      expect(btn('done').textContent).toBe('mc_tour_skip')
    })

    test('next walks every card in order, each with its own words, and the last says "got it"', async () => {
      api = await boot()
      api.initTour()
      await flush()
      const seen = []
      for (let i = 0; i < STEPS.length; i++) {
        seen.push(reading().title)
        expect(reading().n).toBe(`${i + 1}/${STEPS.length}`)
        if (i > 0 && i < LAST) expect(reading().line).toBe(`mc_tour_${STEPS[i]}_d`)
        if (i < LAST) btn('next').click()
      }
      expect(seen).toEqual(STEPS.map((id) => `mc_tour_${id}_t`))
      expect(btn('next').hidden).toBe(true)
      expect(btn('back').hidden).toBe(false)
      expect(btn('more').hidden).toBe(false)
      expect(btn('done').textContent).toBe('mc_tour_done')
    })

    test('back goes back, and cannot go before the first card or past the last', async () => {
      api = await boot()
      api.initTour()
      await flush()
      btn('back').click() // hidden on card 1, but a stray click must be harmless
      expect(stepNow()).toBe(0)
      btn('next').click()
      btn('next').click()
      btn('back').click()
      expect(stepNow()).toBe(1)
    })

    test('progress is remembered: a fresh page load resumes on the card the viewer stopped at', async () => {
      api = await boot()
      api.initTour()
      await flush()
      btn('next').click()
      btn('next').click()
      await flush()
      expect(store.hs_tour_card).toBe('send')
      doc.getElementById('hs-mc-tour')?.remove()
      const again = await boot() // new module instance, same storage
      again.initTour()
      await flush()
      expect(stepNow()).toBe(2)
      expect(reading().n).toBe('3/3')
    })

    test('a saved step that is not a card starts over rather than showing a blank one', async () => {
      for (const bad of [99, -1, 2.5, 'x', null, 'toString']) {
        doc.getElementById('hs-mc-tour')?.remove()
        store = { hs_tour_card: bad }
        const m = await boot()
        m.initTour()
        await flush()
        expect(stepNow(), String(bad)).toBe(0)
      }
    })

    test('a saved card the tour dropped resumes on the next card still in it, never a blank one', async () => {
      // old order: look, menu, cmd, find, tabs, settings, hide, switches ('hide' is now the send card)
      const want = {
        cmd: 'send',
        find: 'send',
        tabs: 'send',
        settings: 'send',
        switches: 'look',
        hide: 'send',
        send: 'send',
        menu: 'menu',
      }
      for (const [saved, landed] of Object.entries(want)) {
        doc.getElementById('hs-mc-tour')?.remove()
        store = { hs_tour_card: saved }
        const m = await boot()
        m.initTour()
        await flush()
        expect(shown(), saved).toBe(true)
        expect(STEPS[stepNow()], saved).toBe(landed)
        expect(reading().title, saved).toBe(`mc_tour_${landed}_t`)
        expect(reading().n, saved).toBe(`${STEPS.indexOf(landed) + 1}/3`)
      }
    })

    test('skip on any card is the same as "got it": seen for good, and the step is forgotten', async () => {
      api = await boot()
      api.initTour()
      await flush()
      btn('next').click()
      btn('next').click()
      await flush()
      expect(store.hs_tour_card).toBe('send')
      btn('done').click()
      await flush()
      expect(shown()).toBe(false)
      expect(store.hs_tour_seen).toBe(true)
      expect('hs_tour_card' in store).toBe(false)
      expect('hs_tour_step' in store).toBe(false)
      doc.getElementById('hs-mc-tour')?.remove()
      const again = await boot()
      again.initTour()
      await flush()
      expect(card()).toBeNull()
    })

    test('a step that cannot be saved is not worth a toast, and the card still moves', async () => {
      api = await boot({ setFails: true })
      api.initTour()
      await flush()
      btn('next').click()
      await flush()
      expect(stepNow()).toBe(1)
      expect(toasts).toEqual([])
    })

    test('the arrow keys go next / back from inside the card, and nothing else is bound', async () => {
      api = await boot()
      api.initTour()
      await flush()
      const key = (k, extra = {}) => {
        const ev = new win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra })
        btn('next').dispatchEvent(ev)
        return ev
      }
      expect(key('ArrowRight').defaultPrevented).toBe(true)
      expect(stepNow()).toBe(1)
      key('ArrowRight')
      key('ArrowLeft')
      expect(stepNow()).toBe(1)
      // a modified arrow belongs to the browser
      expect(key('ArrowRight', { altKey: true }).defaultPrevented).toBe(false)
      expect(stepNow()).toBe(1)
      // letters are the composer's: a printable key does nothing here
      expect(key('n').defaultPrevented).toBe(false)
      expect(key('j').defaultPrevented).toBe(false)
      expect(stepNow()).toBe(1)
    })

    test('in a right-to-left layout the arrows mirror: left is next', async () => {
      doc.getElementById('hs-mc-overlay').dir = 'rtl'
      api = await boot()
      api.initTour()
      await flush()
      btn('next').dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
      expect(stepNow()).toBe(1)
      btn('next').dispatchEvent(
        new win.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
      )
      expect(stepNow()).toBe(0)
    })

    test('a keyboard viewer is never left on a button that just hid itself', async () => {
      api = await boot({ step: LAST - 1 })
      api.initTour()
      await flush()
      btn('next').focus()
      expect(doc.activeElement).toBe(btn('next'))
      btn('next').click() // next hides on the last card: focus moves to the button that is still there
      expect(stepNow()).toBe(LAST)
      expect(doc.activeElement).toBe(btn('done'))
      // and the other end: back hides on the first card, the viewer lands on next
      api = null
      doc.getElementById('hs-mc-tour')?.remove()
      store = {}
      const m = await boot({ step: 1 })
      m.initTour()
      await flush()
      btn('back').focus()
      btn('back').click()
      expect(stepNow()).toBe(0)
      expect(doc.activeElement).toBe(btn('next'))
    })

    test('focus stays in the composer when the viewer clicks through with the mouse elsewhere', async () => {
      const input = doc.getElementById('hs-mc-input')
      input.focus()
      api = await boot()
      api.initTour()
      await flush()
      btn('next').click() // a click never focuses in happy-dom; the composer must still hold focus
      expect(doc.activeElement).toBe(input)
    })

    test('the "more in settings" link is the last card only', async () => {
      api = await boot()
      api.initTour()
      await flush()
      expect(btn('more').hidden).toBe(true)
      for (let i = 0; i < LAST; i++) btn('next').click()
      expect(btn('more').hidden).toBe(false)
    })
  })

  describe('the look card', () => {
    const look = async (opts = {}) => {
      const m = await boot(opts)
      m.initTour()
      await flush()
      return m
    }

    test('opens first, with three rows and no arrow', async () => {
      api = await look()
      expect(stepNow()).toBe(0)
      expect(doc.getElementById('hs-mc-tour-arrow')).toBeNull()
      const shown = [...card().querySelectorAll('.hs-mc-tour-row')]
        .filter((b) => !b.hidden)
        .map((b) => b.dataset.tourKey)
      expect(shown).toEqual(['hs_page_bg', 'zebra', 'fontSize'])
    })

    test('background and stripes write the same keys settings writes, both ways, live', async () => {
      api = await look()
      for (const key of ['hs_page_bg', 'zebra']) {
        rowEl(key).click()
        expect(sets.at(-1)).toEqual([key, true])
        expect(rowEl(key).getAttribute('aria-checked')).toBe('true')
        rowEl(key).click()
        expect(sets.at(-1)).toEqual([key, false])
        expect(rowEl(key).getAttribute('aria-checked')).toBe('false')
      }
    })

    test('text size is one switch between 13px (on) and 15px (off) on the real fontSize key', async () => {
      api = await look()
      expect(rowEl('fontSize').getAttribute('aria-checked')).toBe('false') // 15 ships
      rowEl('fontSize').click()
      expect(sets.at(-1)).toEqual(['fontSize', 13])
      expect(rowEl('fontSize').getAttribute('aria-checked')).toBe('true')
      rowEl('fontSize').click()
      expect(sets.at(-1)).toEqual(['fontSize', 15])
      expect(rowEl('fontSize').getAttribute('aria-checked')).toBe('false')
    })

    test('a size that is neither (say 18) reads off, and one tap lands on 13', async () => {
      values.fontSize = 18
      api = await look()
      expect(rowEl('fontSize').getAttribute('aria-checked')).toBe('false')
      rowEl('fontSize').click()
      expect(sets.at(-1)).toEqual(['fontSize', 13])
    })

    test('a change made in settings shows on the card', async () => {
      api = await look()
      values.zebra = true
      fire('sync', { ui_settings: { oldValue: {}, newValue: { zebra: true } } })
      await flush()
      expect(rowEl('zebra').getAttribute('aria-checked')).toBe('true')
    })

    test('an old saved place (a number) is dropped: the tour starts at the look card', async () => {
      for (const old of [0, 3, 5]) {
        doc.getElementById('hs-mc-tour')?.remove()
        store = { hs_tour_step: old }
        const m = await boot()
        m.initTour()
        await flush()
        expect(stepNow(), String(old)).toBe(0)
        expect('hs_tour_step' in store).toBe(false)
      }
    })

    test('people who finished the tour are not shown it again, new card or not', async () => {
      store = { hs_tour_seen: true, hs_tour_step: 2 }
      api = await look()
      expect(card()).toBeNull()
      expect(store.hs_tour_seen).toBe(true)
    })

    test('the card id is saved, so a reload resumes on the same card', async () => {
      api = await look()
      btn('next').click()
      await flush()
      expect(store.hs_tour_card).toBe('menu')
    })

    test('the arrow keys leave and come back to the look card', async () => {
      api = await look()
      const press = (k) =>
        btn('next').dispatchEvent(new win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
      press('ArrowRight')
      expect(stepNow()).toBe(1)
      press('ArrowLeft')
      expect(stepNow()).toBe(0)
      press('ArrowLeft')
      expect(stepNow()).toBe(0)
    })
  })

  describe('closing it', () => {
    test('"got it" hides the card and stores the flag; a fresh page load never shows it again', async () => {
      api = await boot()
      api.initTour()
      await flush()
      card().querySelector('.hs-mc-tour-done').click()
      await flush()
      expect(shown()).toBe(false)
      expect(store.hs_tour_seen).toBe(true)
      api.tourSync('live')
      expect(shown()).toBe(false)

      doc.getElementById('hs-mc-tour')?.remove()
      const again = await boot() // new module instance, same storage
      again.initTour()
      await flush()
      expect(card()).toBeNull()
    })

    test('Esc closes it for good, the same as "got it"', async () => {
      api = await boot()
      api.initTour()
      await flush()
      const ev = new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      btn('next').dispatchEvent(ev)
      await flush()
      expect(ev.defaultPrevented).toBe(true)
      expect(shown()).toBe(false)
      expect(store.hs_tour_seen).toBe(true)
    })

    test('focus that was in the card goes back to the composer, not nowhere', async () => {
      api = await bootSwitches()
      rowEl('zebra').focus()
      expect(doc.activeElement).toBe(rowEl('zebra'))
      card().querySelector('.hs-mc-tour-done').click()
      expect(doc.activeElement).toBe(doc.getElementById('hs-mc-input'))
    })

    test('closing it in one tab closes it in the others', async () => {
      api = await boot()
      api.initTour()
      await flush()
      fire('local', { hs_tour_seen: { newValue: true } })
      expect(shown()).toBe(false)
    })

    test('a failed save is loud, and the card still closes for this page', async () => {
      api = await boot({ setFails: true })
      api.initTour()
      await flush()
      card().querySelector('.hs-mc-tour-done').click()
      await flush()
      expect(shown()).toBe(false)
      expect(toasts).toEqual([['mc_main_settings_save_failed', 'error']])
    })
  })

  describe('reopening', () => {
    test('"show the tour again" clears the flag, shows the first card, and puts focus on its next button', async () => {
      api = await boot({ seen: true })
      api.initTour()
      await flush()
      expect(card()).toBeNull()
      api.tourReopen()
      await flush()
      expect('hs_tour_seen' in store).toBe(false)
      expect(shown()).toBe(true)
      expect(stepNow()).toBe(0)
      expect(doc.activeElement).toBe(btn('next'))
    })

    test('a reopen starts over from the first card, even from the last, and forgets the saved step', async () => {
      api = await boot({ seen: true, step: 2 })
      api.initTour()
      await flush()
      api.tourReopen()
      await flush()
      expect(stepNow()).toBe(0)
      expect('hs_tour_card' in store).toBe(false)
      expect('hs_tour_step' in store).toBe(false)
    })

    test('after a reopen, "got it" closes it again for good', async () => {
      api = await boot({ seen: true })
      api.initTour()
      await flush()
      api.tourReopen()
      await flush()
      card().querySelector('.hs-mc-tour-done').click()
      await flush()
      expect(store.hs_tour_seen).toBe(true)
      expect(shown()).toBe(false)
    })
  })

  describe('keyboard', () => {
    test('every control is a real button, in order, and none jumps the tab order', async () => {
      api = await bootSwitches()
      const ctl = [...card().querySelectorAll('button')]
      expect(ctl.map((b) => b.className.split(' ')[0])).toEqual([
        'hs-mc-tour-row',
        'hs-mc-tour-row',
        'hs-mc-tour-row',
        'hs-mc-tour-back',
        'hs-mc-tour-next',
        'hs-mc-tour-more',
        'hs-mc-tour-done',
      ])
      for (const b of ctl) {
        expect(b.getAttribute('tabindex')).toBeNull()
        expect(b.type).toBe('button')
      }
      for (const b of card().querySelectorAll('.hs-mc-tour-row')) expect(b.getAttribute('role')).toBe('switch')
    })

    test('Space toggles once, and is claimed so the page does not type it into the composer', async () => {
      api = await bootSwitches()
      const down = new win.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
      rowEl('zebra').dispatchEvent(down)
      expect(down.defaultPrevented).toBe(true)
      expect(sets).toEqual([['zebra', true]])
      const up = new win.KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true })
      rowEl('zebra').dispatchEvent(up)
      expect(up.defaultPrevented).toBe(true)
      expect(sets.length).toBe(1)
      // a held key does not flicker the switch
      const held = new win.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true, repeat: true })
      rowEl('zebra').dispatchEvent(held)
      expect(sets.length).toBe(1)
    })

    test('"more in settings" opens the settings tab', async () => {
      api = await boot({ step: LAST })
      api.initTour()
      await flush()
      card().querySelector('.hs-mc-tour-more').click()
      expect(api.calls.tabs).toEqual(['settings'])
    })
  })

  test('a repaint with nothing changed leaves the DOM alone', async () => {
    api = await bootSwitches()
    const before = rowEl('zebra').firstChild
    api.tourSync('live')
    api.tourSync('live')
    expect(rowEl('zebra').firstChild).toBe(before)
  })

  test('a card left by a dead injection is replaced, not reused', async () => {
    api = await boot()
    api.initTour()
    await flush()
    const old = card()
    old.dataset.hsCtx = 'someone-else'
    api.tourSync('live')
    expect(card()).not.toBe(old)
    expect(doc.querySelectorAll('#hs-mc-tour').length).toBe(1)
  })
})
