/**
 * The host canary (scripts/canary/host.ts) is the early warning for a platform changing its page:
 * a check counts only when it fails on two fresh profiles, and a red is one sentence a person can
 * read. The deciding and the wording are pure (verdict.ts, landmarks.ts `judge`), run here on
 * records of a page the way a live run would write them.
 */
import { describe, expect, test } from 'bun:test'
import { judge } from '../scripts/canary/landmarks.ts'
import { decide, sentence } from '../scripts/canary/verdict.ts'

const P = (check, text = check) => ({ check, text })

describe('what counts', () => {
  test('a check counts only when it fails on the second look too', () => {
    const v = decide([P('panel'), P('rows')], [P('panel')])
    expect(v.counted.map((p) => p.check)).toEqual(['panel'])
    expect(v.flaked.map((p) => p.check)).toEqual(['rows'])
  })

  test('no second look (the browser would not start) is not proof it held: everything counts', () => {
    expect(decide([P('panel'), P('rows')], null).counted).toHaveLength(2)
  })

  test('a page that held the second time counts nothing', () => {
    expect(decide([P('composer')], []).counted).toEqual([])
  })

  test('the panel is said first, then the landmarks, then the composer', () => {
    const v = decide(
      [P('composer'), P('sidebar'), P('top bar'), P('panel')],
      [P('composer'), P('sidebar'), P('top bar'), P('panel')],
    )
    expect(v.counted.map((p) => p.check)).toEqual(['panel', 'top bar', 'sidebar', 'composer'])
  })
})

describe('the sentence', () => {
  test('a red host in full, the others in two words', () => {
    const s = sentence([
      {
        host: 'kick',
        status: 'fail',
        ran: 2,
        counted: [P('panel', 'panel 340x0 off screen'), P('top bar', 'top bar matched div.a.b.c 1600x900, not a bar')],
      },
      { host: 'twitch', status: 'ok', flaked: [] },
      { host: 'youtube', status: 'skipped', why: 'no live page from this address' },
    ])
    expect(s).toBe(
      'kick: panel 340x0 off screen; top bar matched div.a.b.c 1600x900, not a bar (2/2); twitch ok; youtube not checked: no live page from this address',
    )
  })

  test('a red that had no second look says so', () => {
    expect(sentence([{ host: 'kick', status: 'fail', ran: 1, counted: [P('panel', 'panel 340x0 off screen')] }])).toBe(
      'kick: panel 340x0 off screen (1/1, no second look)',
    )
  })
})

/** a page record: [tag, classes, box, drawn] per candidate for the top bar, in page order */
function kickPage(bars, vars = {}, panel = [1260, 80, 340, 820]) {
  const nodes = bars.map(([tag, cls, box, pe = 'auto'], i) => ({
    i,
    parent: null,
    tag,
    id: '',
    cls: cls.split(' '),
    pos: 'fixed',
    pe,
    vis: 'visible',
    box,
    hit: pe !== 'none' && box[3] > 0,
  }))
  const add = (tag, id, box) =>
    nodes.push({
      i: nodes.length,
      parent: null,
      tag,
      id,
      cls: [],
      pos: 'static',
      pe: 'auto',
      vis: 'visible',
      box,
      hit: true,
    })
  const idx = (tag, id, box) => {
    add(tag, id, box)
    return nodes.length - 1
  }
  return {
    host: 'kick',
    taken: '2026-12-18',
    viewport: [1600, 900],
    nodes,
    landmarks: {
      topBar: bars.map((_, i) => i),
      sidebar: [idx('div', 'sidebar-wrapper', [0, 0, 260, 900])],
      chatroom: [idx('div', 'channel-chatroom', [0, 0, 0, 0])],
      player: [idx('div', 'injected-channel-player', [260, 86, 1000, 563])],
      main: [idx('main', '', [260, 0, 1000, 900])],
      video: [idx('video', '', [260, 86, 1000, 563])],
    },
    observed: { panel, vars: { '--hs-kick-topnav-h': '80px', '--hs-kick-sidebar-w': '260px', ...vars } },
  }
}
const HEADER = ['header', 'fixed inset-x-0 top-0', [0, 0, 1600, 80]]

describe('what is wrong with a page, in words', () => {
  test('kick as it is today: nothing', () => {
    expect(judge(kickPage([HEADER]))).toEqual([])
  })

  test("a page-wide wrapper read as the bar: the panel's top at the bottom of the window", () => {
    const wrap = ['div', 'group/main flex h-xvh flex-col', [0, 0, 1600, 900]]
    const p = judge(kickPage([wrap, HEADER], { '--hs-kick-topnav-h': '900px' }, [1260, 900, 340, 0]))
    expect(p.map((x) => x.text)).toContain('panel 340x0 off screen')
    expect(p.map((x) => x.text)).toContain('top bar matched div.group/main.flex.h-xvh 1600x900, not a bar')
  })

  test('a see-through layer over the bar read as the bar: the panel starts 36px under it', () => {
    const blur = ['div', 'pointer-events-none progressive-blur fixed', [0, 0, 1600, 116], 'none']
    const p = judge(kickPage([blur, HEADER], { '--hs-kick-topnav-h': '116px' }, [1260, 116, 340, 784]))
    expect(p.map((x) => x.text)).toContain(
      'top bar matched div.pointer-events-none.progressive-blur.fixed 1600x116, not a bar',
    )
    expect(p.map((x) => x.check)).toContain('panel position')
  })

  test('no bar at all is said, not silently fine', () => {
    expect(judge(kickPage([])).map((x) => x.text)).toContain('top bar not found')
  })

  test('a landmark that is the wrong size is said with its size', () => {
    const sk = kickPage([HEADER])
    sk.nodes[sk.landmarks.sidebar[0]].box = [0, 0, 1600, 900]
    expect(judge(sk).map((x) => x.text)).toContain('sidebar 1600x900, wider than 400px')
  })

  test('a panel that never mounted is said', () => {
    const sk = kickPage([HEADER])
    sk.observed.panel = null
    expect(judge(sk).map((x) => x.text)).toContain('panel never mounted')
  })
})
