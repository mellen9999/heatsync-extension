/**
 * The yellow tab means "the game changed" (and went live / offline / raid / hype start). A stream:update
 * also carries every title edit, and the server re-sends one with no previous game whenever the worker that
 * took it had never seen the channel. None of those moved the game, so none may light the tab or say
 * "switched to X". Runs the real stream-tab-light.js; the wiring is read from main.js.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ml = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')

function fresh() {
  return new Function(`let streamEventTabHighlight = true; ${ml('stream-tab-light.js')}; return { noteStreamGame }`)()
}
const upd = (o) => ({ eventType: 'stream:update', platform: 'twitch', channel: 'cyr', game: '', prevGame: '', ...o })

describe('twitch leg', () => {
  test('the same game twice: no switch either time after the first, and the first is not a change', () => {
    const { noteStreamGame } = fresh()
    expect(noteStreamGame(upd({ game: 'Chess' }))).toBe('first')
    expect(noteStreamGame(upd({ game: 'Chess', prevGame: 'Chess' }))).toBe('same')
  })
  test('a title-only edit (prevGame equals game) is not a switch', () => {
    const { noteStreamGame } = fresh()
    expect(noteStreamGame(upd({ game: 'Chess', prevGame: 'Chess' }))).toBe('same')
  })
  test('a worker with no memory re-sends the same game with no previous one: not a switch', () => {
    const { noteStreamGame } = fresh()
    noteStreamGame(upd({ game: 'Chess', prevGame: 'Go' }))
    expect(noteStreamGame(upd({ game: 'Chess', prevGame: '' }))).toBe('same')
  })
  test('a stale previous game from the server cannot make a known game a switch', () => {
    const { noteStreamGame } = fresh()
    noteStreamGame(upd({ game: 'Chess', prevGame: 'Go' }))
    expect(noteStreamGame(upd({ game: 'Chess', prevGame: 'Poker' }))).toBe('same')
  })
  test('a real switch is a switch: from the page memory, and from the server previous game alone', () => {
    const a = fresh().noteStreamGame
    a(upd({ game: 'Chess', prevGame: 'Chess' }))
    expect(a(upd({ game: 'Go', prevGame: 'Chess' }))).toBe('switch')
    expect(fresh().noteStreamGame(upd({ game: 'Go', prevGame: 'Chess' }))).toBe('switch')
  })
  test('switching back is a switch', () => {
    const { noteStreamGame } = fresh()
    noteStreamGame(upd({ game: 'Chess', prevGame: 'Go' }))
    noteStreamGame(upd({ game: 'Go', prevGame: 'Chess' }))
    expect(noteStreamGame(upd({ game: 'Chess', prevGame: 'Go' }))).toBe('switch')
  })
  test('the go-live seeds the game: its starting-game update is not a switch', () => {
    const { noteStreamGame } = fresh()
    noteStreamGame({ eventType: 'stream:online', platform: 'twitch', channel: 'cyr', game: 'Chess' })
    expect(noteStreamGame(upd({ game: 'Chess' }))).toBe('same')
  })
  test('going offline forgets the game: the next stream starts fresh', () => {
    const { noteStreamGame } = fresh()
    noteStreamGame(upd({ game: 'Chess', prevGame: 'Go' }))
    noteStreamGame({ eventType: 'stream:offline', platform: 'twitch', channel: 'cyr' })
    expect(noteStreamGame(upd({ game: 'Go' }))).toBe('first')
  })
})

describe('kick leg', () => {
  const k = (o) => upd({ platform: 'kick', channel: 'drdisrespect', ...o })
  test('a go-live carries no game; the first category that follows only fills it in', () => {
    const { noteStreamGame } = fresh()
    noteStreamGame({ eventType: 'stream:online', platform: 'kick', channel: 'drdisrespect', game: '' })
    expect(noteStreamGame(k({ game: 'Just Chatting' }))).toBe('first')
  })
  test('the same category twice, and a title-only edit: no switch', () => {
    const { noteStreamGame } = fresh()
    noteStreamGame(k({ game: 'Just Chatting' }))
    expect(noteStreamGame(k({ game: 'Just Chatting', prevGame: '' }))).toBe('same')
    expect(noteStreamGame(k({ game: 'Just Chatting', prevGame: 'Just Chatting' }))).toBe('same')
  })
  test('a real category change is a switch', () => {
    const { noteStreamGame } = fresh()
    noteStreamGame(k({ game: 'Just Chatting' }))
    expect(noteStreamGame(k({ game: 'Call of Duty', prevGame: 'Just Chatting' }))).toBe('switch')
  })
  test('twitch and kick keep their own game for the same name', () => {
    const { noteStreamGame } = fresh()
    noteStreamGame(upd({ game: 'Chess', prevGame: 'Go' }))
    expect(noteStreamGame(k({ channel: 'cyr', game: 'Go' }))).toBe('first')
  })
})

describe('youtube leg', () => {
  const y = (o) => upd({ platform: 'youtube', channel: 'drdisrespect', game: '', ...o })
  test('youtube has no category: a title edit never switches', () => {
    const { noteStreamGame } = fresh()
    expect(noteStreamGame(y({ title: 'a' }))).toBe('same')
    expect(noteStreamGame(y({ title: 'b', prevTitle: 'a' }))).toBe('same')
  })
})

describe('the light itself', () => {
  test('a real game switch lights the tab, a youtube superchat path never calls the light', () => {
    const { noteStreamGame, litStreamTab } = new Function(
      `let streamEventTabHighlight = true; ${ml('stream-tab-light.js')}; return { noteStreamGame, litStreamTab }`,
    )()
    const cls = new Set()
    const tab = { classList: { add: (c) => cls.add(c) } }
    noteStreamGame(upd({ game: 'Chess', prevGame: 'Go' }))
    if (noteStreamGame(upd({ game: 'Go', prevGame: 'Chess' })) === 'switch') litStreamTab(tab)
    expect([...cls]).toEqual(['has-stream-event'])
    expect(ml('social.js')).not.toContain('litStreamTab')
  })
})

describe('wiring', () => {
  const main = ml('main.js')
  test('both stream-event listeners ask first, then build the "switched to" row only on a move', () => {
    expect(main.match(/const gameMove = noteStreamGame\(msg\)/g)?.length).toBe(2)
    expect(main.match(/gameMove !== 'same' && streamEventBody\('update', msg\)/g)?.length).toBe(2)
  })
  test('the yellow tab on a game update needs a real switch, in both listeners', () => {
    expect(main).toMatch(/msg\.eventType !== 'stream:update' \|\| gameMove === 'switch'/)
    expect(main).toMatch(/if \(gameMove === 'switch' && currentTab !== 'live'/)
  })
})
