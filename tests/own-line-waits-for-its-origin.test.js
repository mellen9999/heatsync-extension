/**
 * A line of yours typed on another device (the rust app, the phone, the site) is drawn ONCE, already folded:
 * it is not drawn the moment its echo lands. Before, the twitch echo drew a [T] row, kick's echo drew a [K] row
 * beside it, and a moment later the server's word turned one into [H] and took the other away: the row you had
 * just read changed under your eyes. Now it waits (up to HS_HOLD_MS) for the origin, the send's notice or the
 * seed, and the pane only ever grows with rows that stay. The tag is the chat's letter until a second chat's
 * copy folds in: a row may turn [T] -> [H] when that leg lands, and never goes back.
 *
 * Every arrival order of the events a send brings to the OTHER device of its sender, on the real code the
 * one-send-one-row sweep runs (tests/helpers/send-fold-device.js), watching the pane after each event: a row that
 * was on screen must still be there, unchanged in id and mark, after the next.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import {
  append,
  device,
  H,
  msgFor,
  OFFSET,
  render,
  settle,
  setupDevices,
  TEXT,
  teardownDevices,
  WHO,
  wire,
} from './helpers/send-fold-device.js'

beforeAll(setupDevices)
afterAll(teardownDevices)
afterEach(() => setSystemTime())

const T0 = 1_800_000_000_000
let runNo = 0

const shot = (d) => d.pane.children.map((r) => `${r._hsMsg.id}${r.badge.textContent}`)

/** plays `events` (each at `at` ms) on the other device of a twitch+kick send; the pane after every one */
async function play(events, { orderOf = (e) => e, plats = ['twitch', 'kick'] } = {}) {
  const n = ++runNo
  setSystemTime(new Date(T0))
  const d = device({ kind: 'other', host: 'twitch' })
  H.cur = d
  wire(d)
  const sid = `own-${n}`
  for (const p of plats) d.legs[p] = msgFor(p, `own-${p}-${n}`, WHO[p], TEXT, OFFSET[p], T0)
  d.serverOrigins = plats.map((p) => ({ platform: p, message_id: d.legs[p].id, origin: 'heatsync', send_id: sid }))
  const shots = []
  for (const [at, ev] of orderOf(events)) {
    setSystemTime(new Date(T0 + at))
    const [what, p] = ev.split(':')
    if (what === 'echo') {
      const m = d.legs[p]
      d.bufs[p].push(m)
      d.bufs[p].sort((a, b) => a.time - b.time)
      if (d.ingest[p](m)) append(d, m)
    } else if (what === 'origin') {
      H.origins.hsOriginLive({ platform: p, channel: 'room', id: d.legs[p].id, sendId: sid })
    } else if (what === 'seed') {
      H.origins.hsOriginsReseed()
    } else if (what === 'notice') {
      d.inp.trackSentMessage(TEXT, 'heatsync')
      d.inp.retroFoldOwnEchoes()
    }
    await settle(d, what === 'seed')
    shots.push(`${ev}: ${shot(d).join(' ') || '-'}`)
  }
  return { d, shots }
}

// the rows on screen only ever stay: nothing drawn is removed, and a mark only ever turns into [H] (a fold)
function flickers(shots) {
  const rows = (s) => (s.split(': ')[1] === '-' ? [] : s.split(': ')[1].split(' '))
  for (let i = 1; i < shots.length; i++) {
    const was = rows(shots[i - 1])
    const now = rows(shots[i])
    for (const r of was) {
      if (now.includes(r)) continue
      const id = r.replace(/\[.\]$/, '')
      if (!r.endsWith('[H]') && now.includes(`${id}[H]`)) continue // folded: its other chat's copy landed
      return `${shots[i - 1]}  ->  ${shots[i]}`
    }
  }
  return ''
}

function* permutations(items) {
  if (items.length <= 1) return yield items
  for (let i = 0; i < items.length; i++)
    for (const p of permutations([...items.slice(0, i), ...items.slice(i + 1)])) yield [items[i], ...p]
}

describe('your own line from another device', () => {
  test('the order it really comes in: echoes, then the origins. one row, [H], drawn once', async () => {
    const { d, shots } = await play(
      [
        [0, 'echo:twitch'],
        [150, 'echo:kick'],
        [300, 'origin:twitch'],
        [450, 'origin:kick'],
      ].map(([at, ev]) => [at - 120 > 0 ? at - 120 : at, ev]),
    )
    expect(flickers(shots)).toBe('')
    expect(shot(d)).toHaveLength(1)
    expect(d.pane.children[0].badge.textContent).toBe('[H]')
    // nothing was drawn at all before the server had said where it came from
    expect(shots[0].endsWith(': -') && shots[1].endsWith(': -')).toBe(true)
  })

  test('with the send known first (the notice beat the echoes) the first row draws at once as its chat, [H] once kick folds in', async () => {
    const { shots } = await play([
      [0, 'notice'],
      [20, 'echo:twitch'],
      [60, 'echo:kick'],
    ])
    expect(shots[1]).toMatch(/own-twitch-\d+\[T\]$/) // the notice names no second chat: the chat's own letter
    expect(shots[2]).toMatch(/own-twitch-\d+\[H\]/) // kick's copy answered the same send: the row is one send on 2 chats
    expect(flickers(shots)).toBe('')
  })

  test('every order of echoes, origins and the seed: no row drawn is ever taken back or changed', async () => {
    const bad = []
    let count = 0
    for (const order of permutations(['echo:twitch', 'echo:kick', 'origin:twitch', 'origin:kick', 'seed'])) {
      // kick's copy landing before twitch's is the one order nothing can hold for: a kick-only send looks the same
      if (order.indexOf('echo:kick') < order.indexOf('echo:twitch')) continue
      count++
      const { shots } = await play(order.map((ev, i) => [i * 40, ev]))
      const f = flickers(shots)
      if (f) bad.push(`${order.join(' > ')}   ${f}`)
    }
    expect(`${bad.length} of ${count} orders flicker:\n${bad.slice(0, 12).join('\n')}`).toBe(
      `0 of ${count} orders flicker:\n`,
    )
  })

  test('nobody says anything: after the wait the lines draw as they always did, and no line is lost', async () => {
    const { d } = await play([
      [0, 'echo:twitch'],
      [150, 'echo:kick'],
    ])
    expect(shot(d)).toHaveLength(0)
    setSystemTime(new Date(T0 + 150 + H.origins.HS_HOLD_MS + 1))
    d.renderAsked = true
    await settle(d)
    render(d)
    expect(shot(d)).toHaveLength(2)
  })
})
