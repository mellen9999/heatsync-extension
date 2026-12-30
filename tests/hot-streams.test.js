/**
 * The hottest live streams, in the + tab (the site's /api/live/top list): the rows it builds, what a tap does,
 * and that it has its address (a link in the add form) and its place in the bundle.
 *
 *  - rows come from the grid's own legs (platformUsernames): a streamer live on two platforms is one row, one tab
 *  - adult-flagged streams stay out until the viewer opted in to the sexual category, and the count is said
 *  - a tap adds the tab and opens it; a stream you already have opens that tab and adds nothing
 *  - a failed answer is a retry link, an empty one says so; it is a public read (no login)
 */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { cwHiddenCat } from '../src/lib/emote-cw.js'
import { hotRows, renderHotPicker } from '../src/multichat/hot-streams.js'

const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const EN = JSON.parse(read('src', '_locales', 'en', 'messages.json'))

const stream = (o) => ({
  username: 'zq7',
  displayName: 'zQ7',
  platform: 'twitch',
  category: 'Just Chatting',
  viewerCount: 1200,
  heat: 87,
  ...o,
})

describe('the rows', () => {
  test('a streamer live on twitch and kick is one row with both legs', () => {
    const { rows } = hotRows([stream({ platformUsernames: { twitch: 'ZQ7', kick: 'zq7' } })], { adultHidden: true })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ name: 'zQ7', legs: { twitch: 'zq7', kick: 'zq7' }, viewers: 1200, heat: 87 })
  })

  test('a row with no platformUsernames is its own platform and name', () => {
    const { rows } = hotRows([stream({ platform: 'kick', username: 'streamer_t_17' })], { adultHidden: true })
    expect(rows[0].legs).toEqual({ kick: 'streamer_t_17' })
  })

  test('a youtube row is its handle, else its channel id', () => {
    const a = hotRows([stream({ platform: 'youtube', username: 'x', handle: 'somehandle', platformUsernames: {} })], {
      adultHidden: true,
    })
    expect(a.rows[0].legs.youtube).toBe('somehandle')
    const b = hotRows([stream({ platform: 'youtube', username: 'x', channelId: 'UCabcdefghijklmnopqrstuv' })], {
      adultHidden: true,
    })
    expect(b.rows[0].legs.youtube).toBe('UCabcdefghijklmnopqrstuv')
  })

  test('adult-flagged streams are counted and left out until the viewer opted in', () => {
    const list = [
      stream({ username: 'a' }),
      stream({ username: 'b', matureContent: true }),
      stream({ username: 'c', matureContent: true }),
    ]
    expect(hotRows(list, { adultHidden: true })).toMatchObject({ hidden: 2, rows: [{ legs: { twitch: 'a' } }] })
    expect(hotRows(list, { adultHidden: false })).toMatchObject({ hidden: 0 })
    expect(hotRows(list, { adultHidden: false }).rows).toHaveLength(3)
  })

  test('what the network sends is checked: bad names, repeats, junk and a non-list', () => {
    const list = [
      null,
      'x',
      { username: 7 },
      stream({ username: 'has space' }),
      stream({ username: '../etc' }),
      stream({ username: 'dup' }),
      stream({ username: 'DUP' }),
    ]
    expect(hotRows(list, { adultHidden: true }).rows.map((r) => r.legs.twitch)).toEqual(['dup'])
    expect(hotRows(undefined, { adultHidden: true })).toEqual({ rows: [], hidden: 0 })
    expect(hotRows({ streams: [] }, { adultHidden: true }).rows).toEqual([])
  })

  test('the list is capped, and numbers that are not numbers are zero', () => {
    const many = Array.from({ length: 80 }, (_, i) => stream({ username: `s${i}`, viewerCount: 'lots', heat: -3 }))
    const { rows } = hotRows(many, { adultHidden: true })
    expect(rows).toHaveLength(40)
    expect(rows[0]).toMatchObject({ viewers: 0, heat: 0 })
  })
})

