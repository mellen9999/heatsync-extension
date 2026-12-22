// Group dm threads in the whispers tab: the thread list, a group's lines as conversation hsg:<id>, a send into the
// thread, the read mark and typing both ways. The real module runs with a stubbed bundle scope; a helper it starts
// using that the stub does not declare fails by name (ReferenceError).
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { t } from './en-t.js'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'dm-groups.js'), 'utf8')
const T0 = Date.parse('2026-12-18T04:00:00Z')
const th = (o = {}) => ({
  id: 7,
  name: 'raid crew',
  is_group: true,
  last_message_at: new Date(T0).toISOString(),
  unread_count: 2,
  members: [
    { user_id: 1, display_name: 'Me', username: 'me' },
    { user_id: 2, display_name: 'Bob', username: 'bob' },
    { user_id: 3, display_name: 'Cy', username: 'cy' },
  ],
  ...o,
})
const msg = (o = {}) => ({
  id: 100,
  sender_id: 2,
  sender_display_name: 'Bob',
  sender_username: 'bob',
  sender_color: '#ff0000',
  content: 'hi all',
  created_at: new Date(T0).toISOString(),
  ...o,
})
const frame = (o = {}) => ({
  id: '101',
  threadId: '7',
  from_user_id: '2',
  from_display_name: 'Bob',
  from_color: '#ff0000',
  content: 'hello',
  created_at: new Date(T0 + 1000).toISOString(),
  ...o,
})

