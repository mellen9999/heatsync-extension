/**
 * A sender's emote set that lands late repaints their inline whisper row, even while the pane is scrolled up,
 * and without moving what the reader is looking at: the row is swapped in place (its words only), the offset
 * follows the growth, and nothing is rebuilt or snapped to the bottom.
 *
 * Runs the real upgradeMessagesForSenders + reprocessEmoteTextInPlace over a happy-dom list holding a row
 * drawn by the real buildMessageDiv.
 */
import { describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { escapeHtml } from '../src/lib/utils.js'
import { t } from './en-t.js'
import { mainSource } from './main-src.js'

const SRC = mainSource()
function sliceFn(name) {
  const s = SRC.indexOf(`function ${name}(`)
  if (s === -1) throw new Error(`function not found: ${name}`)
  return SRC.slice(s, SRC.indexOf('\n}\n', s) + 3)
}

function setup({ scrolledUp }) {
  const win = new Window()
  const doc = win.document
  const msgsEl = doc.createElement('div')
  msgsEl.id = 'hs-mc-messages'
  doc.body.appendChild(msgsEl)
  const senderSet = new Set() // the sender's emotes known right now
  // each picture is taller than the word it replaces: the list grows by 16 per emote drawn
  Object.defineProperty(msgsEl, 'scrollHeight', {
    get: () => 1000 + 16 * (msgsEl.innerHTML.match(/<img/g) || []).length,
  })
  msgsEl.scrollTop = 400
  const calls = { render: 0, bottom: 0 }
  const timers = []
  const ring = []
  const irc = { channels: new Map([['jynxzi', {}]]), getMessages: () => ring }
  const scope = {
    document: doc,
    t,
    escapeHtml,
    irc,
    kickChat: null,
    mentionsBuffer: [],
    channelYtMessages: new Map(),
    cleanup: {
      setTimeout: (f) => timers.push(f),
      clearTimeout: () => {
        timers.length = 0
      },
      raf: (f) => f(),
    },
    getIsScrolledUp: () => scrolledUp,
    renderMessages: () => {
      calls.render++
    },
    scrollMsgsToBottom: () => {
      calls.bottom++
    },
    rafOrTimeout: (f) => f(),
    _dropAllTabCaches: () => {},
    reconcileHeatsyncEmoteStates: () => {},
    _unindexMessageDiv: () => {},
    _indexMessageDiv: () => {},
    computeMessageText: () => '',
    isMsgUserDropped: () => false,
    isPlatformHiddenInTab: () => false,
    streamerHidesWords: () => false,
    streamerHeldHtml: () => '',
    timestampsEnabled: false,
    formatTimeFromTs: () => '',
    hsNameParts: () => ({ cls: '', attrs: '', style: '', inner: 'zed' }),
    hsWhisperColour: (c) => c,
    switchTab: () => {},
    // the real dmBodyHtml's contract: the words, a word of the sender's set drawn as a picture
    dmBodyHtml: (m) =>
      m.text
        .split(' ')
        .map((w) => (m.platform === 'twitch' && senderSet.has(w) ? `<img alt="${w}">` : escapeHtml(w)))
        .join(' '),
  }
  const names = Object.keys(scope)
  const fns = new Function(
    ...names,
    `let isScrolledUp = getIsScrolledUp()
    let currentTab = 'live'
    let _renderEpoch = 0
    let _upgradeRenderTimer = null
    const _pendingUpgradeKeys = new Set()
    let _immediateReprocessQueued = false
    ${sliceFn('resolveSenderEmoteKey')}
    ${sliceFn('queueImmediateReprocess')}
    ${sliceFn('reprocessEmoteTextInPlace')}
    ${sliceFn('upgradeMessagesForSenders')}
    ${sliceFn('buildMessageDiv')}
    return { upgradeMessagesForSenders, buildMessageDiv }`,
  )(...names.map((n) => scope[n]))

  const draw = (m) => {
    const div = fns.buildMessageDiv(m, 'live')
    msgsEl.appendChild(div)
    return div
  }
  const flush = () => {
    const fire = timers.splice(0)
    for (const f of fire) f()
  }
  return { ...fns, msgsEl, draw, senderSet, ring, calls, flush }
}

const DM = {
  type: 'inline-dm',
  user: 'Zed',
  login: 'zed',
  userId: '7',
  text: 'psst KEKW over here',
  color: '',
  time: 1700000000000,
  platform: 'twitch',
}

describe('a set that lands late', () => {
  for (const scrolledUp of [true, false]) {
    test(`repaints the whisper row${scrolledUp ? ' while scrolled up' : ''}, rebuilds nothing, snaps nothing`, () => {
      const h = setup({ scrolledUp })
      const m = { ...DM }
      h.ring.push(m)
      const row = h.draw(m) // drawn as text: the sender's set is not here yet
      expect(row.querySelector('.hs-whisper-text').innerHTML).toBe('psst KEKW over here')
      h.senderSet.add('KEKW') // the sender's set lands
      h.upgradeMessagesForSenders(['twitch:7'])
      h.flush()
      expect(row.querySelector('.hs-whisper-text').innerHTML).toBe('psst <img alt="KEKW"> over here')
      expect(row.isConnected).toBe(true) // the same row, not a rebuilt one
    })
  }

  test('scrolled up: the offset follows the growth, the list is not rebuilt, the pane is not snapped to the bottom', () => {
    const h = setup({ scrolledUp: true })
    const m = { ...DM }
    h.ring.push(m)
    h.draw(m)
    h.senderSet.add('KEKW')
    h.upgradeMessagesForSenders(['twitch:7'])
    h.flush()
    expect(h.msgsEl.scrollTop).toBe(416) // 400 + the 16px the picture added: what was on screen stays put
    expect(h.calls.render).toBe(0)
    expect(h.calls.bottom).toBe(0)
  })

  test('a set that is another sender is left alone, and a row that did not change is not redrawn', () => {
    const h = setup({ scrolledUp: true })
    const m = { ...DM }
    h.ring.push(m)
    const row = h.draw(m)
    const span = row.querySelector('.hs-whisper-text')
    h.upgradeMessagesForSenders(['twitch:99'])
    h.flush()
    expect(row.querySelector('.hs-whisper-text')).toBe(span)
    expect(span.innerHTML).toBe('psst KEKW over here')
    expect(h.msgsEl.scrollTop).toBe(400)
  })
})
