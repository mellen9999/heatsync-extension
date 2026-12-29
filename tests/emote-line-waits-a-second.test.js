// The emote-load status line under the tab bar used to draw on every page load: a warm page read its saved emotes in
// a couple of ms and the line flashed for a frame. It now draws only when a load runs past a second, and a load that
// failed shows its own plain line at once and stays until a load lands. loadingLine is driven here with a fake clock.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const CONTENT = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'content.js'), 'utf8')
const a = CONTENT.indexOf('const EMOTE_LINE_DELAY_MS')
const b = CONTENT.indexOf('const emoteLine = loadingLine(')
if (a === -1 || b === -1) throw new Error('loadingLine markers missing')
const make = new Function(`${CONTENT.slice(a, b)}; return { loadingLine, delay: EMOTE_LINE_DELAY_MS }`)()

function rig() {
  let now = 0
  let nextId = 1
  const timers = new Map()
  const drawn = []
  const line = make.loadingLine(
    (d) => drawn.push(['emit', d]),
    () => drawn.push(['dismiss']),
    make.delay,
    (fn, ms) => {
      const id = nextId++
      timers.set(id, { at: now + ms, fn })
      return id
    },
    (id) => timers.delete(id),
  )
  const advance = (ms) => {
    now += ms
    for (const [id, t] of [...timers]) {
      if (t.at <= now) {
        timers.delete(id)
        t.fn()
      }
    }
  }
  return { line, drawn, advance }
}

describe('the emote line', () => {
  test('waits at least a second', () => {
    expect(make.delay).toBeGreaterThanOrEqual(1000)
  })

  test('a fast load draws nothing, not even a dismiss', () => {
    const { line, drawn, advance } = rig()
    line.show('loading emotes...')
    advance(2)
    line.hide()
    advance(5000)
    expect(drawn).toEqual([])
  })

  test('a slow load draws once past the delay, updates in place, then clears', () => {
    const { line, drawn, advance } = rig()
    line.show('loading emotes...')
    advance(make.delay - 1)
    expect(drawn).toEqual([])
    advance(1)
    expect(drawn).toEqual([['emit', { text: 'loading emotes...' }]])
    line.show('loading emotes... (2/10)')
    expect(drawn.at(-1)).toEqual(['emit', { text: 'loading emotes... (2/10)' }])
    line.hide()
    expect(drawn.at(-1)).toEqual(['dismiss'])
  })

  test('progress before the delay does not push the delay out, and the newest text wins', () => {
    const { line, drawn, advance } = rig()
    line.show('loading channel emotes...')
    advance(600)
    line.show('fetching third-party emotes...')
    advance(400)
    expect(drawn).toEqual([['emit', { text: 'fetching third-party emotes...' }]])
  })

  test('a failed load shows at once and stays', () => {
    const { line, drawn, advance } = rig()
    line.show('loading channel emotes...')
    advance(10)
    line.fail()
    expect(drawn).toEqual([['emit', { failed: true }]])
    advance(60_000)
    expect(drawn).toEqual([['emit', { failed: true }]])
  })

  test("a retry's progress does not paint over the failed line, the retry's end clears it", () => {
    const { line, drawn, advance } = rig()
    line.fail()
    line.show('loading channel emotes...')
    advance(5000)
    expect(drawn).toEqual([['emit', { failed: true }]])
    line.hide()
    expect(drawn.at(-1)).toEqual(['dismiss'])
    line.show('loading channel emotes...')
    advance(make.delay)
    expect(drawn.at(-1)).toEqual(['emit', { text: 'loading channel emotes...' }])
  })
})

describe('where the line comes from', () => {
  const EMOTES = readFileSync(join(import.meta.dir, '..', 'src', 'background', '04-emotes.js'), 'utf8')
  const NOTIFS = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'notifs.js'), 'utf8')

  test('a cold channel fetch that failed tells the tabs it failed, a held set stays quiet', () => {
    const at = EMOTES.indexOf('Channel emotes fetch failed:')
    expect(EMOTES.slice(at, at + 400)).toContain("if (!held) broadcastToTabs({ type: 'loading_status', failed: true })")
  })

  test('the page routes failed to the failed line', () => {
    expect(CONTENT).toMatch(/else if \(message\.failed\) {\s*emoteLine\.fail\(\)/)
  })

  test('the notice type words a failure from its own string, warn-coloured', () => {
    expect(NOTIFS).toContain("t('mc_notif_emotes_failed')")
    expect(NOTIFS).toMatch(/hs-notif-toast-\$\{data\?\.failed \? 'warn' : 'info'\}/)
  })
})