function load({ token = 'tok', tab = 'whispers', answer } = {}) {
  const win = new Window()
  const document = win.document
  const asked = []
  const calls = []
  const timers = []
  const msgsEl = document.createElement('div')
  msgsEl.id = 'hs-mc-messages'
  document.body.appendChild(msgsEl)
  const seen = new Set()
  const st = { lastWhisperKey: null, armedReplyKey: null }
  const g = {
    document,
    t,
    log: () => {},
    hsAuthToken: token,
    hsCurrentUserId: '1',
    currentTab: tab,
    get lastWhisperKey() {
      return st.lastWhisperKey
    },
    set lastWhisperKey(v) {
      st.lastWhisperKey = v
    },
    armedReplyKey: null,
    whisperTimeline: [],
    whisperUsers: new Map(),
    whisperUsersSet: (k, v) => g.whisperUsers.set(k, v),
    whisperToastEnabled: true,
    HsNotifs: { emit: (...a) => calls.push(['toast', ...a]) },
    _whisperMarkSeen: (k) => seen.size === seen.add(k).size,
    _whisperDedupKey: (p, id, u, tm, tx) => (id ? `${p}:${id}` : `${p}|${u}|${tm}|${tx}`),
    trimWhisperTimeline: () => {},
    whisperSaveDebounced: () => calls.push(['save']),
    renderWhispersTab: () => calls.push(['render']),
    noteSeenEvent: (...a) => calls.push(['seen', ...a]),
    bumpSeen: (...a) => calls.push(['bump', ...a]),
    dmRowRefs: () => null,
    injectInlineNotif: (...a) => calls.push(['inline', ...a]),
    handleIncomingDm: (d) => calls.push(['incoming', d.id]),
    hsDmSendId: () => 'send-1',
    hsDmPending: new Map(),
    sanitizeColor: (c) => c,
    escapeHtml: (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`),
    mcSignal: undefined,
    WHISPER_DRAWN_ROWS: 150,
    cleared: [],
    cleanup: {
      // the read owed after a thread update is a page timer: a channel switch must not drop it
      setPageTimeout: (fn, ms) => {
        timers.push({ fn, ms, label: 'dm-groups-moved' })
        return timers.length
      },
      clearTimeout: (id) => g.cleared.push(id),
    },
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms })
      return timers.length
    },
    apiFetch: async (path, o) => {
      asked.push([path, o?.method || 'GET', o?.body])
      return answer
        ? answer(path, o)
        : path === '/api/dm/threads'
          ? { ok: true, data: { threads: [th()] } }
          : { ok: true, data: { messages: [msg()] } }
    },
  }
  // the module's own state lives in its closure; the stub's mutable bits are read back through getters
  const names = Object.keys(g).filter((k) => k !== 'lastWhisperKey')
  const api = new Function(
    ...names,
    'g',
    `${SRC.replace(/lastWhisperKey/g, 'g.lastWhisperKey').replace(/armedReplyKey/g, 'g.armedReplyKey')}\nreturn { dmThreadsClean, dmGroupsLoad, dmGroupRoute, dmGroupSend, dmGroupHeads, dmGroupsMarkRead, dmGroupsThreadMoved, dmGroupsReset, dmThreadOfKey, dmGroupTyping, dmTypingOut, dmThreads }`,
  )(...names.map((k) => g[k]), g)
  return { ...api, g, asked, calls, document, msgsEl, timers }
}

describe('the thread list', () => {
  test('rebuilt: digit ids only, bounded text, a group with no name is named by its people, a 1:1 has no name', () => {
    const a = load()
    const out = a.dmThreadsClean({
      threads: [
        th(),
        th({ id: 'x1' }),
        th({ id: 8, name: '', members: th().members }),
        th({ id: 9, is_group: false, name: 'ignored' }),
        th({ id: 10, name: 'n'.repeat(500) }),
        null,
      ],
    })
    expect(out.map((x) => x.id)).toEqual(['7', '8', '9', '10'])
    expect(out[1].name).toBe('Bob, Cy')
    expect(out[2]).toMatchObject({ group: false, name: '' })
    expect(out[3].name.length).toBe(100)
    expect(a.dmThreadsClean({ threads: Array.from({ length: 900 }, (_, i) => th({ id: i + 1 })) }).length).toBe(200)
    expect(a.dmThreadsClean('x')).toEqual([])
  })
})

describe('load: groups become conversations of the whispers tab', () => {
  test('one list read, one history per group, rows keyed hsg:<id>, the group is a known conversation', async () => {
    const a = load()
    expect(await a.dmGroupsLoad()).toBe(true)
    expect(a.asked.map((x) => x[0])).toEqual(['/api/dm/threads', '/api/dm/threads/7/messages?limit=30'])
    expect(a.g.whisperUsers.get('hsg:7')).toMatchObject({ displayName: 'raid crew', group: true })
    expect(a.g.whisperTimeline.length).toBe(1)
    expect(a.g.whisperTimeline[0]).toMatchObject({
      key: 'hsg:7',
      user: 'Bob',
      self: false,
      group: true,
      login: 'bob',
      id: '100',
    })
  })
  test('your own line is "you", no colour of its own; the same line twice is one row', async () => {
    const a = load({
      answer: (p) =>
        p === '/api/dm/threads'
          ? { ok: true, data: { threads: [th()] } }
          : { ok: true, data: { messages: [msg({ id: 5, sender_id: 1 }), msg({ id: 5, sender_id: 1 })] } },
    })
    await a.dmGroupsLoad()
    expect(a.g.whisperTimeline.length).toBe(1)
    expect(a.g.whisperTimeline[0]).toMatchObject({ user: 'you', self: true, color: '' })
  })
  test('signed out: nothing is asked', async () => {
    const a = load({ token: false })
    expect(await a.dmGroupsLoad()).toBe(false)
    expect(a.asked).toEqual([])
  })
  test('a refused list leaves everything as it was', async () => {
    const a = load({ answer: () => ({ ok: false, status: 500 }) })
    expect(await a.dmGroupsLoad()).toBe(false)
    expect(a.g.whisperTimeline).toEqual([])
  })
})

describe('a live line', () => {
  test('a line in a known group is drawn as the group, never as a 1:1 whisper', async () => {
    const a = load()
    await a.dmGroupsLoad()
    a.calls.length = 0
    expect(a.dmGroupRoute(frame())).toBe(true)
    const row = a.g.whisperTimeline.at(-1)
    expect(row).toMatchObject({ key: 'hsg:7', text: 'hello', user: 'Bob', group: true })
    expect(a.g.lastWhisperKey).toBe('hsg:7')
    expect(a.calls.map((c) => c[0])).toContain('render')
    expect(a.calls.map((c) => c[0])).not.toContain('incoming')
  })
  test('off the tab: an inline row names the sender and the group, no popup, the dot is lit', async () => {
    const a = load({ tab: 'feed' })
    await a.dmGroupsLoad()
    a.calls.length = 0
    a.dmGroupRoute(frame())
    expect(a.calls.map((c) => c[0])).not.toContain('toast')
    const row = a.calls.find((c) => c[0] === 'inline')
    expect(row[1]).toBe('dm')
    expect(row[2]).toMatchObject({
      type: 'inline-dm',
      user: 'Bob',
      groupName: 'raid crew',
      text: 'hello',
      platform: 'heatsync',
    })
    expect(row[3]).toEqual({ force: true }) // past the old inline switch: a line addressed to you is always shown
    expect(a.calls.map((c) => c[0])).toContain('seen')
  })
  test('a known 1:1 thread is left to the 1:1 path', async () => {
    const a = load({
      answer: (p) =>
        p === '/api/dm/threads'
          ? { ok: true, data: { threads: [th({ id: 9, is_group: false, name: '' })] } }
          : { ok: true, data: { messages: [] } },
    })
    await a.dmGroupsLoad()
    expect(a.dmGroupRoute(frame({ threadId: '9' }))).toBe(false)
  })
  test('an unknown thread reads the list, then decides: a new group is drawn, a stranger is a 1:1', async () => {
    const a = load({
      answer: (p) =>
        p === '/api/dm/threads'
          ? { ok: true, data: { threads: [th(), th({ id: 12, is_group: false, name: '' })] } }
          : { ok: true, data: { messages: [] } },
    })
    expect(a.dmGroupRoute(frame())).toBe(true)
    expect(a.dmGroupRoute(frame({ threadId: '12', id: '555' }))).toBe(true)
    await new Promise((r) => setTimeout(r, 20))
    expect(a.g.whisperTimeline.some((m) => m.key === 'hsg:7' && m.text === 'hello')).toBe(true)
    expect(a.calls.filter((c) => c[0] === 'incoming')).toEqual([['incoming', '555']])
  })
  test('bad thread ids are not a group line', () => {
    const a = load()
    for (const threadId of ['', 'abc', '../x', undefined]) expect(a.dmGroupRoute(frame({ threadId }))).toBe(false)
  })
  test('the echo of your own send takes the id of the row you drew; a send from another client is drawn', async () => {
    const a = load()
    await a.dmGroupsLoad()
    a.g.whisperTimeline.push({ key: 'hsg:7', self: true, text: 'mine', time: T0, sendId: 's1', status: 'sent' })
    const n = a.g.whisperTimeline.length
    a.dmGroupRoute(frame({ from_user_id: '1', id: '900', content: 'mine' }))
    expect(a.g.whisperTimeline.length).toBe(n)
    expect(a.g.whisperTimeline.find((m) => m.sendId === 's1').id).toBe('900')
    a.dmGroupRoute(frame({ from_user_id: '1', id: '901', content: 'from my phone' }))
    expect(a.g.whisperTimeline.at(-1)).toMatchObject({ text: 'from my phone', self: true, user: 'you' })
  })
})

describe('a thread update', () => {
  const realNow = Date.now
  const at = (ms) => {
    Date.now = () => ms
  }
  const reads = (a) => a.asked.filter((x) => x[0] === '/api/dm/threads').length
  test('re-reads the list at most every 30s and never the histories of the groups it already has', async () => {
    const a = load()
    try {
      at(1_000_000)
      await a.dmGroupsLoad()
      a.asked.length = 0
      at(1_010_000)
      expect(await a.dmGroupsThreadMoved('7')).toBe(false) // the load just read it
      at(1_031_000)
      expect(await a.dmGroupsThreadMoved('7')).toBe(true)
      expect(await a.dmGroupsThreadMoved('7')).toBe(false) // twice in a second: once
      expect(a.asked.map((x) => x[0])).toEqual(['/api/dm/threads'])
    } finally {
      Date.now = realNow
    }
  })
  test("a frame inside the 30s wait is not lost: the load and two updates 5s apart are two reads, the second at the wait's end with the new name drawn", async () => {
    let list = [th()]
    const a = load({
      answer: (p) =>
        p === '/api/dm/threads' ? { ok: true, data: { threads: list } } : { ok: true, data: { messages: [] } },
    })
    try {
      at(5_000_000)
      await a.dmGroupsLoad() // read 1
      a.asked.length = 0
      a.timers.length = 0
      list = [th({ name: 'renamed crew' })] // a rename, 5s after the last read
      at(5_005_000)
      expect(await a.dmGroupsThreadMoved('7')).toBe(false)
      at(5_010_000)
      expect(await a.dmGroupsThreadMoved('7')).toBe(false)
      expect(a.asked).toEqual([])
      expect(a.timers.length).toBe(1)
      expect(a.timers[0].label).toBe('dm-groups-moved')
      expect(a.timers[0].ms).toBeGreaterThanOrEqual(25_000) // from the first frame, to the window's end
      expect(a.timers[0].ms).toBeLessThan(26_000)
      at(5_031_000) // the wait is over
      a.calls.length = 0
      a.timers[0].fn()
      await new Promise((r) => setTimeout(r, 5))
      expect(a.asked.map((x) => x[0])).toEqual(['/api/dm/threads']) // read 2
      expect(a.g.whisperUsers.get('hsg:7').displayName).toBe('renamed crew')
      expect(a.calls).toContainEqual(['render'])
    } finally {
      Date.now = realNow
    }
  })
  test('ten updates inside the window are still one read at its end', async () => {
    const a = load()
    try {
      at(6_000_000)
      await a.dmGroupsLoad()
      a.asked.length = 0
      a.timers.length = 0
      for (let i = 1; i <= 10; i++) {
        at(6_000_000 + i * 1000)
        await a.dmGroupsThreadMoved('7')
      }
      expect(a.timers.length).toBe(1)
      expect(a.asked).toEqual([])
      at(6_031_000)
      a.timers[0].fn()
      await new Promise((r) => setTimeout(r, 5))
      expect(a.asked.filter((x) => x[0] === '/api/dm/threads').length).toBe(1)
    } finally {
      Date.now = realNow
    }
  })
  test('an update while a load is in flight is read once after it, not dropped', async () => {
    let open
    const gate = new Promise((r) => {
      open = r
    })
    const a = load({
      answer: async (p) => {
        if (p === '/api/dm/threads') await gate
        return p === '/api/dm/threads' ? { ok: true, data: { threads: [th()] } } : { ok: true, data: { messages: [] } }
      },
    })
    try {
      at(8_000_000)
      const loading = a.dmGroupsLoad()
      expect(await a.dmGroupsThreadMoved('7')).toBe(false)
      expect(await a.dmGroupsThreadMoved('7')).toBe(false)
      expect(a.timers.length).toBe(0) // nothing yet: the load is not done
      open()
      await loading
      await new Promise((r) => setTimeout(r, 5))
      expect(a.timers.length).toBe(1) // one read owed, at the end of the load's own window
      expect(a.timers[0].ms).toBeGreaterThanOrEqual(30_000)
    } finally {
      Date.now = realNow
    }
  })
  test('a sign-out or sign-in drops a read that was owed', async () => {
    const a = load()
    try {
      at(9_000_000)
      await a.dmGroupsLoad()
      a.timers.length = 0
      at(9_001_000)
      await a.dmGroupsThreadMoved('7')
      expect(a.timers.length).toBe(1)
      a.dmGroupsReset()
      expect(a.g.cleared).toEqual([1])
      // a new frame after the reset owes a new read (the stamps are the new account's)
      await a.dmGroupsThreadMoved('7')
      expect(a.asked.filter((x) => x[0] === '/api/dm/threads').length).toBe(2) // the load, then this read at once
      expect(readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'social.js'), 'utf8')).toMatch(
        /hsAuthSideChanged\(\)/,
      ) // the auth change calls it
      expect(readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'auth-state.js'), 'utf8')).toMatch(
        /function hsAuthSideChanged\(\) \{\s*hsTagFollowsReset\(\)\s*dmGroupsReset\(\)/,
      )
    } finally {
      Date.now = realNow
    }
  })
  test('a frame inside the failure wait trails to the end of it', async () => {
    const a = load({ answer: () => ({ ok: false, status: 429 }) })
    try {
      at(7_000_000)
      await a.dmGroupsThreadMoved('7') // fails: a minute's wait
      at(7_040_000)
      a.timers.length = 0
      expect(await a.dmGroupsThreadMoved('7')).toBe(false)
      expect(a.timers.length).toBe(1)
      expect(a.timers[0].ms).toBeGreaterThanOrEqual(20_000)
      expect(a.timers[0].ms).toBeLessThan(21_000)
    } finally {
      Date.now = realNow
    }
  })
  test('reads the lines of the thread it names only when that group is new to the panel', async () => {
    const two = [th(), th({ id: 9, name: 'night shift' })]
    let list = [th()]
    const a = load({
      answer: (p) =>
        p === '/api/dm/threads' ? { ok: true, data: { threads: list } } : { ok: true, data: { messages: [msg()] } },
    })
    try {
      at(2_000_000)
      await a.dmGroupsLoad()
      a.asked.length = 0
      list = two
      at(2_031_000)
      await a.dmGroupsThreadMoved('9')
      expect(a.asked.map((x) => x[0])).toEqual(['/api/dm/threads', '/api/dm/threads/9/messages?limit=30'])
    } finally {
      Date.now = realNow
    }
  })
  test('a failed read waits a minute before the next, and a bad id asks nothing', async () => {
    let fail = true
    const a = load({
      answer: (p) =>
        p === '/api/dm/threads'
          ? fail
            ? { ok: false, status: 429 }
            : { ok: true, data: { threads: [th()] } }
          : { ok: true, data: { messages: [] } },
    })
    try {
      at(3_000_000)
      expect(await a.dmGroupsThreadMoved('7')).toBe(false)
      expect(reads(a)).toBe(1)
      fail = false
      at(3_040_000) // past 30s, inside the failure's minute
      expect(await a.dmGroupsThreadMoved('7')).toBe(false)
      expect(reads(a)).toBe(1)
      at(3_061_000)
      expect(await a.dmGroupsThreadMoved('x/../1')).toBe(false)
      expect(reads(a)).toBe(1)
      expect(await a.dmGroupsThreadMoved('7')).toBe(true)
      expect(reads(a)).toBe(2)
    } finally {
      Date.now = realNow
    }
  })
})

describe('send, read, typing', () => {
  test('a send goes to the thread with one send id, and a retry of the same words keeps it', async () => {
    const a = load()
    const r = await a.dmGroupSend('hsg:7', 'hi')
    expect(r.ok).toBe(true)
    expect(a.asked).toEqual([['/api/dm/threads/7/messages', 'POST', { content: 'hi', sendId: 'send-1' }]])
    expect(await a.dmGroupSend('hsg:../x', 'hi')).toMatchObject({ ok: false })
    expect(a.asked.length).toBe(1)
  })
  test('rows on screen are read: one PUT per thread with something unread, once, up to the newest row drawn', async () => {
    const a = load()
    await a.dmGroupsLoad()
    a.asked.length = 0
    a.dmGroupsMarkRead()
    a.dmGroupsMarkRead()
    expect(a.asked.length).toBe(1)
    expect(a.asked[0][0]).toBe('/api/dm/threads/7/read')
    expect(a.asked[0][1]).toBe('PUT')
    expect(a.asked[0][2].last_read_at).toBe(new Date(T0 + 1).toISOString())
  })
  test('nothing is marked read for a group with no row on screen, or the 150-row window cut its lines off', async () => {
    const a = load()
    await a.dmGroupsLoad()
    a.asked.length = 0
    const mine = a.g.whisperTimeline.splice(0)
    a.dmGroupsMarkRead()
    expect(a.asked).toEqual([]) // no row at all
    a.g.whisperTimeline.push(
      ...mine,
      ...Array.from({ length: 150 }, (_, i) => ({ key: 'hs:2', time: T0 + i, text: 'x' })),
    )
    a.dmGroupsMarkRead()
    expect(a.asked).toEqual([]) // its row is older than the 150 drawn
    expect(a.dmThreads.get('7').unread).toBe(2)
  })
  test('nothing is marked read while the browser tab is in the background, and the mark goes out when it comes back', async () => {
    const a = load()
    await a.dmGroupsLoad()
    a.asked.length = 0
    Object.defineProperty(a.document, 'hidden', { value: true, configurable: true })
    a.dmGroupsMarkRead()
    expect(a.asked).toEqual([])
    Object.defineProperty(a.document, 'hidden', { value: false, configurable: true })
    a.document.dispatchEvent(new a.document.defaultView.Event('visibilitychange'))
    expect(a.asked.map((x) => [x[1], x[0]])).toEqual([['PUT', '/api/dm/threads/7/read']])
  })
  test('a live group line counts as unread until the tab is looked at', async () => {
    const a = load({ tab: 'feed' })
    await a.dmGroupsLoad()
    a.dmThreads.get('7').unread = 0
    a.dmGroupRoute(frame({ id: '201' }))
    expect(a.dmThreads.get('7').unread).toBe(1)
  })
  test('typing out: the armed group or the 1:1 thread with the armed person, once per 3s', async () => {
    const a = load({
      answer: (p) =>
        p === '/api/dm/threads'
          ? {
              ok: true,
              data: { threads: [th(), th({ id: 9, is_group: false, name: '', members: th().members.slice(0, 2) })] },
            }
          : { ok: true, data: { messages: [] } },
    })
    await a.dmGroupsLoad()
    a.asked.length = 0
    a.g.armedReplyKey = 'hs:2'
    a.dmTypingOut('/r on my way')
    a.dmTypingOut('/r on my way')
    expect(a.asked).toEqual([['/api/dm/threads/9/typing', 'POST', undefined]])
    expect(a.dmThreadOfKey('hsg:7')).toBe('7')
    expect(a.dmThreadOfKey('hsg:99')).toBe('')
    expect(a.dmThreadOfKey('twitch:5')).toBe('')
  })
  test('typing out: not off the whispers tab, not signed out, not with nothing armed', async () => {
    for (const o of [{ tab: 'feed' }, { token: false }]) {
      const a = load(o)
      a.g.armedReplyKey = 'hsg:7'
      a.dmTypingOut('/r hi')
      expect(a.asked).toEqual([])
    }
    const a = load()
    await a.dmGroupsLoad()
    a.asked.length = 0
    a.dmTypingOut('/r hi')
    expect(a.asked).toEqual([])
  })
  test('typing out: only a "/r " reply says "typing"; a /w, a /dm, a plain line or an empty reply tells nobody', async () => {
    const a = load()
    await a.dmGroupsLoad()
    a.asked.length = 0
    a.g.armedReplyKey = 'hsg:7'
    for (const text of ['/w carol hello', '/dm carol hello', 'hello', '/r', '/r ', '/rant here', ''])
      a.dmTypingOut(text)
    expect(a.asked).toEqual([])
    a.dmTypingOut('/R yes')
    expect(a.asked.map((x) => x[0])).toEqual(['/api/dm/threads/7/typing'])
  })
  test('typing in: a member of a group draws "name (group) …"; a stranger or yourself draws nothing', async () => {
    const a = load()
    await a.dmGroupsLoad()
    expect(a.dmGroupTyping('2', '7')).toBe(true)
    expect(a.msgsEl.querySelector('.hs-dm-typing').textContent).toBe('Bob (raid crew) …')
    expect(a.dmGroupTyping('1', '7')).toBe(true)
    expect(a.dmGroupTyping('77', '7')).toBe(true)
    expect(a.msgsEl.querySelectorAll('.hs-dm-typing').length).toBe(1)
    expect(a.dmGroupTyping('2', '9')).toBe(false) // not a group: the 1:1 row stays whisperUsers'
  })
})

describe('the row heads', () => {
  test('who spoke and the group; the name is escaped', async () => {
    const a = load({
      answer: (p) =>
        p === '/api/dm/threads'
          ? { ok: true, data: { threads: [th({ name: '<b>x</b>' })] } }
          : { ok: true, data: { messages: [] } },
    })
    await a.dmGroupsLoad()
    const heads = a.dmGroupHeads(
      { key: 'hsg:7', self: false, user: 'Bob', color: '#f00', login: 'bob' },
      (n) => `<a>${n}</a>`,
      '<y/>',
    )
    expect(heads.sender).toBe('<a>Bob</a>')
    expect(heads.recipient).not.toContain('<b>')
    expect(a.dmGroupHeads({ key: 'hsg:7', self: true, user: 'you' }, () => 'no', '<y/>').sender).toBe('<y/>')
  })
})