describe('the picker', () => {
  const win = new Window()
  const doc = win.document
  let config
  let added
  let switched
  let asked
  let answer
  let timers

  // one process runs every test file: what this one borrows it puts back
  const BORROWED = [
    'document',
    'config',
    't',
    'apiFetch',
    'makeAddViewShell',
    'makeMcLink',
    'makeMcBtn',
    'renderAddChannelForm',
    'normalizeYtUrl',
    'formatDiscoverCount',
    'formatHeat',
    'setting',
    'hsOwnCwHiddenCat',
    'addChannelsBulk',
    'switchTab',
    'liveTarget',
    'cleanup',
  ]
  const prev = Object.fromEntries(BORROWED.map((k) => [k, k in globalThis ? { v: globalThis[k] } : null]))
  afterAll(() => {
    for (const k of BORROWED) {
      if (prev[k]) globalThis[k] = prev[k].v
      else delete globalThis[k]
    }
  })

  beforeEach(() => {
    doc.body.replaceChildren()
    config = { channels: [] }
    added = []
    switched = []
    asked = []
    answer = { ok: true, data: { streams: [] } }
    timers = []
    globalThis.cleanup = { setTimeout: (fn, ms) => timers.push({ fn, ms }) }
    globalThis.document = doc
    globalThis.config = config
    globalThis.t = (key, subs) => {
      const e = EN[key]
      if (!e) throw new Error(`t('${key}') — no such message in en/messages.json`)
      const args = subs == null ? [] : Array.isArray(subs) ? subs : [subs]
      expect(Object.keys(e.placeholders || {}).length).toBe(args.length)
      let out = e.message
      for (const [name, def] of Object.entries(e.placeholders || {})) {
        out = out.replaceAll(`$${name.toUpperCase()}$`, args[Number(String(def.content).slice(1)) - 1])
      }
      return out
    }
    globalThis.apiFetch = async (path, opts) => {
      asked.push([path, opts])
      return answer
    }
    globalThis.makeAddViewShell = (msgsEl) => {
      msgsEl.textContent = ''
      const w = doc.createElement('div')
      w.className = 'hs-mc-add-pane'
      msgsEl.appendChild(w)
      return w
    }
    globalThis.makeMcLink = (text) => {
      const a = doc.createElement('button')
      a.textContent = text
      return a
    }
    globalThis.makeMcBtn = globalThis.makeMcLink
    globalThis.renderAddChannelForm = () => {}
    globalThis.normalizeYtUrl = (raw) => `https://www.youtube.com/@${raw.replace(/^@/, '')}/live`
    globalThis.formatDiscoverCount = (n) => String(n)
    globalThis.formatHeat = (n) => String(n)
    // the viewer's own content switches, read as emotes.js reads them (only `true` opts in)
    globalThis.setting = () => false
    globalThis.hsOwnCwHiddenCat = (e) => cwHiddenCat(e?.cwCats, (key) => globalThis.setting(key))
    globalThis.addChannelsBulk = (entries) => {
      added.push(...entries)
      for (const e of entries) config.channels.push({ id: e.twitch || e.kick, ...e })
      return entries.length
    }
    globalThis.switchTab = (id) => switched.push(id)
    globalThis.liveTarget = () => 'live'
  })

  const mount = async () => {
    const msgs = doc.createElement('div')
    doc.body.appendChild(msgs)
    await renderHotPicker(msgs)
    return msgs
  }
  const rowsOf = (msgs) => [...msgs.querySelectorAll('.hs-hot-row')]

  test('it asks the public list with no login, in heat order (the route default)', async () => {
    answer = { ok: true, data: { streams: [stream()] } }
    await mount()
    expect(asked).toHaveLength(1)
    expect(asked[0][0]).toBe('/api/live/top?limit=40')
    expect(asked[0][1]).toEqual({ auth: false })
  })

  test('a tap adds the stream as a tab and opens it', async () => {
    answer = { ok: true, data: { streams: [stream({ platformUsernames: { twitch: 'zq7', kick: 'zq7' } })] } }
    const msgs = await mount()
    const rows = rowsOf(msgs)
    expect(rows).toHaveLength(1)
    expect(rows[0].textContent).toContain('zQ7')
    rows[0].click()
    expect(added).toEqual([{ twitch: 'zq7', kick: 'zq7', youtube: '' }])
    expect(switched).toEqual(['zq7'])
  })

  test('a stream you already have opens its tab and adds nothing', async () => {
    config.channels.push({ id: 'zq7', twitch: 'zq7', kick: '', youtube: '' })
    answer = { ok: true, data: { streams: [stream()] } }
    const msgs = await mount()
    const rows = rowsOf(msgs)
    expect(rows[0].textContent).toContain('✓')
    rows[0].click()
    expect(added).toEqual([])
    expect(switched).toEqual(['zq7'])
  })

  test('adult-flagged streams are hidden and the count is said, until the sexual category is on', async () => {
    answer = {
      ok: true,
      data: { streams: [stream({ username: 'a' }), stream({ username: 'b', matureContent: true })] },
    }
    let msgs = await mount()
    expect(rowsOf(msgs)).toHaveLength(1)
    expect(msgs.textContent).toContain('1 adult stream')
    globalThis.setting = (key) => key === 'viewer_show_sexual'
    msgs = await mount()
    expect(rowsOf(msgs)).toHaveLength(2)
    expect(msgs.textContent).not.toContain('adult')
  })

  test('an answer that is not a list is a retry link, an empty one says nobody is live', async () => {
    answer = { ok: false, error: 'boom' }
    let msgs = await mount()
    expect(rowsOf(msgs)).toHaveLength(0)
    expect(msgs.textContent).toContain(EN.mc_pcard_retry.message)
    answer = { ok: true, data: { streams: [], error: 'Failed to fetch streams' } }
    msgs = await mount()
    expect(msgs.textContent).toContain(EN.mc_pcard_retry.message)
    answer = { ok: true, data: { streams: [] } }
    msgs = await mount()
    expect(msgs.textContent).toContain(EN.mc_hot_none.message)
  })

  // nothing in heatsync needs a reload: the list on screen reads again by itself, the rows change where they stand
  test('it reads the list again every minute while it is on screen, and the rows change in place', async () => {
    answer = { ok: true, data: { streams: [stream({ username: 'one' })] } }
    const msgs = await mount()
    expect(timers.map((x) => x.ms)).toEqual([60000])
    expect(rowsOf(msgs).map((r) => r.textContent)).toEqual([expect.stringContaining('zQ7')])
    const list = rowsOf(msgs)[0].parentElement
    answer = {
      ok: true,
      data: {
        streams: [stream({ username: 'two', displayName: 'Two' }), stream({ username: 'three', displayName: 'Three' })],
      },
    }
    await timers.shift().fn()
    expect(asked).toHaveLength(2)
    expect(rowsOf(msgs).map((r) => r.textContent.split(' · ')[0])).toEqual(['Two', 'Three'])
    expect(rowsOf(msgs)[0].parentElement).toBe(list)
    expect(timers.map((x) => x.ms)).toEqual([60000])
  })

  test('a failed read, an empty one, or a row the keyboard is on leaves the list as it was and tries again', async () => {
    answer = { ok: true, data: { streams: [stream({ username: 'one' })] } }
    const msgs = await mount()
    const before = rowsOf(msgs)[0]
    answer = { ok: false }
    await timers.shift().fn()
    expect(rowsOf(msgs)[0]).toBe(before)
    answer = { ok: true, data: { streams: [] } }
    await timers.shift().fn()
    expect(rowsOf(msgs)[0]).toBe(before)
    answer = { ok: true, data: { streams: [stream({ username: 'two', displayName: 'Two' })] } }
    before.focus()
    expect(doc.activeElement).toBe(before)
    await timers.shift().fn()
    expect(rowsOf(msgs)[0]).toBe(before)
    expect(timers).toHaveLength(1)
    before.blur()
    await timers.shift().fn()
    expect(rowsOf(msgs)[0].textContent).toContain('Two')
  })

  test('once the pane has moved on the list is not read again', async () => {
    answer = { ok: true, data: { streams: [stream()] } }
    const msgs = await mount()
    msgs.replaceChildren()
    await timers.shift().fn()
    expect(asked).toHaveLength(1)
    expect(timers).toHaveLength(0)
  })
})

describe('where it lives', () => {
  const FORM = read('src', 'multichat', 'channel-mgmt.js')
  const SRC = read('src', 'multichat', 'hot-streams.js')

  test("the + tab's add form links it, so the + cell lights it (every surface has a navbar address)", () => {
    expect(FORM).toMatch(/hotLink\.addEventListener\('click', \(\) => renderHotPicker\(msgsEl\)\)/)
    expect(FORM).toMatch(/bulkRow\.appendChild\(hotLink\)/)
  })

  test('it is in the multichat bundle, after the add form it hangs off', () => {
    const build = read('build.js')
    expect(build.indexOf("'hot-streams.js'")).toBeGreaterThan(build.indexOf("'channel-mgmt.js'"))
  })

  test('it draws with the brand variables only: no colour of its own, square, the dot the one round thing', () => {
    expect(SRC).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i)
    expect([...SRC.matchAll(/border-radius:\s*([^;'"]+)/g)].map((m) => m[1])).toEqual(['0', '50%'])
  })

  test('every string it shows is in the english catalog', () => {
    for (const k of SRC.matchAll(/\bt\('(mc_[a-z_]+)'/g)) expect(EN[k[1]], k[1]).toBeTruthy()
  })
})
