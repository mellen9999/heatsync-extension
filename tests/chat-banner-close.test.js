// The × on the live prediction / poll banner row: it hides THAT prediction or poll (by id) from the banner
// only, never opens the predictions view, never touches a bet or vote, and survives a reload via storage.local
// (last 20 ids). Runs the real banner code + the real shared × glyph on happy-dom; a "reload" is a fresh
// module state over the same stored ids.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const ROOT = join(import.meta.dir, '..')
const API = readFileSync(join(ROOT, 'src', 'multichat', 'twitch-api.js'), 'utf8')
const GLYPH = readFileSync(join(ROOT, 'src', 'multichat', 'x-glyph.js'), 'utf8')
const CLOSE = readFileSync(join(ROOT, 'src', 'multichat', 'banner-close.js'), 'utf8')
const FN = `${API.slice(API.indexOf('function updateChatBanners('), API.indexOf('// Called from main.js hermes event handler'))}\n${CLOSE}`
const KEY = 'hs_banner_closed_v1'

const tick = () => new Promise((r) => setTimeout(r, 0))
const pred = (id, status = 'ACTIVE') => ({
  prediction: {
    id,
    title: `q ${id}`,
    status,
    createdAt: new Date().toISOString(),
    outcomes: [
      { id: 'a', title: 'yes', totalPoints: 30 },
      { id: 'b', title: 'no', totalPoints: 70 },
    ],
  },
})
const poll = (id) => ({
  id,
  title: `poll ${id}`,
  status: 'ACTIVE',
  choices: [{ title: 'x', votes: { totalCount: 2 } }],
})

// one page load; `store` is the shared storage.local (a reload keeps it, drops the module state)
async function load(store, { failStorage = false } = {}) {
  const doc = new Window().document
  doc.body.innerHTML = '<div id="hs-mc-overlay"><div id="hs-mc-messages"></div></div>'
  const calls = { opened: 0, sets: [] }
  const browser = {
    storage: {
      local: {
        get: async (k) => {
          if (failStorage) throw new Error('boom')
          return k in store ? { [k]: store[k] } : {}
        },
        set: async (o) => {
          if (failStorage) throw new Error('boom')
          calls.sets.push(o)
          Object.assign(store, o)
        },
      },
    },
  }
  const page = new Function(
    'document',
    't',
    'hermesToggles',
    '_userBets',
    'browser',
    'openPredView',
    '_predictionChannel',
    `${GLYPH}
     let _bannerFingerprint = ''
     let _lastPredResult = null
     let _lastPollData = null
     let _hypeTrainActive = null
     const clearBannerTimers = () => {}
     const _startBannerTimer = () => {}
     const formatPoints = String
     ${FN}
     return { show(p, q) { _lastPredResult = p; _lastPollData = q; updateChatBanners(p, q) } }`,
  )(
    doc,
    (k) => k,
    {},
    new Map(),
    browser,
    () => calls.opened++,
    'chan',
  )
  await tick()
  const q = (sel) => doc.querySelector(sel)
  return { doc, calls, show: page.show, q, x: (kind) => q(`.hs-mc-chat-banner-${kind} .hs-mc-chat-banner-x`) }
}

