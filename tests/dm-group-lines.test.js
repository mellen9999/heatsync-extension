// A line in a group dm thread was drawn as a 1:1 "bob → you" and /r answered bob outside the group. The shipped
// handleDmThreadMessage, sendWhisperMessage and handleDmTyping run beside the real dm-groups.js with a stubbed bundle
// scope (a name the code starts using that the stub lacks fails by name). The three hooks in the row draw and the
// panel's frame router are held by their source.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { t } from './en-t.js'

const MC = join(import.meta.dir, '..', 'src', 'multichat')
const WHISPERS = readFileSync(join(MC, 'whispers.js'), 'utf8')
const GROUPS = readFileSync(join(MC, 'dm-groups.js'), 'utf8')
const SOCIAL = readFileSync(join(MC, 'social.js'), 'utf8')
const carve = (name) => {
  const a = WHISPERS.search(new RegExp(`^(async )?function ${name}\\(`, 'm'))
  if (a < 0) throw new Error(`${name} not found`)
  return WHISPERS.slice(a, WHISPERS.indexOf('\n}\n', a) + 3)
}

const T0 = Date.parse('2026-12-18T04:00:00Z')
const members = [
  { user_id: 1, display_name: 'Me', username: 'me' },
  { user_id: 2, display_name: 'Bob', username: 'bob' },
  { user_id: 3, display_name: 'Cy', username: 'cy' },
]
const threads = [
  { id: 7, name: 'raid crew', is_group: true, last_message_at: new Date(T0).toISOString(), unread_count: 0, members },
  {
    id: 8,
    name: '',
    is_group: false,
    last_message_at: new Date(T0).toISOString(),
    unread_count: 0,
    members: members.slice(0, 2),
  },
]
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

function rig({ down = false, lists = null, gate = null } = {}) {
  const document = new Window().document
  const msgsEl = document.createElement('div')
  msgsEl.id = 'hs-mc-messages'
  document.body.appendChild(msgsEl)
  const seen = new Set()
  const posted = []
  let listReads = 0
  const g = {
    document,
    t,
    log: () => {},
    hsAuthToken: 'tok',
    hsCurrentUserId: '1',
    currentTab: 'whispers',
    lastWhisperKey: null,
    armedReplyKey: null,
    whisperTimeline: [],
    whisperUsers: new Map(),
    whisperUsersSet: (k, v) => g.whisperUsers.set(k, v),
    whisperToastEnabled: false,
    HsNotifs: { emit: () => {} },
    _whisperMarkSeen: (k) => seen.size === seen.add(k).size,
    showToast: () => {},
    _whisperDedupKey: (p, id, u, tm, tx) => (id ? `${p}:${id}` : `${p}|${u}|${tm}|${tx}`),
    trimWhisperTimeline: () => {},
    whisperSaveDebounced: () => {},
    renderWhispersTab: () => {},
    noteSeenEvent: () => {},
    bumpSeen: () => {},
    dmRowRefs: () => null,
    dmRefsShip: () => null,
    dmRefsClean: () => null,
    lawNoteSent: () => {},
    injectInlineNotif: () => {},
    sendTwitchWhisper: async () => ({ ok: true }),
    hsDmSendId: () => 'send-1',
    hsDmPending: new Map(),
    sanitizeColor: (c) => c,
    escapeHtml: (s) => String(s),
    mcSignal: undefined,
    draft: '',
    getInputText: () => g.draft,
    placeholderDraws: 0,
    updateInputPlaceholder: () => {
      g.placeholderDraws++
    },
    incoming: [],
    // the 1:1 path the old code took for every thread line: a row keyed by the sender, /r aimed at the sender
    handleIncomingDm: (d) => {
      g.incoming.push(d.id)
      g.lastWhisperKey = `hs:${d.from_user_id}`
    },
    apiFetch: async (path, o) => {
      posted.push([o?.method || 'GET', path, o?.body])
      if (down && o?.method === 'POST') return { ok: false, status: 500, error: 'down' }
      if (path === '/api/dm/threads') {
        // lists: what each read of the list answers, in order (null = the plain list); gate holds the first read open
        const n = listReads++
        if (n === 0 && gate) await gate
        const one = lists ? lists[Math.min(n, lists.length - 1)] : threads
        return one ? { ok: true, data: { threads: one } } : { ok: false, status: 429, error: 'slow down' }
      }
      if (path.includes('/messages?')) return { ok: true, data: { messages: [] } }
      return { ok: true, data: {} }
    },
  }
  // lastWhisperKey / armedReplyKey are bundle globals: the stub scope reads them off g, like dm-groups.test.js
  const rewrite = (s) =>
    s.replace(/\blastWhisperKey\b/g, 'g.lastWhisperKey').replace(/\barmedReplyKey\b/g, 'g.armedReplyKey')
  const names = Object.keys(g).filter((k) => !['lastWhisperKey', 'armedReplyKey'].includes(k))
  const api = new Function(
    ...names,
    'g',
    `${rewrite(GROUPS)}
const WHISPER_TYPING_MS = 6000
${rewrite(carve('handleDmThreadMessage'))}
${rewrite(carve('sendWhisperMessage'))}
${rewrite(carve('handleDmTyping'))}
return { handleDmThreadMessage, sendWhisperMessage, handleDmTyping, dmGroupsLoad }`,
  )(...names.map((k) => g[k]), g)
  return { ...api, g, posted, msgsEl }
}

