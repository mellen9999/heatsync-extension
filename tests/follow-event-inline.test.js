/**
 * A followed streamer going live / switching game has no tab of its own (that is
 * why it arrives as a follow event). It used to render only when the open tab
 * belonged to that streamer — never — so the desktop popup fired and chat showed
 * nothing. It now lands in the chat you are reading.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main.js'), 'utf8')
const at = SRC.indexOf("withGoLivePairing('follow_stream_event'")
const handler = SRC.slice(at, SRC.indexOf('// Handle color map from server', at))

// the one place a stream row lands in the chat on screen (a followed channel's, and a channel open as another tab's)
const helperAt = SRC.indexOf('const showInReadingChat = ')
const helper = SRC.slice(helperAt, SRC.indexOf('// Handle stream events (game switch', helperAt))

describe('follow stream events render inline', () => {
  test('the follow handler hands its row to the chat on screen, which renders on the active tab without requiring it to be the streamer', () => {
    expect(handler).toContain('showInReadingChat(evt)')
    expect(helper).toContain('if (!appendMessage(evt, currentTab)) renderMessages(currentTab)')
    expect(helper).not.toContain('tw === channel')
    expect(helper).not.toContain('isLiveChannelMessage({ channel })) {')
  })

  test('a channel tab keeps the row in its own buffer so a repaint does not drop it', () => {
    expect(helper).toContain('buf.push(evt)')
    expect(helper).toContain("m.type === 'stream-event' && m.text === evt.text")
  })
})

// The server replays the day's follow history on every connect, a moment before
// it announces a fresh go-live. A replayed row carrying the same text (yesterday's
// "went live — World of Warcraft") must not mark that text seen, or today's line drops.
describe('follow history replay', () => {
  const at = SRC.indexOf('function processFollowHistory(')
  const body = SRC.slice(at, SRC.indexOf('function processFollowColors(', at))

  test('reads the realtime dedup but never writes it', () => {
    expect(body).toContain('streamEventDedup.has(text)')
    expect(body).not.toContain('streamEventDedup.set(')
  })
})
