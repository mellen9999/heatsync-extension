/**
 * The pictures a first Tab lands on are loaded before the Tab (emote-warm.js): what you use, your own, the global sets.
 * At idle, once per set load, in small chunks, never while the page is hidden, never from a key. Real code, carved:
 * emote-warm.js over the real rung ladders; stubs are the sets, an idle queue, a manual clock and Image.
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cwCatsOf } from '../src/lib/emote-cw.js'

const SRC = join(import.meta.dir, '..', 'src')
const ROOT = join(SRC, 'multichat')
const WARM = readFileSync(join(ROOT, 'emote-warm.js'), 'utf8')
const RUNGS = readFileSync(join(ROOT, 'emote-rungs.js'), 'utf8')

let images
let idle
let timers
let now
let hidden
let listeners
let world
let rig

const e = (source, name, extra = {}) => ({
  url:
    source === 'twitch'
      ? `https://static-cdn.jtvnw.net/emoticons/v2/${name}/default/dark/1.0`
      : `https://cdn.${source}/e/${name}/1x.webp`,
  source,
  hash: name,
  ...extra,
})
const set = (list) => new Map(list)
const tick = (ms) => {
  now += ms
  for (const t of [...timers]) {
    if (t.at <= now) {
      timers.splice(timers.indexOf(t), 1)
      t.fn()
    }
  }
}
/** the browser gets idle: the oldest asked idle callback runs */
const idleRun = () => idle.shift()?.fn({ timeRemaining: () => 40 })
/** everything the warm will do, idle slice after slice */
const drain = () => {
  for (let i = 0; i < 200 && (idle.length || timers.length); i++) {
    if (idle.length) idleRun()
    else tick(100)
  }
}

beforeEach(() => {
  images = []
  idle = []
  timers = []
  now = 0
  hidden = false
  listeners = []
  world = {
    emoteCache: set([]),
    yours: set([]),
    room: set([]),
    uses: new Map(),
    blocked: new Set(),
    hiddenFor: new Set(),
    saveData: false,
    rung: 1,
    asked: [],
  }
  class FakeImage {
    set src(v) {
      images.push(v)
    }
    decode() {
      return Promise.resolve()
    }
  }
  rig = new Function(
    'emoteCache',
    'viewerPersonalEmotes',
    'activeTabEmotePools',
    'loadEmoteFrecency',
    'hsEmoteHiddenForViewer',
    'cwCatsOf',
    'emoteIsBlocked',
    'hsWantedRung',
    'Image',
    'document',
    'window',
    'navigator',
    'setTimeout',
    'lawPeople',
    'lawTabList',
    `${RUNGS}\nconst getChatResUrl = (u, v) => hsEmoteFileUrl(u, hsWantedRung(), v)\n${WARM}\nreturn { emoteWarmSchedule, emoteWarmFiles }`,
  )(
    world.emoteCache,
    world.yours,
    () => [world.room],
    () => world.uses,
    (em) => world.hiddenFor.has(em),
    cwCatsOf,
    (name) => world.blocked.has(name),
    () => world.rung,
    FakeImage,
    {
      get hidden() {
        return hidden
      },
      addEventListener: (type, fn) => listeners.push({ type, fn }),
    },
    { requestIdleCallback: (fn, o) => idle.push({ fn, timeout: o?.timeout }) },
    {
      get connection() {
        return { saveData: world.saveData }
      },
    },
    (fn, ms) => {
      const t = { fn, at: now + ms }
      timers.push(t)
      return t
    },
    (q) => world.asked.push(['people', q]),
    (q) => world.asked.push(['list', q]),
  )
})

