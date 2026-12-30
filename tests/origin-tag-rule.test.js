/**
 * The tag before a line's name: [T] / [K] / [Y] is the one chat the line is in, whichever app sent it and signed
 * in or not; [H] is one send that reached 2+ chats (one row folded from its legs, or your own fan-out) or a
 * line posted only on heatsync. A message id the server names as heatsync-sent gives the row its send id for the
 * fold and NOTHING more. The same decision in the ext, desktop and terminal.
 *
 * The real own-echo blocks, echo dedup, hs-origins.js and merged-tab.js run (tests/helpers/send-fold-device.js).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import {
  append,
  buildRow,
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
  WHO_ELSE,
  wire,
} from './helpers/send-fold-device.js'

beforeAll(setupDevices)
afterAll(() => {
  teardownDevices()
  delete globalThis.hsAuthToken
})
beforeEach(() => {
  delete globalThis.hsAuthToken
})

let n = 0
const marks = (d) => d.pane.children.map((r) => r.badge.textContent)

/** a fresh screen: `kind` sender (typed here, tracked) or viewer; `plats` is where a sender's send went */
function screen({ kind, plats = [], sendId = '' }) {
  const d = device({ kind, host: plats[0] || 'twitch' })
  H.cur = d
  wire(d)
  if (kind === 'sender') d.inp.trackSentMessage(TEXT, plats[0], 'synth', plats.length, false, sendId, undefined, plats)
  return d
}
/** one leg's echo, as the handler takes it in (a dual-send drop stays in the buffer, the pane folds it) */
function echo(d, plat, id, who, dt, text = TEXT) {
  const m = msgFor(plat, id, who, text, dt, Date.now())
  d.bufs[plat].push(m)
  d.bufs[plat].sort((a, b) => a.time - b.time)
  if (d.ingest[plat](m)) append(d, m)
  return m
}
const origin = (plat, id, sendId, legs) => H.origins.hsOriginLive({ platform: plat, channel: 'room', id, sendId, legs })

describe('signed in or out never changes the letter', () => {
  for (const auth of [false, null, undefined, true]) {
    test(`own send to twitch only, hsAuthToken ${auth}: [T]`, async () => {
      if (auth !== undefined) globalThis.hsAuthToken = auth
      const d = screen({ kind: 'sender', plats: ['twitch'], sendId: `solo-${++n}` })
      echo(d, 'twitch', `tag-solo-${n}`, WHO.twitch, 0)
      await settle(d, true)
      expect(marks(d)).toEqual(['[T]'])
    })
  }

  for (const auth of [false, true]) {
    test(`own fan-out twitch + kick, hsAuthToken ${auth}: one row, [H]`, async () => {
      globalThis.hsAuthToken = auth
      const d = screen({ kind: 'sender', plats: ['twitch', 'kick'], sendId: `fan-${++n}` })
      // the first echo alone already stands for the send: [H] before the other leg lands
      echo(d, 'twitch', `tag-fan-t-${n}`, WHO.twitch, 0)
      expect(marks(d)).toEqual(['[H]'])
      echo(d, 'kick', `tag-fan-k-${n}`, WHO.kick, OFFSET.kick)
      await settle(d, true)
      render(d)
      expect(marks(d)).toEqual(['[H]'])
    })
  }

  test('own send to kick only, signed out: [K]', async () => {
    globalThis.hsAuthToken = false
    const d = screen({ kind: 'sender', plats: ['kick'], sendId: `ksolo-${++n}` })
    echo(d, 'kick', `tag-ksolo-${n}`, WHO.kick, 0)
    await settle(d, true)
    expect(marks(d)).toEqual(['[K]'])
  })
})

describe("somebody else's lines", () => {
  test('a stranger line whose id the server named, on ONE leg here: [T]', async () => {
    const d = screen({ kind: 'viewer' })
    const t = echo(d, 'twitch', `tag-one-${++n}`, WHO_ELSE.twitch, 0)
    origin('twitch', t.id, `their-send-${n}`)
    await settle(d, true)
    render(d)
    expect(marks(d)).toEqual(['[T]'])
    expect(t.hsSendId).toBe(`their-send-${n}`) // the id is kept for the fold, it is not the tag
  })

  test("a stranger's send on 2 legs, folded in a merged tab: one row [H]", async () => {
    const d = screen({ kind: 'viewer' })
    const sid = `their-two-${++n}`
    const t = echo(d, 'twitch', `tag-two-t-${n}`, WHO_ELSE.twitch, 0)
    const k = echo(d, 'kick', `tag-two-k-${n}`, WHO_ELSE.kick, OFFSET.kick)
    expect(marks(d)).toEqual(['[T]', '[K]']) // nothing names them one send yet
    origin('twitch', t.id, sid)
    origin('kick', k.id, sid)
    await settle(d, true)
    expect(marks(d)).toEqual(['[H]'])
  })

  test('a late seed flips only the rows it folds', async () => {
    const d = screen({ kind: 'viewer' })
    const a = `seed-a-${++n}`
    const ta = echo(d, 'twitch', `tag-seed-at-${n}`, WHO_ELSE.twitch, 0, 'send a')
    const ka = echo(d, 'kick', `tag-seed-ak-${n}`, WHO_ELSE.kick, OFFSET.kick, 'send a')
    const b = `seed-b-${n}`
    const tb = echo(d, 'twitch', `tag-seed-bt-${n}`, WHO_ELSE.twitch, 3000, 'send b')
    expect(marks(d)).toEqual(['[T]', '[K]', '[T]'])
    // the server's answer names both legs of a, and b's one leg: b has no second leg here to fold
    d.serverOrigins = [
      { platform: 'twitch', message_id: ta.id, origin: 'heatsync', send_id: a },
      { platform: 'kick', message_id: ka.id, origin: 'heatsync', send_id: a },
      { platform: 'twitch', message_id: tb.id, origin: 'heatsync', send_id: b },
    ]
    H.origins.hsOriginsReseed()
    await settle(d, true)
    expect(marks(d)).toEqual(['[H]', '[T]'])
  })
})

