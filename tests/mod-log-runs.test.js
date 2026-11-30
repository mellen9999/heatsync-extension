/**
 * Timeouts and bans in a row fold into one line (the desktop app's rule, src/model/runs.rs, and the
 * site's chat/mod-log-runs.js), and the mod-log tab draws it as a real button that opens to every
 * original line. mod-log-runs.js runs for real, and so does renderModLogTab (sliced out of social.js)
 * on a happy-dom page.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { modLogBy, modLogLine } from '../src/multichat/mod-log.js'
import { foldModLogRuns, modLogRunHeader } from '../src/multichat/mod-log-runs.js'
import { t } from './en-t.js'

const SOCIAL = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'social.js'), 'utf8')
const SLICE = SOCIAL.slice(SOCIAL.indexOf('function modLogRowEl('), SOCIAL.indexOf('// FEED POST-LINK HOVER PREVIEW'))

let n = 0
const ev = (action, target, channel = 'forsen', platform = 'twitch', extra = {}) => ({
  id: `${action}:${channel}:${target}:${n++}`,
  action,
  target,
  channel,
  platform,
  time: 1000 + n,
  durationSec: 60,
  ...extra,
})
const shape = (items) => items.map((i) => (i.type === 'run' ? `run${i.entries.length}` : i.entry.action))

describe('what counts as a run', () => {
  test('one alone is a line, two fold', () => {
    expect(shape(foldModLogRuns([ev('timeout', 'a')]))).toEqual(['timeout'])
    expect(shape(foldModLogRuns([ev('timeout', 'a'), ev('ban', 'b')]))).toEqual(['run2'])
  })

  test('another kind of action ends the run', () => {
    const items = foldModLogRuns([
      ev('timeout', 'a'),
      ev('timeout', 'b'),
      ev('delete', 'c'),
      ev('ban', 'd'),
      ev('ban', 'e'),
      ev('unban', 'f'),
    ])
    expect(shape(items)).toEqual(['run2', 'delete', 'run2', 'unban'])
  })

  test('deletes, unbans and untimeouts never join a run', () => {
    const all = [ev('delete', 'a'), ev('delete', 'b'), ev('untimeout', 'c'), ev('untimeout', 'd'), ev('unban', 'e')]
    expect(shape(foldModLogRuns(all))).toEqual(['delete', 'delete', 'untimeout', 'untimeout', 'unban'])
  })

  test('a different channel or platform ends the run', () => {
    const items = foldModLogRuns([
      ev('timeout', 'a'),
      ev('timeout', 'b'),
      ev('timeout', 'c', 'other'),
      ev('timeout', 'd', 'forsen', 'kick'),
    ])
    expect(shape(items)).toEqual(['run2', 'timeout', 'timeout'])
  })

  test('nothing is dropped, in order, with no cap', () => {
    const all = Array.from({ length: 500 }, (_, i) => ev('timeout', `u${i}`))
    const items = foldModLogRuns(all)
    expect(items).toHaveLength(1)
    expect(items[0].entries).toEqual(all)
    expect(items[0].people).toBe(500)
  })

  test('the same person twice is one person but still two lines that fold', () => {
    const [run] = foldModLogRuns([ev('timeout', 'Bob'), ev('timeout', 'bob')])
    expect(run.type).toBe('run')
    expect(run.people).toBe(1)
    expect(modLogRunHeader(run)).toEqual({ key: 'mc_modlog_run_one_timed_out', n: '1' })
  })

  test('says timed out, banned, or both, by the desktop count', () => {
    const head = (...e) => modLogRunHeader(foldModLogRuns(e)[0]).key
    expect(head(ev('timeout', 'a'), ev('timeout', 'b'))).toBe('mc_modlog_run_many_timed_out')
    expect(head(ev('ban', 'a'), ev('ban', 'b'))).toBe('mc_modlog_run_many_banned')
    expect(head(ev('ban', 'a'), ev('timeout', 'b'), ev('timeout', 'c'))).toBe('mc_modlog_run_many_timed_out_or_banned')
  })
})

describe('the mod-log tab', () => {
  let win
  let doc
  beforeEach(() => {
    win = new Window({ width: 800, height: 600 })
    doc = win.document
    doc.body.innerHTML = '<div id="hs-mc-messages"></div>'
  })
  afterEach(async () => {
    await win.happyDOM.close()
  })

  function tab(log) {
    const g = {
      document: doc,
      t,
      CSS: { escape: (s) => s.replace(/["\\]/g, '\\$&') },
      hsPanePanelOpen: () => false,
      modActionLog: log,
      foldModLogRuns,
      modLogRunHeader,
      modLogLine,
      modLogBy,
    }
    const api = new Function(...Object.keys(g), `${SLICE}\nreturn { renderModLogTab, modLogOpenRuns }`)(
      ...Object.values(g),
    )
    api.renderModLogTab()
    return api
  }
  const pane = () => doc.getElementById('hs-mc-messages')
  const head = () => pane().querySelector('button.hs-modlog-run')
  const subs = () => [...pane().querySelectorAll('.hs-modlog-sub')]

  test('a run is one button that says how many; a lone line stays a line', () => {
    tab([ev('delete', 'z'), ev('timeout', 'a'), ev('timeout', 'b'), ev('timeout', 'c')])
    expect(head().textContent).toContain('3 people timed out')
    expect(head().textContent).toContain('▸')
    expect(head().getAttribute('aria-expanded')).toBe('false')
    expect(head().tagName).toBe('BUTTON')
    expect(head().getAttribute('type')).toBe('button')
    expect(pane().querySelectorAll('.hs-modlog-row')).toHaveLength(2)
  })

  test('opens to every original line with its time, who and by whom, newest first; click again folds', () => {
    tab([
      ev('timeout', 'a', 'forsen', 'twitch', { actor: 'modmo' }),
      ev('timeout', 'b'),
      ev('ban', 'c', 'forsen', 'twitch', { durationSec: 0 }),
    ])
    head().click()
    expect(head().getAttribute('aria-expanded')).toBe('true')
    expect(head().textContent).toContain('▾')
    expect(subs()).toHaveLength(3)
    expect(subs().map((r) => r.querySelector('.hs-modlog-body').textContent)).toEqual([
      modLogLine(ev('ban', 'c', 'forsen', 'twitch', { durationSec: 0 }), t),
      modLogLine(ev('timeout', 'b'), t),
      modLogLine(ev('timeout', 'a'), t),
    ])
    expect(subs()[2].querySelector('.hs-modlog-actor').textContent).toBe('by modmo')
    expect(subs()[2].querySelector('.hs-modlog-time')).not.toBeNull()
    head().click()
    expect(subs()).toHaveLength(0)
  })

  test('a name or line that is markup stays text', () => {
    tab([ev('timeout', '<img src=x onerror=alert(1)>'), ev('timeout', '<b>y</b>')])
    head().click()
    expect(pane().querySelector('img')).toBeNull()
    expect(pane().querySelector('b')).toBeNull()
    expect(pane().textContent).toContain('<img src=x onerror=alert(1)>')
  })

  test('a bad word in the run turns its header red-class, timeouts only stay timeout-class', () => {
    tab([ev('timeout', 'a'), ev('timeout', 'b')])
    expect(head().classList.contains('hs-modlog-timeout')).toBe(true)
    tab([ev('timeout', 'a'), ev('ban', 'b')])
    expect(head().classList.contains('hs-modlog-ban')).toBe(true)
  })

  test('a new event keeps the run open and keeps keyboard focus on it', () => {
    const log = [ev('timeout', 'a'), ev('timeout', 'b')]
    const a = tab(log)
    head().click()
    expect(doc.activeElement).toBe(head())
    log.push(ev('timeout', 'c'))
    a.renderModLogTab()
    expect(doc.activeElement).toBe(head())
    expect(head().getAttribute('aria-expanded')).toBe('true')
    expect(subs()).toHaveLength(3)
    expect(head().textContent).toContain('3 people timed out')
  })

  test('a run whose first entry left the log is forgotten', () => {
    const log = [ev('timeout', 'a'), ev('timeout', 'b')]
    const a = tab(log)
    head().click()
    expect(a.modLogOpenRuns.size).toBe(1)
    log.splice(0, 2, ev('timeout', 'x'), ev('timeout', 'y'))
    a.renderModLogTab()
    expect(a.modLogOpenRuns.size).toBe(0)
    expect(head().getAttribute('aria-expanded')).toBe('false')
  })

  test('another channel never joins a run in the tab', () => {
    tab([ev('timeout', 'a'), ev('timeout', 'b'), ev('timeout', 'c', 'other')])
    expect(pane().querySelectorAll('button.hs-modlog-run')).toHaveLength(1)
    expect(pane().querySelectorAll('.hs-modlog-row')).toHaveLength(2)
  })
})