describe('a line in a group thread', () => {
  test("is the group's: a row of the group, no 1:1 line from its sender, /r aims at the group", async () => {
    const a = rig()
    await a.dmGroupsLoad()
    a.handleDmThreadMessage(frame())
    expect(a.g.incoming).toEqual([])
    expect(a.g.whisperTimeline.map((m) => [m.key, m.user, m.group])).toEqual([['hsg:7', 'Bob', true]])
    expect(a.g.lastWhisperKey).toBe('hsg:7')
  })

  test("a live group line's name links the login, not the display name lowercased", async () => {
    const a = rig()
    await a.dmGroupsLoad()
    a.handleDmThreadMessage(frame({ from_display_name: 'Bob The Great', from_username: 'bobby' }))
    expect(a.g.whisperTimeline.at(-1)).toMatchObject({ user: 'Bob The Great', login: 'bobby' })
    a.handleDmThreadMessage(frame({ id: '102', from_username: undefined }))
    expect(a.g.whisperTimeline.at(-1).login).toBe('')
  })

  test('a group line does not take a plain /r away from the one a "/r " draft is for', async () => {
    const a = rig()
    await a.dmGroupsLoad()
    a.g.lastWhisperKey = 'hs:5'
    a.g.draft = '/r on my way'
    a.handleDmThreadMessage(frame())
    expect(a.g.lastWhisperKey).toBe('hs:5')
    expect(a.g.whisperTimeline.map((m) => m.key)).toEqual(['hsg:7'])
  })

  test('with no draft the group line takes /r and the placeholder is drawn again for it', async () => {
    const a = rig()
    await a.dmGroupsLoad()
    a.g.lastWhisperKey = 'hs:5'
    a.handleDmThreadMessage(frame())
    expect(a.g.lastWhisperKey).toBe('hsg:7')
    expect(a.g.placeholderDraws).toBe(1)
  })

  test("/r on it answers the group's thread, not bob", async () => {
    const a = rig()
    await a.dmGroupsLoad()
    a.handleDmThreadMessage(frame())
    a.posted.length = 0
    expect(await a.sendWhisperMessage(a.g.armedReplyKey || a.g.lastWhisperKey, 'on my way')).toBe(true)
    expect(a.posted).toEqual([['POST', '/api/dm/threads/7/messages', { content: 'on my way', sendId: 'send-1' }]])
    expect(a.g.whisperTimeline.at(-1)).toMatchObject({ key: 'hsg:7', self: true, status: 'sent' })
  })

  test("a new group whose first line lands while the list is being read is still the group's", async () => {
    let open
    const gate = new Promise((r) => {
      open = r
    })
    const fresh = [...threads, { ...threads[0], id: 9, name: 'night shift' }]
    // the first read began before the line and answers the old list; the second answers with the new group
    const a = rig({ lists: [threads, fresh], gate })
    const first = a.dmGroupsLoad()
    a.handleDmThreadMessage(frame({ threadId: '9', id: '104' }))
    open()
    await first
    await new Promise((r) => setTimeout(r, 20))
    expect(a.g.incoming).toEqual([])
    expect(a.g.whisperTimeline.map((m) => [m.key, m.user, m.group])).toEqual([['hsg:9', 'Bob', true]])
    expect(a.g.lastWhisperKey).toBe('hsg:9')
  })

  test('a line whose thread the list cannot answer for is no 1:1 line and leaves /r where it was', async () => {
    const a = rig({ lists: [null] })
    a.g.lastWhisperKey = 'hs:5'
    a.handleDmThreadMessage(frame({ threadId: '9', id: '105' }))
    await new Promise((r) => setTimeout(r, 20))
    expect(a.g.incoming).toEqual([])
    expect(a.g.whisperTimeline.map((m) => [m.key, m.user, m.group])).toEqual([['hsg:9', 'Bob', true]])
    expect(a.g.lastWhisperKey).toBe('hs:5')
  })

  test('a 1:1 thread line still goes the 1:1 way', async () => {
    const a = rig()
    await a.dmGroupsLoad()
    a.handleDmThreadMessage(frame({ threadId: '8', id: '102' }))
    expect(a.g.incoming).toEqual(['102'])
    expect(a.g.whisperTimeline).toEqual([])
  })

  test('your own line from another client is drawn once, as yours, in the group', async () => {
    const a = rig()
    await a.dmGroupsLoad()
    a.handleDmThreadMessage(frame({ from_user_id: '1', from_display_name: 'Me', id: '103' }))
    expect(a.g.incoming).toEqual([])
    expect(a.g.whisperTimeline.map((m) => [m.key, m.user, m.self])).toEqual([['hsg:7', 'you', true]])
  })

  test('a failed send into the group says so on the row and can be sent again', async () => {
    const a = rig({ down: true })
    await a.dmGroupsLoad()
    expect(await a.sendWhisperMessage('hsg:7', 'x')).toBe(false)
    expect(a.g.whisperTimeline.at(-1)).toMatchObject({ status: 'failed', error: 'down' })
  })

  test('a send into an unknown group key never reaches the network', async () => {
    const a = rig()
    expect(await a.sendWhisperMessage('hsg:99', 'x')).toBeUndefined()
    expect(a.posted).toEqual([])
  })
})

