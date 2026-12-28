/**
 * The actions a person does in the overlay, each as: get the page to a known state, press the real key or
 * button, and read how long it took from that input to the frame that shows the result (latency-probe.ts).
 * One list, run on a twitch page and a kick page, in chromium and in firefox.
 *
 * Two kinds. `latency` is one input and one answer (a key, a click). `frames` is a stream of input (a wheel
 * flick, a drag) judged by the frames it painted and the work each frame did.
 *
 * The extension has no tab drag: tabs are put in order from the tab's edit panel (move left / move right), so
 * that action is covered as the panel opening, not as a drag.
 */
import { type Driver, type Work, arm, centre, framesStart, framesStop, result } from './latency-driver'
import type { ArmResult } from './latency-probe'
import type { Platform } from './latency-rig'

export interface Sample {
  ms?: number
  err?: string
  /** dom nodes the action changed */
  mut?: number
  /** long tasks (over 50ms) during it */
  long?: number
  /** style recalcs and layouts it cost (chromium) */
  style?: number
  layout?: number
  /** frames kind: the gaps between frames, ms */
  gaps?: number[]
  /** frames kind: the same, for the release after a drag */
  releaseMs?: number
}

export interface Ctx {
  d: Driver
  platform: Platform
  /** a unique word for this repetition, so a sent line can be told from the last one's */
  tag: string
}