describe('the pictures load at idle, in order, in small chunks', () => {
  test('nothing starts when the sets load; the first slice at idle, the rest a moment apart', () => {
    for (let i = 0; i < 125; i++) world.emoteCache.set(`Glob${i}`, e('twitch', `g${i}`))
    rig.emoteWarmSchedule()
    expect(images).toHaveLength(0)
    expect(idle).toHaveLength(1)
    idleRun()
    expect(images).toHaveLength(50)
    tick(99)
    expect(idle).toHaveLength(0)
    tick(1)
    idleRun()
    expect(images).toHaveLength(100)
    tick(100)
    idleRun()
    expect(images).toHaveLength(125)
    expect(idle).toHaveLength(0)
    expect(timers).toHaveLength(0)
  })

  test('the order: names you use, then yours, then twitch, 7tv, bttv, ffz', () => {
    world.emoteCache.set('F', e('ffz', 'f1'))
    world.emoteCache.set('B', e('bttv', 'b1'))
    world.emoteCache.set('S', e('7tv', 's1'))
    world.emoteCache.set('K', e('twitch', 'k1'))
    world.yours.set('Mine', e('7tv', 'mine'))
    world.room.set('Pog', e('7tv', 'pog'))
    world.uses.set('Pog', 5) // a room emote you send
    rig.emoteWarmSchedule()
    drain()
    expect(images.map((u) => u.match(/pog|mine|k1|s1|b1|f1/)?.[0])).toEqual(['pog', 'mine', 'k1', 's1', 'b1', 'f1'])
  })

  test('each global set goes short names first, then by name, as the desktop and terminal apps: Kappa and 4Head are in the first slice', () => {
    const tw = (id) => ({
      url: `https://static-cdn.jtvnw.net/emoticons/v2/${id}/default/dark/1.0`,
      source: 'twitch',
      hash: String(id),
    })
    // twitch's own order: the newest (and longest) first, the classics last
    for (let i = 0; i < 40; i++) world.emoteCache.set(`NewHolidayEmote${i}`, tw(`emotesv2_${i}`))
    world.emoteCache.set('4Head', tw(354))
    world.emoteCache.set('Kappa', tw(25))
    world.emoteCache.set('S', e('7tv', 's1'))
    rig.emoteWarmSchedule()
    idleRun()
    expect(images.slice(0, 2).map((u) => u.split('/')[5])).toEqual(['354', '25'])
    drain()
    // a set's own order never decides: by length, then by name, the same every time; 7tv still follows twitch
    expect(images.slice(2, 5).map((u) => u.split('/')[5])).toEqual(['emotesv2_0', 'emotesv2_1', 'emotesv2_2'])
    expect(images[12]).toContain('emotesv2_10') // the 17-letter names after the 16-letter ones
    expect(images[42]).toContain('s1')
  })

  test("the open room's own set is warmed too, in turn with the globals, short names first, so neither waits behind the other", () => {
    for (let i = 0; i < 5; i++) world.emoteCache.set(`Glob${i}`, e('twitch', `g${i}`))
    world.room.set('roomLongestName', e('7tv', 'r-long'))
    world.room.set('Pog', e('7tv', 'r-pog'))
    world.room.set('catJAM', e('7tv', 'r-cat'))
    rig.emoteWarmSchedule()
    idleRun()
    const id = (u) => u.match(/\/(g\d|r-\w+)\//)?.[1]
    expect(images.map(id)).toEqual(['g0', 'r-pog', 'g1', 'r-cat', 'g2', 'r-long', 'g3', 'g4'])
  })

  test('yours, the globals and a big room each keep their own cap, none squeezing out another', () => {
    for (let i = 0; i < 1000; i++) world.yours.set(`Y${i}`, e('twitch', `y${i}`))
    for (let i = 0; i < 1000; i++) world.emoteCache.set(`G${i}`, e('7tv', `g${i}`))
    for (let i = 0; i < 2000; i++) world.room.set(`R${i}`, e('7tv', `r${i}`))
    rig.emoteWarmSchedule()
    drain()
    expect(images.filter((u) => /\/y\d+\//.test(u))).toHaveLength(800)
    expect(images.filter((u) => /\/g\d+\//.test(u))).toHaveLength(800)
    expect(images.filter((u) => /\/r\d+\//.test(u))).toHaveLength(1500)
    // taken in turn: the first slice holds some of each
    expect(images.slice(0, 3).map((u) => u.match(/\/([ygr])\d+\//)?.[1])).toEqual(['y', 'g', 'r'])
  })

  test("another room is another set: its pictures are loaded, the last room's let go", () => {
    world.room.set('Pog', e('7tv', 'r-pog'))
    rig.emoteWarmSchedule()
    drain()
    expect(images.some((u) => u.includes('r-pog'))).toBe(true)
    world.room.clear()
    world.room.set('Other', e('7tv', 'r-other'))
    world.room.set('Two', e('7tv', 'r-two'))
    rig.emoteWarmSchedule()
    drain()
    expect(images.filter((u) => u.includes('r-other') || u.includes('r-two'))).toHaveLength(2)
    expect(images.filter((u) => u.includes('r-pog'))).toHaveLength(1)
  })

  test("the file is the one the Tab step draws: the screen's rung, 7tv as webp, twitch at 1.0", () => {
    world.emoteCache.set(
      'K',
      e('twitch', 'k1', { url: 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/3.0' }),
    )
    world.emoteCache.set('S', { url: 'https://cdn.7tv.app/emote/01ABC/4x.avif', source: '7tv' })
    rig.emoteWarmSchedule()
    drain()
    expect(images).toEqual([
      'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/1.0',
      'https://cdn.7tv.app/emote/01ABC/1x.webp',
    ])
  })

  test('a blocked, hidden, flagged or non-https emote is never fetched', () => {
    const hid = e('7tv', 'hid')
    world.hiddenFor.add(hid)
    world.emoteCache.set('Blocked', e('7tv', 'blocked'))
    world.blocked.add('Blocked')
    world.emoteCache.set('Hid', hid)
    world.emoteCache.set('Flag', e('7tv', 'flag', { cwCats: ['sexual'] }))
    world.emoteCache.set('Plain', { url: 'http://cdn.example/x.webp', source: '7tv' })
    world.emoteCache.set('NoUrl', { source: '7tv' })
    world.emoteCache.set('Ok', e('7tv', 'ok'))
    rig.emoteWarmSchedule()
    drain()
    expect(images).toEqual(['https://cdn.7tv/e/ok/1x.webp'])
  })

  test('bounded: 800 global files at most, however big the sets', () => {
    for (let i = 0; i < 900; i++) world.emoteCache.set(`G${i}`, e('twitch', `g${i}`))
    rig.emoteWarmSchedule()
    drain()
    expect(images).toHaveLength(800)
  })
})

describe('what is held stays within the cap, best first', () => {
  test('yours arriving after the globals filled their cap is loaded, and the globals already held are not asked again', () => {
    for (let i = 0; i < 900; i++) world.emoteCache.set(`G${i}`, e('twitch', `g${i}`))
    rig.emoteWarmSchedule()
    drain()
    expect(images).toHaveLength(800)
    expect(images).not.toContain('https://static-cdn.jtvnw.net/emoticons/v2/mine/default/dark/1.0')
    world.yours.set('Mine', e('twitch', 'mine'))
    rig.emoteWarmSchedule()
    drain()
    expect(images).toHaveLength(801)
    expect(images[800]).toContain('/mine/')
    expect(rig.emoteWarmFiles()).toHaveLength(801)
    expect(rig.emoteWarmFiles()[0]).toContain('/mine/')
  })
})

describe('the Tab list is run once before the first Tab', () => {
  test('at idle, once per set load, never when the sets land', () => {
    world.emoteCache.set('Kappa', e('twitch', '25'))
    rig.emoteWarmSchedule()
    expect(world.asked).toEqual([])
    idleRun()
    expect(world.asked).toEqual([
      ['people', 'ka'],
      ['list', 'ka'],
    ])
    rig.emoteWarmSchedule() // the same sets: nothing
    drain()
    expect(world.asked).toHaveLength(2)
  })
})

describe('the first slice is prompt', () => {
  test('a busy page starts the first slice within half a second, and every later slice within 300ms', () => {
    for (let i = 0; i < 125; i++) world.emoteCache.set(`Glob${i}`, e('twitch', `g${i}`))
    rig.emoteWarmSchedule()
    expect(idle[0].timeout).toBeLessThanOrEqual(500)
    idleRun()
    tick(150)
    expect(idle[0].timeout).toBeLessThanOrEqual(300)
  })
})

describe('once per set load', () => {
  test('the same sets again is nothing; a changed set loads only what is new', () => {
    world.emoteCache.set('A', e('twitch', 'a'))
    rig.emoteWarmSchedule()
    rig.emoteWarmSchedule()
    expect(idle).toHaveLength(1)
    drain()
    expect(images).toHaveLength(1)
    rig.emoteWarmSchedule() // nothing changed
    expect(idle).toHaveLength(0)
    world.emoteCache.set('B', e('twitch', 'b'))
    rig.emoteWarmSchedule()
    drain()
    expect(images.map((u) => u.split('/').slice(-4)[0])).toEqual(['a', 'b'])
  })

  test('a page in the background loads nothing until it is shown, then goes on', () => {
    for (let i = 0; i < 5; i++) world.emoteCache.set(`G${i}`, e('twitch', `g${i}`))
    hidden = true
    rig.emoteWarmSchedule()
    drain()
    expect(images).toHaveLength(0)
    expect(listeners.map((l) => l.type)).toEqual(['visibilitychange'])
    hidden = false
    listeners[0].fn()
    drain()
    expect(images).toHaveLength(5)
  })

  test('data saver on: nothing is fetched that was not asked for', () => {
    world.emoteCache.set('A', e('twitch', 'a'))
    world.saveData = true
    rig.emoteWarmSchedule()
    expect(idle).toHaveLength(0)
    drain()
    expect(images).toHaveLength(0)
  })
})

describe('never from a key', () => {
  const input = readFileSync(join(ROOT, 'input.js'), 'utf8')
  test('input.js never names the warm: no key, no Tab, no input event reaches it', () => {
    expect(input).not.toMatch(/emoteWarm/)
  })

  test('only the places that load the sets, and the tab switch, ask for it', () => {
    const callers = []
    const walk = (dir) => {
      for (const d of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, d.name)
        if (d.isDirectory()) walk(p)
        else if (d.name.endsWith('.js') && /emoteWarmSchedule\(/.test(readFileSync(p, 'utf8')))
          callers.push(p.slice(SRC.length + 1))
      }
    }
    walk(SRC)
    expect(callers.sort()).toEqual([
      'multichat/emote-warm.js',
      'multichat/emotes.js',
      'multichat/main-storage.js',
      'multichat/main-tabs.js',
    ])
  })

  test('the per-key hook of the box (catalogWarm) never reaches it either', () => {
    const CATALOG = readFileSync(join(ROOT, 'catalog-search.js'), 'utf8')
    expect(CATALOG).not.toMatch(/emoteWarm/)
    expect(WARM).not.toMatch(/addEventListener\('(key|input|beforeinput)/)
  })
})

describe('a warmed picture that fails changes nothing for the rows', () => {
  test('the warm hears no error, writes no fallback or failure mark, and a failed file leaves the sets as they were', () => {
    // the page-wide fallback and the comeback key on a row's <img> (the document error listener, dataset.hsEc*);
    // a warmed Image is never in the page, so a provider that is down is the row's own first failure, as before
    expect(WARM).not.toMatch(/['"]error['"]|onerror|hsEc|hsEmoteAsName|hsComeback|dataset/)
    world.emoteCache.set('Down', e('twitch', 'down'))
    const before = JSON.stringify([...world.emoteCache])
    rig.emoteWarmSchedule()
    idleRun()
    expect(images).toHaveLength(1)
    expect(JSON.stringify([...world.emoteCache])).toBe(before)
    // the same file asked again is not held back by the failure: the next run keeps what it holds, nothing is marked
    world.emoteCache.set('Other', e('twitch', 'other'))
    rig.emoteWarmSchedule()
    idleRun()
    expect(images).toHaveLength(2)
  })
})
