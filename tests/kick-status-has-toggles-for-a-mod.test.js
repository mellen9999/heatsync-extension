// /status on a kick room: a kick mod (or the broadcaster) gets the four mode rows as toggles, through the route the
// typed /slow /followers /subscribers /emoteonly already use (setKickChatMode). Anyone else, and a room whose modes
// could not be read, keeps the read-only rows: never a button that cannot work. Runs the cell for real on happy-dom.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const MODES = `${read('src', 'multichat', 'mod-panel-live.js')}\n${read('src', 'multichat', 'chat-modes.js')}`
const API = read('src', 'multichat', 'twitch-api.js')
const flush = () => new Promise((r) => setTimeout(r, 0))

let win
let calls
let answer
let isMod
let prev

function load() {
  return new Function(
    'document',
    'window',
    't',
    'safeSendMessage',
    'isKickModFor',
    'setKickChatMode',
    `${MODES}; return { cmMountKickControls }`,
  )(
    win.document,
    win,
    (k, subs = []) => `${k}${subs.length ? `:${subs.join(',')}` : ''}`,
    async () => ({ ok: true }),
    async () => isMod,
    async (slug, cmd, value) => {
      calls.push([slug, cmd, value])
      return answer(cmd)
    },
  )
}

function mount(modes) {
  const panel = win.document.createElement('div')
  const grid = win.document.createElement('div')
  panel.appendChild(grid)
  win.document.body.appendChild(panel)
  return { panel, grid, run: () => load().cmMountKickControls(panel, grid, 'chan', modes) }
}
const MODES_NOW = { emote: false, followers: true, subs: false, slow: true, slowSecs: 3, followMins: 10 }
const togs = (grid) => [...grid.querySelectorAll('button.hs-cm-tog')]

beforeEach(() => {
  win = new Window()
  calls = []
  answer = () => ({ ok: true })
  isMod = true
  prev = { document: globalThis.document, window: globalThis.window }
  globalThis.document = win.document
  globalThis.window = win
})
afterEach(() => {
  globalThis.document = prev.document
  globalThis.window = prev.window
  win.close()
})

describe('kick /status toggles', () => {
  test('a mod gets four toggles that show the record, with the minutes and seconds', async () => {
    const { grid, run } = mount(MODES_NOW)
    expect(await run()).toBe(true)
    expect(togs(grid).map((b) => b.textContent)).toEqual([
      'mc_cm_off',
      'mc_cm_on (10 mc_cm_min)',
      'mc_cm_off',
      'mc_cm_on (3mc_cm_secs)',
    ])
  })
  test('not a mod, or modes unreadable: nothing changes, no status line is added', async () => {
    for (const [mod, modes] of [
      [false, MODES_NOW],
      [true, null],
    ]) {
      isMod = mod
      const { panel, grid, run } = mount(modes)
      grid.textContent = 'read-only rows'
      expect(await run()).toBe(false)
      expect(grid.textContent).toBe('read-only rows')
      expect(panel.querySelector('.hs-cm-status')).toBeNull()
      expect(calls).toEqual([])
    }
  })
  test("a click asks kick through the typed commands' route, and shows the change once kick confirmed it", async () => {
    const { grid, run } = mount(MODES_NOW)
    await run()
    togs(grid)[0].click() // emote on
    await flush()
    expect(calls).toEqual([['chan', 'emoteonly', true]])
    expect(togs(grid)[0].textContent).toBe('mc_cm_on')
    togs(grid)[2].click() // subs on
    await flush()
    togs(grid)[1].click() // followers off
    await flush()
    togs(grid)[3].click() // slow off
    await flush()
    expect(calls.slice(1)).toEqual([
      ['chan', 'subscribers', true],
      ['chan', 'followers', -1],
      ['chan', 'slow', 0],
    ])
    expect(togs(grid).map((b) => b.textContent)).toEqual(['mc_cm_on', 'mc_cm_off', 'mc_cm_on', 'mc_cm_off'])
    togs(grid)[1].click() // followers back on
    await flush()
    togs(grid)[3].click() // slow back on: kick picks the interval, the old seconds are not shown
    await flush()
    expect(calls.slice(-2)).toEqual([
      ['chan', 'followers', 0],
      ['chan', 'slow', 1],
    ])
    expect(togs(grid)[1].textContent).toBe('mc_cm_on')
    expect(togs(grid)[3].textContent).toBe('mc_cm_on')
  })
  test('changing one mode keeps the minutes and seconds of the others', async () => {
    const { grid, run } = mount(MODES_NOW)
    await run()
    togs(grid)[0].click() // emote on: slow's 3 seconds and followers' 10 minutes did not change
    await flush()
    expect(togs(grid).map((b) => b.textContent)).toEqual([
      'mc_cm_on',
      'mc_cm_on (10 mc_cm_min)',
      'mc_cm_off',
      'mc_cm_on (3mc_cm_secs)',
    ])
    togs(grid)[3].click() // slow off, then on: only slow loses its seconds
    await flush()
    togs(grid)[3].click()
    await flush()
    expect(togs(grid)[3].textContent).toBe('mc_cm_on')
    expect(togs(grid)[1].textContent).toBe('mc_cm_on (10 mc_cm_min)')
  })
  test('a refusal says so and the row stays as it was', async () => {
    answer = () => ({ ok: false, error: 'kick did not apply it (mod rights?)' })
    const { panel, grid, run } = mount(MODES_NOW)
    await run()
    togs(grid)[0].click()
    await flush()
    const status = panel.querySelector('.hs-cm-status')
    expect(status.hidden).toBe(false)
    expect(status.textContent).toBe('mc_input_mode_failed:mc_cm_emote,kick did not apply it (mod rights?)')
    expect(togs(grid)[0].textContent).toBe('mc_cm_off')
  })
  test('the status pane calls it', () => {
    const pane = API.slice(
      API.indexOf('async function buildKickStatusPanel'),
      API.indexOf('// Best-effort own twitch login'),
    )
    expect(pane).toContain('cmMountKickControls(panel, grid, ch, m)')
  })
})