export interface Action {
  id: string
  label: string
  kind: 'latency' | 'frames'
  /** the pages it can run on (default: both). The kick fixture room has no emote list, so the emote actions are twitch-only: said in the table, not hidden. */
  platforms?: Platform[]
  run(c: Ctx): Promise<Sample>
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const delta = (a: Work | null, b: Work | null): Pick<Sample, 'style' | 'layout'> => (a && b ? { style: b.style - a.style, layout: b.layout - a.layout } : {})
const fail = (what: string): Sample => ({ err: what })

/** the pane the rows are in, and the tab of the room under test */
const PANE = '#hs-mc-messages'
const tab = (id: string) => `#hs-mc-tabbar .hs-mc-tab[data-tab="${id}"]`
const ROOM = 'probechan'

/** the Tab chip shows its own picture: not the name standing in while the file is on its way (picture-ready.js) */
const CHIP_PAINTED = `(() => { const i = document.querySelector('#hs-mc-input img.hs-input-emote'); return !!i && i.complete && i.naturalWidth > 0 && !('pending' in i.dataset) })()`
/** a fast typist: a key every 90ms, Tab 90ms after the last, timed from the Tab to the chip's picture on screen */
const KEY_GAP_MS = 90
let cold = 0
let coldGlobal = 0
async function typedThenTab(c: Ctx, word: string): Promise<Sample> {
  for (const ch of word) {
    await c.d.type(ch)
    await sleep(KEY_GAP_MS)
  }
  return latency(c, { from: 'keydown', key: 'Tab', done: CHIP_PAINTED }, () => c.d.press('Tab'))
}

/** one input and one answer: arm, act, wait for the frame, count what it cost */
async function latency(c: Ctx, armed: Parameters<typeof arm>[1], act: () => Promise<void>): Promise<Sample> {
  await c.d.front()
  const w0 = await c.d.work()
  await arm(c.d, armed)
  await act()
  const r: ArmResult = await result(c.d)
  const w1 = await c.d.work()
  if (r.err) return fail(r.err)
  if (r.hidden) return fail('the page was in the background (drawn once a second)')
  return { ms: r.ms, mut: r.mut, long: r.long, ...delta(w0, w1) }
}

async function clickAt(c: Ctx, css: string, o: { nth?: number; right?: boolean } = {}): Promise<boolean> {
  const at = await centre(c.d, css, o.nth ?? 0)
  if (!at) return false
  await c.d.click(at[0], at[1], { right: o.right })
  return true
}

/** the first element matching css whose text matches, as a point */
async function pointByText(c: Ctx, css: string, text: string): Promise<[number, number] | null> {
  return c.d.eval(
    (a: { css: string; text: string }) => {
      const el = [...document.querySelectorAll(a.css)].find((e) => new RegExp(a.text, 'i').test((e.textContent || '').trim()))
      if (!el) return null
      const r = el.getBoundingClientRect()
      return r.width && r.height ? ([r.x + r.width / 2, r.y + r.height / 2] as [number, number]) : null
    },
    { css, text },
  )
}

async function clearInput(c: Ctx) {
  await clickAt(c, '#hs-mc-input')
  await c.d.press('Control+a')
  await c.d.press('Backspace')
}

/** to a quiet pane on the room under test, so every action starts from the same place */
async function home(c: Ctx) {
  await c.d.front()
  await c.d.press('Escape')
  // Escape in the box leaves the picker up; it covers the rows. The emote button is its toggle.
  if (await c.d.eval(() => document.getElementById('hs-mc-emote-picker')?.classList.contains('visible') ?? false)) {
    await clickAt(c, '#hs-mc-emote-btn')
    await sleep(250)
  }
  if (!(await c.d.eval((id: string) => document.querySelector(`#hs-mc-tabbar .hs-mc-tab[data-tab="${id}"]`)?.getAttribute('aria-selected') === 'true', ROOM))) {
    await clickAt(c, tab(ROOM))
    await sleep(700)
  }
}

async function shutPicker(c: Ctx) {
  await c.d.press('Escape')
  await sleep(150)
  if (await c.d.eval(() => document.getElementById('hs-mc-emote-picker')?.classList.contains('visible') ?? false)) await clickAt(c, '#hs-mc-emote-btn')
  await sleep(200)
}

/** the tab the open and close actions make and take away */
const NEW = 'probefour'
const tabSelected = (id: string) => `document.querySelector('${tab(id)}')?.getAttribute('aria-selected') === 'true'`

/** the add form open with the new channel typed in, Enter not yet pressed; the reason it could not be, or '' */
async function typeNewChannel(c: Ctx): Promise<string> {
  // a tab an earlier repetition could not remove would refuse this add as a duplicate
  if (await hasNew(c)) await removeNewTab(c)
  const pressed = await clickAt(c, tab('add'))
  await sleep(300)
  const at = await centre(c.d, '.hs-mc-ch-input')
  if (!at) return `the add form did not open (${pressed ? 'the + tab was pressed' : 'the + tab has no box'}): ${await addTabState(c)}`
  await c.d.click(at[0], at[1])
  await c.d.type(NEW)
  return ''
}

/** the tab menu's remove item, once the menu is up: a fixed pause was too short on a slow hosted runner, and a failed remove left the tab for the next repetition to trip over */
async function removeItem(c: Ctx): Promise<[number, number] | null> {
  for (let i = 0; i < 20; i++) {
    const item = await pointByText(c, '#hs-mc-ctx-menu [role="menuitem"]', 'remove|delete|close')
    if (item) return item
    await sleep(150)
  }
  return null
}

const hasNew = (c: Ctx) => c.d.eval((id: string) => !!document.querySelector(`#hs-mc-tabbar .hs-mc-tab[data-tab="${id}"]`), NEW)

/** why the last remove did not take (the menu's items and where the click went), kept for the reason an add form never opened */
let removeNote = ''

async function removeNewTab(c: Ctx) {
  await clickAt(c, tab(NEW), { right: true })
  const item = await removeItem(c)
  const covering = item
    ? await c.d.eval(([x, y]: [number, number]) => {
        const e = document.elementFromPoint(x, y)
        return e ? `${e.tagName.toLowerCase()}#${e.id}.${String(e.className).slice(0, 40)}` : 'none'
      }, item)
    : 'nothing'
  if (item) await c.d.click(item[0], item[1])
  // the tab goes when the page has drawn: a page drawn once a second (backgrounded, busy) needs more than half a second
  for (let i = 0; i < 20 && (await hasNew(c)); i++) await sleep(150)
  await sleep(200)
  if (await hasNew(c)) {
    // still there: say what the menu held, and close it, or it sits over the + tab and no add can start
    const hidden = await c.d.eval(() => `${document.visibilityState}${document.hasFocus() ? ' focused' : ' unfocused'}`).catch(() => 'unreadable')
    const menu = await c.d
      .eval(() =>
        [...document.querySelectorAll('#hs-mc-ctx-menu [role="menuitem"]')].map((e) => {
          const r = e.getBoundingClientRect()
          return `${(e.textContent || '').trim().slice(0, 20)}@${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`
        }),
      )
      .catch(() => [] as string[])
    removeNote = `the last remove did not take: clicked ${item ? item.map(Math.round).join(',') : 'nothing (no item found)'} where ${covering} sat on top, page ${hidden}, menu [${menu.join('; ')}]`
    await c.d.press('Escape')
  } else removeNote = ''
}

/** where the + tab is and what sits on top of it, for a form that never opened (the log keeps the first reason) */
async function addTabState(c: Ctx): Promise<string> {
  const st = await c.d
    .eval((sel: string) => {
      const t = document.querySelector(sel) as HTMLElement | null
      const bar = document.getElementById('hs-mc-tabbar')
      const r = t?.getBoundingClientRect()
      const b = bar?.getBoundingClientRect()
      const top = r ? document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) : null
      const sel2 = document.querySelector('#hs-mc-tabbar .hs-mc-tab[aria-selected="true"]') as HTMLElement | null
      const n = (x: number | undefined) => Math.round(x ?? 0)
      return {
        tab: r ? `${n(r.x)},${n(r.y)} ${n(r.width)}x${n(r.height)}` : 'absent',
        bar: b ? `${n(b.x)},${n(b.y)} ${n(b.width)}x${n(b.height)} scrolled ${n(bar?.scrollLeft)}` : 'absent',
        top: top ? `${top.tagName.toLowerCase()}#${top.id}.${String(top.className).slice(0, 40)}` : 'none',
        on: sel2?.dataset.tab || 'none',
        inputs: document.querySelectorAll('.hs-mc-ch-input').length,
        view: window.innerWidth + 'x' + window.innerHeight,
      }
    }, tab('add'))
    .catch(() => null)
  return st ? `+ tab at ${st.tab}, bar ${st.bar}, on top ${st.top}, selected ${st.on}, inputs ${st.inputs}, window ${st.view}${removeNote ? `; ${removeNote}` : ''}` : 'panel state unreadable'
}

