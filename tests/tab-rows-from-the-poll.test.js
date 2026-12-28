/**
 * A channel open as a tab gets its went-live / switched-to / went-offline rows from the live-status poll as well
 * as from the room's frames: a frame can be missing, or come with no previous game (a first game, which says
 * nothing). Runs the real tab-rows.js and stream-tab-light.js; the wiring is read from main-live.js and main.js.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ml = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')

// the page, reduced: the same handler a frame goes through keeps one row per event (noteStreamGame, the went-live
// seen set), and the rows it would draw are collected
function page() {
  return new Function(`
    let streamEventTabHighlight = true
    ${ml('stream-tab-light.js')}
    ${ml('tab-rows.js')}
    const rows = []
    const sessionWentLiveSeen = new Set()
    const handler = (msg) => {
      const gameMove = noteStreamGame(msg)
      const ch = msg.channel
      if (msg.eventType === 'stream:update') { if (gameMove === 'same') return; rows.push(ch + ' switched to ' + msg.game) }
      else if (msg.eventType === 'stream:online') { if (sessionWentLiveSeen.has(ch)) return; sessionWentLiveSeen.add(ch); rows.push(ch + ' went live ' + msg.game) }
      else if (msg.eventType === 'stream:offline') { sessionWentLiveSeen.delete(ch); rows.push(ch + ' went offline') }
    }
    const frame = keepPolledStreamEvent(handler)
    return { rows, frame, tellTabRows, keepTabRows }
  `)()
}
const live = (p, names, games, extra = []) => p.tellTabRows('twitch', ['lirik', 'x_q', ...extra], names, games, [])

describe('the poll makes the rows', () => {
  test('the first answer is the book: channels already live say nothing', () => {
    const p = page()
    live(p, ['lirik'], { lirik: 'Just Chatting' })
    expect(p.rows).toEqual([])
  })

  test('a switch the room never framed is a row, once', () => {
    const p = page()
    live(p, ['lirik'], { lirik: 'Just Chatting' })
    live(p, ['lirik'], { lirik: 'Dark Souls' })
    live(p, ['lirik'], { lirik: 'Dark Souls' })
    expect(p.rows).toEqual(['lirik switched to Dark Souls'])
  })

  test('a frame with no previous game, after the poll knew the game, is a switch (not a silent first game)', () => {
    const p = page()
    live(p, ['lirik'], { lirik: 'Just Chatting' })
    p.frame({
      type: 'stream_event',
      eventType: 'stream:update',
      platform: 'twitch',
      channel: 'lirik',
      game: 'Dark Souls',
      prevGame: '',
    })
    expect(p.rows).toEqual(['lirik switched to Dark Souls'])
    live(p, ['lirik'], { lirik: 'Dark Souls' })
    expect(p.rows).toEqual(['lirik switched to Dark Souls'])
  })

  test('a switch the frame told first is not told again by the poll', () => {
    const p = page()
    live(p, ['lirik'], { lirik: 'Just Chatting' })
    p.frame({
      type: 'stream_event',
      eventType: 'stream:update',
      platform: 'twitch',
      channel: 'lirik',
      game: 'Dark Souls',
      prevGame: 'Just Chatting',
    })
    live(p, ['lirik'], { lirik: 'Dark Souls' })
    expect(p.rows).toEqual(['lirik switched to Dark Souls'])
  })

  test('a go-live and a sign-off, each once whichever source says it first', () => {
    const p = page()
    live(p, [], {})
    live(p, ['x_q'], { x_q: 'Doom' })
    expect(p.rows).toEqual(['x_q went live Doom'])
    p.frame({ type: 'stream_event', eventType: 'stream:online', platform: 'twitch', channel: 'x_q', game: 'Doom' })
    expect(p.rows).toEqual(['x_q went live Doom'])
    // the frame signs it off first; the poll's later misses say nothing more
    p.frame({ type: 'stream_event', eventType: 'stream:offline', platform: 'twitch', channel: 'x_q' })
    live(p, [], {})
    live(p, [], {})
    expect(p.rows).toEqual(['x_q went live Doom', 'x_q went offline'])
    // a poll alone: one short answer is not a sign-off, two are
    live(p, ['x_q'], { x_q: 'Go' })
    live(p, [], {})
    expect(p.rows.length).toBe(3)
    live(p, [], {})
    expect(p.rows.at(-1)).toBe('x_q went offline')
  })

  test('a game learned a read late is not a switch, and a name the server could not check is left as it was', () => {
    const p = page()
    live(p, ['lirik'], {})
    live(p, ['lirik'], { lirik: 'Chess' })
    live(p, ['lirik'], {})
    expect(p.rows).toEqual([])
    for (let i = 0; i < 4; i++) p.tellTabRows('twitch', ['lirik'], [], {}, ['twitch:lirik'])
    live(p, ['lirik'], { lirik: 'Chess' })
    expect(p.rows).toEqual([])
  })

  test('a closed tab leaves the book: coming back is a new baseline', () => {
    const p = page()
    live(p, ['lirik'], { lirik: 'Chess' })
    p.keepTabRows(new Set())
    live(p, ['lirik'], { lirik: 'Go' })
    expect(p.rows).toEqual([])
  })

  test('kick is read the same way, on its own key', () => {
    const p = page()
    p.tellTabRows('kick', ['lirik'], ['lirik'], { lirik: 'Slots' }, [])
    p.tellTabRows('kick', ['lirik'], ['lirik'], { lirik: 'Just Chatting' }, [])
    expect(p.rows).toEqual(['lirik switched to Just Chatting'])
  })
})

describe('the wiring', () => {
  test('the live poll asks every open tab name and reads each answer for rows', () => {
    const live = ml('main-live.js')
    expect(live).toContain("tellTabRows('twitch', twitchNames, data.live, data.games")
    expect(live).toContain("tellTabRows('kick', kickAll, data.kickLive, data.kickGames")
    expect(live).not.toMatch(/twitchAll\.filter\(\(c\) => !liveSetHas\(_swLiveSet/)
  })
  test('the stream_event handler is the one a poll row goes through, and a poll go-live skips the connect-snapshot guesses', () => {
    const main = ml('main.js')
    expect(main).toContain("return type === 'stream_event' ? keepPolledStreamEvent(wrapped) : wrapped")
    expect(main).toContain('if (!msg.vetted && (_alreadyLive || _inGrace)) return')
  })
  test('a went-live / switched-to / went-offline row of a channel open as another tab also lands in the chat on screen', () => {
    const main = ml('main.js')
    expect(main).toContain('const showInReadingChat = (evt) => {')
    expect(main).toMatch(
      /else if \(eventClass === 'event-online' \|\| eventClass === 'event-update' \|\| eventClass === 'event-offline'\) \{\s*showInReadingChat\(evt\)/,
    )
  })
})

// the server sends a followed channel's line to every device, the one reading that channel's chat too: for a channel
// open as a tab the follow line is handed to the room's handler, and one change is one row whichever comes first
describe('the room frame and the followed-channel line are one change', () => {
  const room = (o) => ({ type: 'stream_event', platform: 'twitch', channel: 'lirik', title: '', ...o })
  const follow = (o) => ({ ...room(o), vetted: false })
  const sw = (game, prevGame) => ({ eventType: 'stream:update', game, prevGame })

  test('the room frame first, then the follow line: one row (with and without a previous game)', () => {
    const p = page()
    p.frame(room(sw('Dark Souls', 'Just Chatting')))
    p.frame(follow(sw('Dark Souls', 'Just Chatting')))
    p.frame(follow(sw('Dark Souls', '')))
    expect(p.rows).toEqual(['lirik switched to Dark Souls'])
  })

  test('the follow line first, then the room frame: one row', () => {
    const p = page()
    p.frame(follow(sw('Dark Souls', 'Just Chatting')))
    p.frame(room(sw('Dark Souls', '')))
    p.frame(room(sw('Dark Souls', 'Just Chatting')))
    expect(p.rows).toEqual(['lirik switched to Dark Souls'])
  })

  test('with no follow line at all (before the server change) the room frame alone is a row', () => {
    const p = page()
    p.frame(room(sw('Dark Souls', 'Just Chatting')))
    expect(p.rows).toEqual(['lirik switched to Dark Souls'])
  })

  test('a switch back to an earlier game is a new row, twins or not', () => {
    const p = page()
    p.frame(room(sw('Dark Souls', 'Just Chatting')))
    p.frame(follow(sw('Dark Souls', 'Just Chatting')))
    p.frame(follow(sw('Just Chatting', 'Dark Souls')))
    p.frame(room(sw('Just Chatting', 'Dark Souls')))
    p.frame(room(sw('Dark Souls', 'Just Chatting')))
    p.frame(follow(sw('Dark Souls', 'Just Chatting')))
    expect(p.rows).toEqual([
      'lirik switched to Dark Souls',
      'lirik switched to Just Chatting',
      'lirik switched to Dark Souls',
    ])
  })

  test('a go-live and a sign-off told by both are one row each', () => {
    const p = page()
    p.frame(follow({ eventType: 'stream:online', game: 'Chess' }))
    p.frame(room({ eventType: 'stream:online', game: 'Chess' }))
    expect(p.rows).toEqual(['lirik went live Chess'])
  })

  test('the follow handler hands a tab channel its line to the room handler instead of dropping it', () => {
    const main = ml('main.js')
    expect(main).toContain("roomStreamEvent?.({ ...msg, type: 'stream_event', vetted: !!msg.fresh })")
  })
})