describe('banner close ×', () => {
  test('each row ends in a real button with a close label, and the glyph is the shared one', async () => {
    const p = await load({})
    p.show(pred('p1'), poll('w1'))
    for (const kind of ['pred', 'poll']) {
      const b = p.x(kind)
      expect(b.tagName).toBe('BUTTON')
      expect(b.getAttribute('aria-label')).toBe('mc_xg_close')
      expect(b.classList.contains('hs-x')).toBe(true)
      expect(b.parentElement.lastElementChild).toBe(b) // the right end of the row
    }
  })

  test('× hides that prediction and does not open the predictions view', async () => {
    const p = await load({})
    p.show(pred('p1'), null)
    p.x('pred').click()
    await tick()
    expect(p.q('.hs-mc-chat-banner-pred')).toBeNull()
    expect(p.calls.opened).toBe(0)
  })

  test('a click on the row itself still opens the view', async () => {
    const p = await load({})
    p.show(pred('p1'), null)
    p.q('.hs-mc-chat-banner-pred').click()
    expect(p.calls.opened).toBe(1)
  })

  test('the next prediction (a new id) shows normally, and the same id stays hidden on refetch', async () => {
    const p = await load({})
    p.show(pred('p1'), null)
    p.x('pred').click()
    await tick()
    p.show(pred('p1', 'LOCKED'), null)
    expect(p.q('.hs-mc-chat-banner-pred')).toBeNull()
    p.show(pred('p2'), null)
    expect(p.q('.hs-mc-chat-banner-pred')?.textContent).toContain('q p2')
  })

  test('closing the prediction leaves the poll row; closing the poll leaves the prediction', async () => {
    const p = await load({})
    p.show(pred('p1'), poll('w1'))
    p.x('pred').click()
    await tick()
    expect(p.q('.hs-mc-chat-banner-pred')).toBeNull()
    expect(p.q('.hs-mc-chat-banner-poll')).not.toBeNull()
    const q = await load({})
    q.show(pred('p1'), poll('w1'))
    q.x('poll').click()
    await tick()
    expect(q.q('.hs-mc-chat-banner-poll')).toBeNull()
    expect(q.q('.hs-mc-chat-banner-pred')).not.toBeNull()
  })

  test('poll: × hides it without opening the view; a new poll id shows', async () => {
    const p = await load({})
    p.show(null, poll('w1'))
    p.x('poll').click()
    await tick()
    expect(p.q('.hs-mc-chat-banner-poll')).toBeNull()
    expect(p.calls.opened).toBe(0)
    p.show(null, poll('w2'))
    expect(p.q('.hs-mc-chat-banner-poll')?.textContent).toContain('poll w2')
  })

  test('a prediction and a poll that share an id are closed separately', async () => {
    const p = await load({})
    p.show(pred('same'), poll('same'))
    p.x('poll').click()
    await tick()
    expect(p.q('.hs-mc-chat-banner-pred')).not.toBeNull()
  })

  test('a reload keeps a closed one hidden and shows a new one', async () => {
    const store = {}
    const a = await load(store)
    a.show(pred('p1'), poll('w1'))
    a.x('pred').click()
    a.x('poll').click()
    await tick()
    expect(store[KEY]).toEqual(['pred:p1', 'poll:w1'])
    const b = await load(store)
    b.show(pred('p1'), poll('w1'))
    expect(b.q('.hs-mc-chat-banner')).toBeNull() // nothing drawn, not even for a frame
    b.show(pred('p9'), poll('w9'))
    expect(b.q('.hs-mc-chat-banner-pred')).not.toBeNull()
    expect(b.q('.hs-mc-chat-banner-poll')).not.toBeNull()
  })

  test('rows are held back until the stored ids are read, then a closed one never flashes', async () => {
    const store = { [KEY]: ['pred:p1'] }
    const doc = new Window().document
    doc.body.innerHTML = '<div id="hs-mc-overlay"><div id="hs-mc-messages"></div></div>'
    let release
    const gate = new Promise((r) => (release = r))
    const browser = {
      storage: {
        local: {
          get: async () => {
            await gate
            return store
          },
          set: async () => {},
        },
      },
    }
    const page = new Function(
      'document',
      't',
      'hermesToggles',
      '_userBets',
      'browser',
      `${GLYPH}
       let _bannerFingerprint = ''
       let _lastPredResult = null
       let _lastPollData = null
       let _hypeTrainActive = null
       const clearBannerTimers = () => {}
       const _startBannerTimer = () => {}
       const formatPoints = String
       ${FN}
       return (p) => { _lastPredResult = p; updateChatBanners(p, null) }`,
    )(doc, (k) => k, {}, new Map(), browser)
    page(pred('p1'))
    expect(doc.querySelector('.hs-mc-chat-banner-pred')).toBeNull()
    page(pred('p2'))
    expect(doc.querySelector('.hs-mc-chat-banner-pred')).toBeNull() // still unread: hold
    release()
    await tick()
    await tick()
    expect(doc.querySelector('.hs-mc-chat-banner-pred')?.textContent).toContain('q p2')
  })

  test('only the last 20 closed ids are kept', async () => {
    const store = {}
    const p = await load(store)
    for (let i = 0; i < 25; i++) {
      p.show(pred(`p${i}`), null)
      p.x('pred').click()
      await tick()
    }
    expect(store[KEY]).toHaveLength(20)
    expect(store[KEY][0]).toBe('pred:p5')
    expect(store[KEY][19]).toBe('pred:p24')
  })

  test('another tab’s ids are merged on write, not overwritten', async () => {
    const store = {}
    const p = await load(store)
    store[KEY] = ['pred:other-tab']
    p.show(pred('p1'), null)
    p.x('pred').click()
    await tick()
    expect(store[KEY]).toEqual(['pred:other-tab', 'pred:p1'])
  })

  test('unreadable storage: rows still draw, the × still hides for this page', async () => {
    const p = await load({}, { failStorage: true })
    p.show(pred('p1'), null)
    expect(p.q('.hs-mc-chat-banner-pred')).not.toBeNull()
    p.x('pred').click()
    await tick()
    expect(p.q('.hs-mc-chat-banner-pred')).toBeNull()
  })
})

describe('banner close × look', () => {
  const CSS = readFileSync(join(ROOT, 'src', 'multichat', 'styles', '03-overlay-container.css'), 'utf8')
  const GCSS = readFileSync(join(ROOT, 'src', 'multichat', 'styles', '21-x-glyph.css'), 'utf8')
  test('the shared glyph is square, >=24px, reversed on hover/focus', () => {
    expect(GCSS).toMatch(/\.hs-x \{[^}]*min-width: 24px[^}]*border-radius: 0/s)
    expect(GCSS).toMatch(/\.hs-x:hover,[^{]*\.hs-x:focus-visible \{ background: var\(--hs-fg\); color: var\(--hs-bg\)/s)
  })
  test('the row adds no height: the × cancels the row padding and stretches back over it', () => {
    expect(CSS).toMatch(/\.hs-mc-chat-banner-x \{\s*align-self: stretch;\s*margin-block: -5px;/)
    expect(CSS).toMatch(/\.hs-mc-chat-banner-item \{[^}]*padding-block: 5px/s)
  })
})