/** what the panel shows of the add flow, for the reason a tab never opened (the log keeps the first one) */
async function addState(c: Ctx): Promise<string> {
  const st = await c.d
    .eval(
      (id: string) => ({
        tabs: [...document.querySelectorAll('#hs-mc-tabbar .hs-mc-tab[data-tab]')].map((t) => `${(t as HTMLElement).dataset.tab}${t.getAttribute('aria-selected') === 'true' ? '*' : ''}`).join(' '),
        error: (document.querySelector('#hs-mc-messages [role="alert"]') as HTMLElement | null)?.textContent || '',
        fields: [...document.querySelectorAll('.hs-mc-ch-input')].map((i) => (i as HTMLInputElement).value).join('|'),
        has: !!document.querySelector(`#hs-mc-tabbar .hs-mc-tab[data-tab="${id}"]`),
      }),
      NEW,
    )
    .catch(() => null)
  return st ? `tabs [${st.tabs}] error "${st.error}" fields "${st.fields}"` : 'panel state unreadable'
}

// the bar at the panel's left edge: on the twitch fixture the panel is body-mounted (no channel layout to dock in), whose bar is #hs-c-resize-handle
const RESIZE = { twitch: '#hs-c-resize-handle', kick: '#hs-kick-resize-handle' }

export const ACTIONS: Action[] = [
  {
    id: 'send',
    label: 'send a line, until it is drawn',
    kind: 'latency',
    async run(c) {
      await home(c)
      await clearInput(c)
      await c.d.type(`hello ${c.tag}`)
      await sleep(150)
      return latency(
        c,
        { from: 'keydown', key: 'Enter', done: `[...document.querySelectorAll('${PANE} .hs-mc-msg')].slice(-6).some((r) => (r.textContent || '').includes('${c.tag}'))` },
        () => c.d.press('Enter'),
      )
    },
  },
  {
    id: 'tab-complete',
    label: 'tab-complete an emote',
    kind: 'latency',
    platforms: ['twitch'],
    async run(c) {
      await home(c)
      await clearInput(c)
      await c.d.type('Zor')
      await sleep(250)
      const s = await latency(
        c,
        { from: 'keydown', key: 'Tab', done: `!!document.querySelector('#hs-mc-input img')` },
        () => c.d.press('Tab'),
      )
      await clearInput(c)
      return s
    },
  },
  {
    id: 'tab-picture',
    label: 'tab a room emote never drawn yet, typed at a fast pace (key to picture)',
    kind: 'latency',
    platforms: ['twitch'],
    async run(c) {
      await home(c)
      await clearInput(c)
      const s = await typedThenTab(c, `Qux${cold++ % 100}`)
      await clearInput(c)
      return s
    },
  },
  {
    id: 'tab-global',
    label: 'tab a twitch global never drawn yet (Kappa and kin), typed at a fast pace (key to picture)',
    kind: 'latency',
    platforms: ['twitch'],
    async run(c) {
      await home(c)
      await clearInput(c)
      const s = await typedThenTab(c, `Glob${coldGlobal++ % 100}`)
      await clearInput(c)
      return s
    },
  },
  {
    id: 'tab-search-picture',
    label: 'tab a word only the catalog has, typed at a fast pace (key to picture)',
    kind: 'latency',
    platforms: ['twitch'],
    async run(c) {
      await home(c)
      await clearInput(c)
      const s = await typedThenTab(c, `Blorp${c.tag.replace(/[^a-z0-9]/gi, '').slice(-6)}`)
      await clearInput(c)
      return s
    },
  },
  {
    id: 'picker-open',
    label: 'open the emote picker',
    kind: 'latency',
    async run(c) {
      await home(c)
      await clickAt(c, '#hs-mc-input')
      await sleep(150)
      const s = await latency(
        c,
        { from: 'click', done: `document.getElementById('hs-mc-emote-picker')?.classList.contains('visible') && (${c.platform === 'twitch' ? `!!document.querySelector('#hs-mc-emote-list > *')` : 'true'})` },
        async () => void (await clickAt(c, '#hs-mc-emote-btn')),
      )
      await shutPicker(c)
      return s
    },
  },
  {
    id: 'tab-switch',
    label: 'switch to another chat tab',
    kind: 'latency',
    async run(c) {
      await home(c)
      const s = await latency(
        c,
        { from: 'click', done: `document.querySelector('${tab('probetwo')}')?.getAttribute('aria-selected') === 'true' && document.querySelectorAll('${PANE} .hs-mc-msg').length > 20` },
        async () => void (await clickAt(c, tab('probetwo'))),
      )
      await sleep(700)
      await clickAt(c, tab(ROOM))
      await sleep(700)
      return s
    },
  },
  {
    id: 'tab-open',
    label: 'open a new chat tab (add a channel, Enter)',
    kind: 'latency',
    async run(c) {
      await home(c)
      const typed = await typeNewChannel(c)
      if (typed) return fail(typed)
      let s = await latency(c, { from: 'keydown', key: 'Enter', done: tabSelected(NEW) }, () => c.d.press('Enter'))
      if (s.err) s = fail(`${s.err}: ${await addState(c)}`)
      await sleep(500)
      await removeNewTab(c)
      return s
    },
  },
  {
    id: 'tab-close',
    label: 'close a chat tab (right-click, remove)',
    kind: 'latency',
    async run(c) {
      await home(c)
      const typed = await typeNewChannel(c)
      if (typed) return fail(typed)
      await c.d.press('Enter')
      await sleep(900)
      await clickAt(c, tab(NEW), { right: true })
      const item = await removeItem(c)
      if (!item) return fail('no remove item in the tab menu')
      await sleep(250) // the menu has settled before the click is counted
      const s = await latency(c, { from: 'click', done: `!document.querySelector('${tab(NEW)}')` }, () => c.d.click(item[0], item[1]))
      await sleep(400)
      return s
    },
  },
  {
    id: 'switch-channel',
    label: 'switch channel on the page (soft navigation)',
    kind: 'latency',
    async run(c) {
      await home(c)
      // the platform's router moves the page to another channel; the live tab follows it
      const s = await latency(
        c,
        { from: 'click', done: `location.pathname === '/probetwo' && document.querySelector('${tab('live')}')?.textContent.trim() === 'probetwo'` },
        async () => void (await clickAt(c, '#hs-lat-nav')),
      )
      await c.d.eval(() => history.pushState({}, '', '/probechan'))
      await sleep(900)
      return s
    },
  },
  {
    id: 'whispers-open',
    label: 'open whispers',
    kind: 'latency',
    async run(c) {
      await home(c)
      const s = await latency(
        c,
        { from: 'click', done: `document.querySelector('${tab('whispers')}')?.getAttribute('aria-selected') === 'true'` },
        async () => void (await clickAt(c, tab('whispers'))),
      )
      await sleep(300)
      await clickAt(c, tab(ROOM))
      await sleep(700)
      return s
    },
  },
  {
    id: 'inbox-open',
    label: 'open the inbox (mentions)',
    kind: 'latency',
    async run(c) {
      await home(c)
      const s = await latency(
        c,
        { from: 'click', done: `document.querySelector('${tab('mentions')}')?.getAttribute('aria-selected') === 'true'` },
        async () => void (await clickAt(c, tab('mentions'))),
      )
      await sleep(300)
      await clickAt(c, tab(ROOM))
      await sleep(700)
      return s
    },
  },
  {
    id: 'user-card',
    label: 'open a user card (click a name)',
    kind: 'latency',
    async run(c) {
      await home(c)
      const at = await c.d.eval(() => {
        const pane = document.getElementById('hs-mc-messages')!.getBoundingClientRect()
        const names = [...document.querySelectorAll('#hs-mc-messages a.hs-mc-user')].filter((e) => {
          const r = e.getBoundingClientRect()
          return r.width && r.top > pane.top + 20 && r.bottom < pane.bottom - 20
        })
        const el = names[Math.floor(names.length / 2)]
        if (!el) return null
        const r = el.getBoundingClientRect()
        return [r.x + r.width / 2, r.y + r.height / 2] as [number, number]
      })
      if (!at) return fail('no name on screen')
      const s = await latency(
        c,
        { from: 'click', done: `!!document.querySelector('#hs-mc-messages [class*="hs-pcard"]')` },
        () => c.d.click(at[0], at[1]),
      )
      await c.d.press('Escape')
      await sleep(200)
      if (await c.d.eval(() => !!document.querySelector('#hs-mc-messages [class*="hs-pcard"]'))) await clickAt(c, tab('probetwo')).then(() => clickAt(c, tab(ROOM)))
      await sleep(700)
      return s
    },
  },
  {
    id: 'row-menu',
    label: 'open the row menu (right-click a line)',
    kind: 'latency',
    async run(c) {
      await home(c)
      const at = await c.d.eval(() => {
        const pane = document.getElementById('hs-mc-messages')!.getBoundingClientRect()
        const rows = [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg')].filter((e) => {
          const r = e.getBoundingClientRect()
          return r.top > pane.top + 20 && r.bottom < pane.bottom - 20
        })
        // a plain word of the line, never an emote (its right-click opens the emote menu) or a link: the fixture's rows
        // draw a global (Kappa) as a picture, so a fixed spot in the row can land on one
        const word = (el: Element) => {
          const w = document.createTreeWalker(el.querySelector('.hs-mc-text') || el, NodeFilter.SHOW_TEXT)
          for (let n = w.nextNode(); n; n = w.nextNode()) {
            if (!n.textContent?.trim() || n.parentElement?.closest('a, .hs-mc-emote-wrapper, .hs-mc-emoji')) continue
            const range = document.createRange()
            const i = n.textContent.search(/\S/)
            range.setStart(n, i)
            range.setEnd(n, i + 1)
            const r = range.getBoundingClientRect()
            const x = r.x + r.width / 2
            const y = r.y + r.height / 2
            const hit = document.elementFromPoint(x, y)
            if (r.width && hit && el.contains(hit) && !hit.closest('img, a, .hs-mc-emote-wrapper')) return [x, y] as [number, number]
          }
          return null
        }
        const mid = Math.floor(rows.length / 2)
        for (const el of [...rows.slice(mid), ...rows.slice(0, mid)]) {
          const at = word(el)
          if (at) return at
        }
        return null
      })
      if (!at) return fail('no plain word on screen')
      const s = await latency(
        c,
        { from: 'contextmenu', done: `!!document.getElementById('hs-mc-msg-ctx')` },
        () => c.d.click(at[0], at[1], { right: true }),
      )
      await c.d.press('Escape')
      await sleep(200)
      return s
    },
  },
  {
    id: 'scroll-first',
    label: 'scroll the chat, first flick until it moves',
    kind: 'latency',
    async run(c) {
      await home(c)
      const at = await c.d.eval(() => {
        const r = document.getElementById('hs-mc-messages')!.getBoundingClientRect()
        return [r.x + r.width * 0.4, r.y + r.height / 2] as [number, number]
      })
      const top0 = await c.d.eval(() => document.getElementById('hs-mc-messages')!.scrollTop)
      const s = await latency(
        c,
        { from: 'wheel', done: `Math.abs(document.getElementById('hs-mc-messages').scrollTop - ${top0}) > 20` },
        () => c.d.wheel(at[0], at[1], -240),
      )
      await sleep(300)
      return s
    },
  },
  {
    id: 'scroll',
    label: 'scroll a long chat (frame times)',
    kind: 'frames',
    async run(c) {
      await home(c)
      const at = await c.d.eval(() => {
        const r = document.getElementById('hs-mc-messages')!.getBoundingClientRect()
        return [r.x + r.width * 0.4, r.y + r.height / 2] as [number, number]
      })
      await sleep(400)
      const w0 = await c.d.work()
      await framesStart(c.d)
      for (let i = 0; i < 40; i++) {
        await c.d.wheel(at[0], at[1], i < 20 ? -240 : 240)
        await sleep(16)
      }
      await sleep(200)
      const f = await framesStop(c.d)
      const w1 = await c.d.work()
      const frames = f.gaps.length
      return { gaps: f.gaps.map((g) => g[1]), mut: f.mut, long: f.long, ...(frames ? scaled(delta(w0, w1), frames) : {}) }
    },
  },
  {
    id: 'resize-drag',
    label: 'drag the chat resize bar (frame times)',
    kind: 'frames',
    async run(c) {
      await home(c)
      const handle = RESIZE[c.platform]
      const box = await c.d.eval((css: string) => {
        const r = document.querySelector(css)?.getBoundingClientRect()
        return r ? ([r.x + r.width / 2, r.y + 300] as [number, number]) : null
      }, handle)
      if (!box) return fail(`no resize bar (${handle})`)
      const [x0, y] = box
      const out: Array<[number, number]> = Array.from({ length: 40 }, (_, i) => [x0 - (150 * (i + 1)) / 40, y])
      let atMoves: Work | null = null
      const w0 = await c.d.work()
      await framesStart(c.d)
      await arm(c.d, { from: 'pointerup', done: `!document.getElementById('hs-resize-ghost') && !document.getElementById('hs-resize-overlay')` })
      await c.d.drag([[x0, y], ...out], 16, { afterMoves: async () => void (atMoves = await c.d.work()) })
      const r = await result(c.d)
      await sleep(150)
      const f = await framesStop(c.d)
      // frames before the button came up are the drag; the frames after it are the release
      const dragGaps = f.gaps.filter((g) => r.t0 === undefined || g[0] < r.t0).map((g) => g[1])
      const moves = out.length
      // put the width back, unmeasured
      await c.d.drag([[x0 - 150, y], ...out.map(([x]) => [x + 150, y] as [number, number])], 16)
      await sleep(500)
      if (r.err) return fail(r.err)
      return { gaps: dragGaps, releaseMs: r.ms, mut: f.mut, long: f.long, ...scaled(delta(w0, atMoves), moves) }
    },
  },
]

/** work counted over a whole window, per frame of it */
function scaled(w: Pick<Sample, 'style' | 'layout'>, frames: number): Pick<Sample, 'style' | 'layout'> {
  return w.style === undefined ? {} : { style: +(w.style / frames).toFixed(2), layout: +((w.layout ?? 0) / frames).toFixed(2) }
}