describe('the logos a row draws (the [H] tag is gone)', () => {
  const drawn = (d, m) => buildRow(d, m).marks.map((x) => x.dataset.mark)
  test('a heatsync-only line has none; a plain chat row has its own', () => {
    const d = screen({ kind: 'viewer' })
    expect(drawn(d, { platform: 'heatsync', user: 'someone', text: 'hi', id: 'hs-only-2' })).toEqual([])
    expect(drawn(d, { platform: 'kick', user: 'someone', text: 'hi', id: 'plain-2' })).toEqual(['[K]'])
  })
  test('a send on 2+ chats draws each chat it is known in, in twitch, kick, youtube order', () => {
    const d = screen({ kind: 'viewer' })
    const m = { platform: 'youtube', user: 'me', text: 'hi', id: 'multi-2', hsMulti: true, hsLegs: ['kick', 'twitch'] }
    expect(drawn(d, m)).toEqual(['[T]', '[K]', '[Y]'])
  })
  test("the server counts the chats and names none: another person's line draws the one chat it was seen on", () => {
    const d = screen({ kind: 'viewer' })
    expect(drawn(d, { platform: 'twitch', user: 'them', text: 'hi', id: 'multi-3', hsMulti: true })).toEqual(['[T]'])
  })
  test('the platforms the server names join the legs seen, in the fixed order', () => {
    const d = screen({ kind: 'viewer' })
    const m = {
      platform: 'kick',
      user: 'them',
      text: 'hi',
      id: 'multi-4',
      hsMulti: true,
      hsChats: ['youtube', 'twitch'],
    }
    expect(drawn(d, m)).toEqual(['[T]', '[K]', '[Y]'])
  })
})

describe('a line only on heatsync', () => {
  test('is [H]; a plain chat row of the same name is not', () => {
    const d = screen({ kind: 'viewer' })
    expect(buildRow(d, { platform: 'heatsync', user: 'someone', text: 'hi', id: 'hs-only-1' }).badge.textContent).toBe(
      '[H]',
    )
    expect(buildRow(d, { platform: 'twitch', user: 'someone', text: 'hi', id: 'tag-plain-1' }).badge.textContent).toBe(
      '[T]',
    )
  })
})

describe("the server's own count (legs) on chat:origin and the seed", () => {
  const lone = (id) => {
    const d = screen({ kind: 'viewer' })
    const m = echo(d, 'twitch', id, WHO_ELSE.twitch, 0)
    return { d, m }
  }

  test('legs 2: [H] for a stranger line even alone in a single-chat tab, flipped in place', () => {
    const { d, m } = lone(`tag-legs2-${++n}`)
    expect(marks(d)).toEqual(['[T]'])
    origin('twitch', m.id, `ls-${n}`, 2)
    expect(marks(d)).toEqual(['[H]'])
    expect(H.origins.hsRowTag(m)).toBe('heatsync')
  })

  test('legs 1: still its chat letter', () => {
    const { d, m } = lone(`tag-legs1-${++n}`)
    origin('twitch', m.id, `ls-${n}`, 1)
    expect(marks(d)).toEqual(['[T]'])
  })

  test('a missing field: still its chat letter, nothing fails', () => {
    const { d, m } = lone(`tag-legsnone-${++n}`)
    origin('twitch', m.id, `ls-${n}`)
    origin('twitch', m.id, `ls-${n}`, undefined)
    origin('twitch', m.id, `ls-${n}`, '2') // not a number: ignored, never assumed
    origin('twitch', m.id, `ls-${n}`, null)
    expect(marks(d)).toEqual(['[T]'])
  })

  test('a re-announce flips a shown row to [H], and a late lower number never takes it back', () => {
    const { d, m } = lone(`tag-reannounce-${++n}`)
    origin('twitch', m.id, `ls-${n}`, 1)
    expect(marks(d)).toEqual(['[T]'])
    origin('twitch', m.id, `ls-${n}`, 2) // the second copy was filed: the first is announced again
    expect(marks(d)).toEqual(['[H]'])
    origin('twitch', m.id, `ls-${n}`, 1) // an old frame arriving late
    expect(marks(d)).toEqual(['[H]'])
    render(d)
    expect(H.origins.hsRowTag(m)).toBe('heatsync')
  })

  test('the seed rows carry it too: a row born after the answer is [H]', async () => {
    const d = screen({ kind: 'viewer' })
    const id = `tag-seedlegs-${++n}`
    d.serverOrigins = [{ platform: 'twitch', message_id: id, origin: 'heatsync', send_id: `ls-${n}`, legs: 2 }]
    H.origins.hsOriginsReseed()
    await settle(d, true)
    const m = echo(d, 'twitch', id, WHO_ELSE.twitch, 0)
    expect(marks(d)).toEqual(['[H]'])
    expect(H.origins.hsRowTag(m)).toBe('heatsync')
  })
})
