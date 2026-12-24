import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MERGED_ROWS, mergedWrites, SETTINGS } from '../src/lib/settings-schema.js'
import { mainSource } from './main-src.js'

/**
 * First-run tour card (tour.js): eight cards, one idea each (your look, the row menu, commands, search, tabs,
 * settings, hide and show, then four switches). The switches are a thin skin over the real settings: every one
 * writes the registry key the settings panel writes. tour.js runs for real against a happy-dom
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
const MOD_TOOLBAR = read('src', 'multichat', 'mod-toolbar.js')
const CATALOG = MOD_TOOLBAR.slice(MOD_TOOLBAR.indexOf('const MOD_BUTTON_CATALOG = {'), MOD_TOOLBAR.indexOf('\n}\n'))
const CATALOG_IDS = [...CATALOG.matchAll(/^ {2}([a-z_0-9]+): \{/gm)].map((m) => m[1])

import { Window } from 'happy-dom'

const def = (key) => SETTINGS.find((s) => s.key === key)
const STEPS = JSON.parse(/const TOUR_STEPS = (\[[^\]]*\])/.exec(SRC)[1].replace(/'/g, '"'))

describe('tour: the switches are the real settings', () => {
  const ROWS = ['clock', 'hoverReply', 'viMode', 'hs_mod_toolbar_buttons']
  const LOOK = ['hs_page_bg', 'zebra', 'fontSize']

  test('every row key is a registry key, and the tour source names exactly these', () => {
    // the clock is the settings' merged row (off, 24h, 12h), the others are registry keys
    for (const key of ROWS) expect(key === 'clock' ? MERGED_ROWS.clock : def(key), key).toBeDefined()
    const named = [...SRC.matchAll(/key: ('[A-Za-z_]+'|TOUR_MOD_KEY)/g)].map((m) => m[1])
    expect(named.length).toBe(ROWS.length + LOOK.length)
    for (const key of LOOK) expect(named).toContain(`'${key}'`)
    expect(SRC).toContain("const TOUR_MOD_KEY = 'hs_mod_toolbar_buttons'")
    for (const key of ROWS.slice(0, 3)) expect(named).toContain(`'${key}'`)
  })

  test('the tour offers three opt-ins that ship off, and hover copy + reply, which ships on (12-06) and is one tap to turn off', () => {
    expect(def('timestamps').default).toBe(false)
    expect(MERGED_ROWS.clock.default).toBe('off')
    expect(def('hoverReply').default).toBe(true)
    expect(def('viMode').default).toBe(false)
    expect(def('hs_mod_toolbar_buttons').default).toEqual([])
  })

  test("each row wears the settings' own label, so the two places read the same", () => {
    for (const key of ROWS) {
      const label = key === 'clock' ? MERGED_ROWS.clock.labelKey : def(key).labelKey
      expect(FLAT).toContain(
        `key: ${key === 'hs_mod_toolbar_buttons' ? 'TOUR_MOD_KEY' : `'${key}'`},${key === 'clock' ? ' merged: true,' : ''} labelKey: '${label}'`,
      )
      expect(EN[label], label).toBeDefined()
    }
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

  test('the mod starter set is real buttons, from the catalog and the settings options', () => {
    const starter = JSON.parse(/const TOUR_MOD_STARTER = (\[[^\]]*\])/.exec(SRC)[1].replace(/'/g, '"'))
    expect(starter.length).toBeGreaterThan(0)
    const options = def('hs_mod_toolbar_buttons').options.map((o) => o.value)
    for (const id of starter) {
      expect(CATALOG_IDS, id).toContain(id)
      expect(options, id).toContain(id)
    }
  })

  test('every string the card and its settings row use exists in en', () => {
    const keys = new Set([...SRC.matchAll(/\b(mc_[a-z_0-9]+)\b/g)].map((m) => m[1]).filter((k) => !k.endsWith('_')))
    keys.add('mc_set_tour')
    keys.add('mc_set_tour_tip')
    keys.add('mc_set_tour_btn')
    for (const id of STEPS) {
      keys.add(`mc_tour_${id}_t`)
      if (id !== 'look' && id !== STEPS.at(-1)) keys.add(`mc_tour_${id}_d`)
    }
    for (const k of keys) expect(EN[k], k).toBeDefined()
  })

  test('the cards teach what the audit said a new viewer cannot find', () => {
    expect(STEPS).toEqual(['look', 'menu', 'cmd', 'find', 'tabs', 'settings', 'hide', 'switches'])
    const body = (id) => EN[`mc_tour_${id}_d`].message
    expect(body('menu')).toMatch(/right-click|menu/)
    expect(`${EN.mc_tour_menu_t.message} ${body('menu')}`).toContain('right-click')
    expect(`${EN.mc_tour_cmd_t.message} ${body('cmd')}`).toContain('/help')
    expect(body('find') + EN.mc_tour_find_t.message).toMatch(/search|find/)
    expect(body('tabs')).toContain('alt+1')
    expect(body('tabs')).toContain('alt+9')
    expect(body('tabs')).toContain('+')
    expect(body('settings')).toContain('⚙')
    // the welcome page no longer teaches this: the tour does, both halves (the button, the strip back)
    expect(body('hide')).toMatch(/hide/)
    expect(body('hide')).toMatch(/strip/)
    expect(body('hide')).toMatch(/back/)
  })

  test('the find card teaches the keys that open the filter box (it is hidden by default), in every language, and keeps its arrow for when it is showing', () => {
    expect(EN.mc_tour_find_d.message).toContain('ctrl+f')
    expect(EN.mc_tour_find_d.message).toContain('/')
    expect(EN.mc_tour_find_d.message).not.toContain('at the top')
    for (const l of readdirSync(join(ROOT, 'src', '_locales'))) {
      const m = JSON.parse(read('src', '_locales', l, 'messages.json')).mc_tour_find_d.message
      expect(m, l).toContain('ctrl+f')
      expect(m, l).toContain('/')
    }
    // no arrow at a hidden box (display none has no size, tour-arrow.test.js); with the setting on or the box opened it points at it
    expect(SRC).toContain("find: '#hs-mc-search-bar'")
  })

  test('each teaching card is one or two short lines', () => {
    for (const id of STEPS.slice(1, -1)) {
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
  let modTwitch
  let modKick
  let modYt
  let rooms
  let modAsks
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
      'getMerged',
      'setMerged',
      'MERGED_ROWS',
      'MC_WIRE_CTX',
      'scheduleScrollPin',
      'showToast',
      'browser',
      'chrome',
      'cleanup',
      'pinRoomsFor',
      'isModForSync',
      'isKickModForSync',
      'isYtModForSync',
      'isModFor',
      'isKickModFor',
      'switchTab',
      'renderSettingsTab',
      `let currentTab = ${JSON.stringify(tab)}
      let isScrolledUp = false
      ${SRC}
      return {
        initTour, tourSync, tourReopen,
        setTab: (v) => { currentTab = v },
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
      (id) => MERGED_ROWS[id].read((k) => values[k]),
      // the real rule for what a merged row writes, each key written like any setting
      (id, v) => {
        const writes = mergedWrites(id, v, (k) => values[k])
        if (!writes) return false
        for (const [k, w] of Object.entries(writes)) {
          sets.push([k, w])
          values[k] = w
        }
        return true
      },
      MERGED_ROWS,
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
      () => rooms,
      (c) => modTwitch.has(c),
      (c) => modKick.has(c),
      () => modYt,
      async (c) => {
        modAsks.push(c)
        return modTwitch.has(c)
      },
      async (c) => modKick.has(c),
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
  // start on the switches card (the one the old tour was all about)
  const bootSwitches = async (opts = {}) => {
    const m = await boot({ ...opts, step: LAST })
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
      timestamps: false,
      timestampFormat: '24h',
      hoverReply: false,
      viMode: false,
      hs_mod_toolbar_buttons: [],
    }
    sets = []
    toasts = []
    tab = 'live'
    modTwitch = new Set()
    modKick = new Set()
    modYt = false
    rooms = ['twitch/somechan']
    modAsks = []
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

  test('four rows: the clock, copy + reply, vim, and the mod row only for mods', async () => {
    api = await bootSwitches()
    const keys = [...card().querySelectorAll('.hs-mc-tour-row')].map((b) => b.dataset.tourKey)
    expect(keys).toEqual(['hs_page_bg', 'zebra', 'fontSize', 'clock', 'hoverReply', 'viMode', 'hs_mod_toolbar_buttons'])
    expect(rowEl('clock').hidden).toBe(false)
    expect(rowEl('hs_mod_toolbar_buttons').hidden).toBe(true)
  })

  test('switches live on the look card and the last card only: every other card is plain words', async () => {
    api = await boot()
    api.initTour()
    await flush()
    for (let i = 0; i <= LAST; i++) {
      expect(stepNow()).toBe(i)
      const own = i === 0 ? LOOK_KEYS : i === LAST ? ['clock', 'hoverReply', 'viMode'] : []
      for (const b of card().querySelectorAll('.hs-mc-tour-row')) {
        expect(b.hidden, `card ${i + 1} ${b.dataset.tourKey}`).toBe(!own.includes(b.dataset.tourKey))
      }
      expect(card().querySelector('.hs-mc-tour-d').hidden).toBe(own.length > 0)
      if (i < LAST) btn('next').click()
    }
  })

  test('clicking a switch writes the REAL key, both directions, and repaints', async () => {
    api = await bootSwitches()
    for (const key of ['hoverReply', 'viMode']) {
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

  test('the clock row is the settings clock: one tap goes off, 24h, 12h, off, and writes every key it sets', async () => {
    api = await bootSwitches()
    const word = () => rowEl('clock').firstChild.textContent
    expect([rowEl('clock').getAttribute('aria-checked'), word()]).toEqual(['false', 'mc_cm_off'])
    rowEl('clock').click()
    expect(sets).toEqual([
      ['timestamps', true],
      ['timestampFormat', '24h'],
    ])
    expect([rowEl('clock').getAttribute('aria-checked'), word()]).toEqual(['true', '24h'])
    rowEl('clock').click()
    expect(sets.slice(2)).toEqual([
      ['timestamps', true],
      ['timestampFormat', '12h'],
    ])
    // 24h to 12h is still "on": the word moves, the switch does not
    expect([rowEl('clock').getAttribute('aria-checked'), word()]).toEqual(['true', '12h'])
    rowEl('clock').click()
    expect(sets.at(-1)).toEqual(['timestamps', false])
    expect([rowEl('clock').getAttribute('aria-checked'), word()]).toEqual(['false', 'mc_cm_off'])
    // off keeps the chosen clock for the next time it is on
    expect(values.timestampFormat).toBe('12h')
  })

  test('a switch flipped in settings (or another tab) shows up on the card', async () => {
    api = await bootSwitches()
    values.timestamps = true
    fire('sync', { ui_settings: { oldValue: {}, newValue: { timestamps: true } } })
    await flush()
    expect(rowEl('clock').getAttribute('aria-checked')).toBe('true')
    values.hs_mod_toolbar_buttons = ['ban']
    fire('local', { hs_mod_toolbar_buttons: { newValue: ['ban'] } })
    await flush()
    // the mod row stays hidden for a non-mod, but its state is kept current
    expect(rowEl('hs_mod_toolbar_buttons').getAttribute('aria-checked')).toBe('true')
  })

  test('the settings panel is re-rendered when it is the tab on screen, so its switch flips too', async () => {
    tab = 'settings'
    rooms = []
    api = await bootSwitches()
    rowEl('hoverReply').click()
    expect(api.calls.settingsRenders).toBe(1)
  })

  describe('the cards', () => {
    test('card 1 is your look, counted "1/8", with next and skip but no back, and no arrow', async () => {
      api = await boot()
      api.initTour()
      await flush()
      expect(reading()).toEqual({
        n: '1/8',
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
      expect(store.hs_tour_card).toBe('cmd')
      doc.getElementById('hs-mc-tour')?.remove()
      const again = await boot() // new module instance, same storage
      again.initTour()
      await flush()
      expect(stepNow()).toBe(2)
      expect(reading().n).toBe('3/8')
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

    test('skip on any card is the same as "got it": seen for good, and the step is forgotten', async () => {
      api = await boot()
      api.initTour()
      await flush()
      btn('next').click()
      btn('next').click()
      await flush()
      expect(store.hs_tour_card).toBe('cmd')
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

    test('the mod question is asked only once the switches card is on screen', async () => {
      modTwitch.add('somechan')
      api = await boot()
      api.initTour()
      await flush()
      expect(modAsks).toEqual([]) // six cards before it: no network for a row nobody can see
      for (let i = 0; i < LAST; i++) btn('next').click()
      await flush()
      expect(modAsks).toEqual(['somechan'])
      expect(rowEl('hs_mod_toolbar_buttons').hidden).toBe(false)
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

  describe('the mod row', () => {
    test('a twitch mod sees it; it writes the starter list, and off clears the list', async () => {
      modTwitch.add('somechan')
      api = await bootSwitches()
      const row = rowEl('hs_mod_toolbar_buttons')
      expect(row.hidden).toBe(false)
      row.click()
      expect(sets.at(-1)[0]).toBe('hs_mod_toolbar_buttons')
      expect(sets.at(-1)[1]).toEqual(['delete_message', 'timeout_10m', 'ban'])
      expect(row.getAttribute('aria-checked')).toBe('true')
      row.click()
      expect(sets.at(-1)).toEqual(['hs_mod_toolbar_buttons', []])
      expect(row.getAttribute('aria-checked')).toBe('false')
    })

    test('a kick mod sees it too (kick rooms ask the kick cache)', async () => {
      rooms = ['kick/some-slug']
      modKick.add('some-slug')
      api = await bootSwitches()
      expect(rowEl('hs_mod_toolbar_buttons').hidden).toBe(false)
    })

    test('a youtube-only mod sees it (no pin rooms, the youtube mod flag decides)', async () => {
      rooms = []
      modYt = true
      api = await bootSwitches()
      expect(rowEl('hs_mod_toolbar_buttons').hidden).toBe(false)
    })

    test('a viewer who mods a DIFFERENT channel does not see it here', async () => {
      modTwitch.add('elsewhere')
      api = await bootSwitches()
      expect(rowEl('hs_mod_toolbar_buttons').hidden).toBe(true)
    })

    test('a cold cache answers late: the row appears when the answer lands, and follows the tab', async () => {
      api = await bootSwitches()
      expect(rowEl('hs_mod_toolbar_buttons').hidden).toBe(true)
      modTwitch.add('somechan')
      // same tab, inside the retry window: nothing re-asked, but a tab change re-asks at once
      api.setTab('other')
      rooms = ['twitch/somechan']
      api.tourSync('other')
      await flush()
      expect(rowEl('hs_mod_toolbar_buttons').hidden).toBe(false)
      rooms = ['twitch/nomod']
      api.setTab('third')
      api.tourSync('third')
      await flush()
      expect(rowEl('hs_mod_toolbar_buttons').hidden).toBe(true)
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
      rowEl('viMode').focus()
      expect(doc.activeElement).toBe(rowEl('viMode'))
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
      api = await boot({ seen: true, step: 4 })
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
      modTwitch.add('somechan')
      api = await bootSwitches()
      const ctl = [...card().querySelectorAll('button')]
      expect(ctl.map((b) => b.className.split(' ')[0])).toEqual([
        'hs-mc-tour-row',
        'hs-mc-tour-row',
        'hs-mc-tour-row',
        'hs-mc-tour-row',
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
      rowEl('hoverReply').dispatchEvent(down)
      expect(down.defaultPrevented).toBe(true)
      expect(sets).toEqual([['hoverReply', true]])
      const up = new win.KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true })
      rowEl('hoverReply').dispatchEvent(up)
      expect(up.defaultPrevented).toBe(true)
      expect(sets.length).toBe(1)
      // a held key does not flicker the switch
      const held = new win.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true, repeat: true })
      rowEl('hoverReply').dispatchEvent(held)
      expect(sets.length).toBe(1)
    })

    test('"more in settings" opens the settings tab', async () => {
      api = await bootSwitches()
      card().querySelector('.hs-mc-tour-more').click()
      expect(api.calls.tabs).toEqual(['settings'])
    })
  })

  test('a repaint with nothing changed leaves the DOM alone', async () => {
    api = await bootSwitches()
    const before = rowEl('viMode').firstChild
    api.tourSync('live')
    api.tourSync('live')
    expect(rowEl('viMode').firstChild).toBe(before)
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
