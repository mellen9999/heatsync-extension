/**
 * A socket that was down for a minute or more missed every account push sent meanwhile, and the server replays
 * none of them. The worker already dropped its sender and paint caches on that gap; the lists those pushes would
 * have moved (blocked emotes, content filters and plus, who you follow) and the panel's own copies (synced ui
 * settings, the read marks, the dm list) stayed as they were until a reload.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bgSource } from './bg-src.js'

const ROOT = join(import.meta.dir, '..')
const BG = bgSource()
const src = (f) => readFileSync(join(ROOT, 'src', 'multichat', f), 'utf8')

function extractFn(code, name) {
  const start = code.indexOf(`function ${name}(`)
  if (start === -1) throw new Error(`${name} not found — source drifted`)
  return code.slice(start, code.indexOf('\n}', start) + 2)
}

describe('the worker, after a gap', () => {
  test('re-reads the blocked emotes, the content filters and who you follow, and tells the panels', () => {
    const calls = []
    const sent = []
    const run = new Function(
      'calls',
      'sent',
      `const read = (n) => () => { calls.push(n); return Promise.resolve() }
       const fetchBlockedEmotes = read('blocked')
       const fetchViewerSettings = read('settings')
       const fetchFollowedUsers = read('follows')
       const broadcastToTabs = (m) => { sent.push(m); return Promise.resolve() }
       ${extractFn(BG, 'catchUpAfterGap')}
       return catchUpAfterGap`,
    )(calls, sent)
    run()
    expect(calls.sort()).toEqual(['blocked', 'follows', 'settings'])
    expect(sent).toEqual([{ type: 'ws_gap' }])
  })

  test('a read that fails does not stop the others or throw', () => {
    const calls = []
    const run = new Function(
      'calls',
      `const fetchBlockedEmotes = () => Promise.reject(new Error('offline'))
       const fetchViewerSettings = () => { calls.push('settings'); return Promise.resolve() }
       const fetchFollowedUsers = () => { calls.push('follows'); return Promise.resolve() }
       const broadcastToTabs = () => Promise.resolve()
       ${extractFn(BG, 'catchUpAfterGap')}
       return catchUpAfterGap`,
    )(calls)
    expect(() => run()).not.toThrow()
    expect(calls.sort()).toEqual(['follows', 'settings'])
  })

  test('runs where the socket already notices a gap over a minute, next to the cache drops', () => {
    expect(BG).toMatch(/Date\.now\(\) - lastWsDataReceived > 60000\) \{[\s\S]{0,1400}catchUpAfterGap\(\)/)
  })
})

describe('the panel, after a gap', () => {
  test('ws_gap reaches the panel catch-up', () => {
    expect(src('social.js')).toMatch(/msg\.type === 'ws_gap'\) return hsCatchUpPanel\(\)/)
  })

  test('it re-seeds the synced settings, the read marks and the dm list', () => {
    const calls = []
    const run = new Function(
      'calls',
      `const seedUiStateFromServer = () => calls.push('ui')
       const loadSeenState = () => calls.push('seen')
       const hsWhispersGap = () => calls.push('whispers')
       ${extractFn(src('whispers.js'), 'hsCatchUpPanel')}
       return hsCatchUpPanel`,
    )(calls)
    run()
    expect(calls.sort()).toEqual(['seen', 'ui', 'whispers'])
  })

  test('the dm list is read again the next time the whispers tab draws, and now when it is open', () => {
    const drawn = []
    const make = (tab) =>
      new Function(
        'drawn',
        'tab',
        `let whisperDmsLoaded = true
         let whisperServerLoaded = true
         let currentTab = tab
         const renderWhispersTab = () => drawn.push('render')
         ${extractFn(src('whispers.js'), 'hsWhispersGap')}
         return { run: hsWhispersGap, loaded: () => whisperDmsLoaded, serverLoaded: () => whisperServerLoaded }`,
      )(drawn, tab)
    const away = make('mentions')
    away.run()
    expect(away.loaded()).toBe(false)
    expect(away.serverLoaded()).toBe(false) // the server's whisper history is read again too
    expect(drawn).toEqual([])
    const open = make('whispers')
    open.run()
    expect(open.loaded()).toBe(false)
    expect(drawn).toEqual(['render'])
  })

  test('the boot seed is one named function, so the gap can run it again', () => {
    const main = src('main.js')
    expect(main).toMatch(/async function seedUiStateFromServer\(\)/)
    expect(main).toMatch(/\n\s*seedUiStateFromServer\(\)\n/)
  })
})