describe('typing in a group', () => {
  test('a member typing draws "name (group) …" and the 1:1 row for that id is not drawn', async () => {
    const a = rig()
    await a.dmGroupsLoad()
    a.handleDmTyping('2', '7')
    expect([...a.g.document.querySelectorAll('.hs-dm-typing')].map((e) => e.textContent)).toEqual(['Bob (raid crew) …'])
  })
})

describe('the hooks the row draw and the frame router carry', () => {
  test('the whispers tab reads the groups, marks them read, and builds a group row from dmGroupHeads', () => {
    expect(WHISPERS).toMatch(/whisperDmsLoaded = true\n {4}dmGroupsLoad\(\)/)
    expect(WHISPERS).toMatch(/bumpSeen\('whispers'\)\n {2}dmGroupsMarkRead\(\)/)
    expect(WHISPERS).toMatch(/const heads = m\.group \? dmGroupHeads\(m, userLink, youTok\) : null/)
    expect(WHISPERS).toMatch(/const themLink = heads \? '' : userLink\(/)
  })
  test('a group send has no off-tab 1:1 receipt, and the panel passes the thread of a typing frame', () => {
    expect(WHISPERS).toMatch(/else if \(!key\.startsWith\('hsg:'\)\) \{\n {4}inlineEcho = \{/)
    expect(SOCIAL).toMatch(/handleDmTyping\(msg\.data\.userId, msg\.data\.threadId\)/)
  })
})
