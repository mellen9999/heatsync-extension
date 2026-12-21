/**
 * A feed post made with no account belongs to the browser that made it: the ticket the answer carries is
 * kept in chrome.storage.local next to the post id, the row says it is the viewer's own, and its edit and
 * delete go to /api/anon-posts with the ticket (no login). Another person's post (no ticket here) stays theirs.
 * post-tickets.js and the real edit / delete / isOwnFeedPost functions run on a fake storage and a fake apiFetch.
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { t } from './en-t.js'

const SRC = join(import.meta.dir, '..', 'src', 'multichat')
const read = (f) => readFileSync(join(SRC, f), 'utf8')
const TICKETS = read('post-tickets.js')
const SOCIAL = read('social.js')
const slice = (from, to) => SOCIAL.slice(SOCIAL.indexOf(from), SOCIAL.indexOf(to))
const OWN = slice('function isOwnFeedPost(', 'const EDIT_WINDOW_MS')
const DELETE = slice('async function deleteFeedPost(', '// SOCIAL TABS')
const FETCH = slice('async function apiFetch(', '// Load heatsync auth state')

const SECRET = 'A'.repeat(43)
const OTHER = 'B'.repeat(43)

let store
let toasts
let sent
let reply
let ctl

function load() {
  store = {}
  toasts = []
  sent = []
  const api = {
    storage: {
      local: {
        get: async (keys) => Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]])),
        set: async (o) => Object.assign(store, o),
      },
      onChanged: {},
    },
  }
  const g = {
    api,
    t,
    cleanup: { addListener() {} },
    hsCurrentUsername: null,
    showToast: (m, k) => toasts.push([m, k]),
    confirm: () => true,
    document: { querySelector: () => null },
    CSS: { escape: (s) => s },
    feedMessages: [{ base36_id: 'mine01' }],
    safeSendMessage: async (m) => {
      sent.push(m)
      return reply(m)
    },
  }
  const names =
    '{ hsPostTicketsInit, hsPostTicket, hsPostTicketFromAnswer, hsPostTicketDrop, isOwnFeedPost, deleteFeedPost, apiFetch }'
  return new Function(...Object.keys(g), `${TICKETS}\n${OWN}\n${FETCH}\n${DELETE}\nreturn ${names}`)(
    ...Object.values(g),
  )
}

beforeEach(() => {
  reply = () => ({ ok: true, data: { success: true } })
  ctl = load()
})

describe('the browser keeps its tickets', () => {
  test('a post answer with a ticket is kept, and the plain words are said once', async () => {
    await ctl.hsPostTicketFromAnswer({ ok: true, data: { message: { base36_id: 'mine01' }, owner_ticket: SECRET } })
    expect(ctl.hsPostTicket('mine01')).toBe(SECRET)
    expect(store.hs_post_tickets).toEqual([['mine01', SECRET]])
    expect(toasts).toHaveLength(1)
    expect(toasts[0][0]).toContain('this device only')
    await ctl.hsPostTicketFromAnswer({ ok: true, data: { message: { base36_id: 'mine02' }, owner_ticket: OTHER } })
    expect(ctl.hsPostTicket('mine02')).toBe(OTHER)
    expect(toasts).toHaveLength(1)
  })

  test('an answer with no ticket, a refusal, or a ticket of the wrong shape keeps nothing', async () => {
    await ctl.hsPostTicketFromAnswer({ ok: true, data: { message: { base36_id: 'a1' } } })
    await ctl.hsPostTicketFromAnswer({ ok: false, status: 429 })
    await ctl.hsPostTicketFromAnswer({ ok: true, data: { message: { base36_id: 'a2' }, owner_ticket: 'short' } })
    expect(store.hs_post_tickets).toBeUndefined()
  })

  test('junk in storage is read as no tickets, and the list is capped at 300', async () => {
    store.hs_post_tickets = [['ok1', SECRET], ['bad', 'x'], 5, null]
    ctl.hsPostTicketsInit()
    await new Promise((r) => setTimeout(r, 5))
    expect(ctl.hsPostTicket('ok1')).toBe(SECRET)
    expect(ctl.hsPostTicket('bad')).toBeNull()
    for (let i = 0; i < 305; i++)
      await ctl.hsPostTicketFromAnswer({ ok: true, data: { message: { base36_id: `p${i}` }, owner_ticket: SECRET } })
    expect(store.hs_post_tickets).toHaveLength(300)
    expect(ctl.hsPostTicket('p0')).toBeNull()
  })
})

describe('own and not own', () => {
  test('a post this browser holds the ticket for is its own, another post is not', async () => {
    await ctl.hsPostTicketFromAnswer({ ok: true, data: { message: { base36_id: 'mine01' }, owner_ticket: SECRET } })
    expect(ctl.isOwnFeedPost({ base36_id: 'mine01', username: 'Anonymous' })).toBe(true)
    expect(ctl.isOwnFeedPost({ base36_id: 'theirs', username: 'Anonymous' })).toBe(false)
    expect(ctl.isOwnFeedPost({ base36_id: 'theirs' })).toBe(false)
  })
})

describe('the ticket routes', () => {
  test('the proxy hands the ticket to the background, and keeps the one a feed post answers with', async () => {
    reply = () => ({ ok: true, data: { success: true, message: { base36_id: 'new01' }, owner_ticket: SECRET } })
    await ctl.apiFetch('/api/messages', { method: 'POST', body: { content: 'hi' } })
    expect(ctl.hsPostTicket('new01')).toBe(SECRET)
    sent.length = 0
    await ctl.apiFetch('/api/anon-posts/new01', { method: 'DELETE', auth: false, ownerTicket: SECRET })
    expect(sent[0]).toMatchObject({ path: '/api/anon-posts/new01', method: 'DELETE', auth: false, ownerTicket: SECRET })
  })

  test('delete goes to /api/anon-posts with the ticket, then lets the ticket go; a 403 says why', async () => {
    await ctl.hsPostTicketFromAnswer({ ok: true, data: { message: { base36_id: 'mine01' }, owner_ticket: SECRET } })
    toasts.length = 0
    reply = () => ({ ok: false, status: 403, error: 'nope' })
    await ctl.deleteFeedPost({ base36_id: 'mine01' })
    expect(sent.at(-1)).toMatchObject({
      path: '/api/anon-posts/mine01',
      method: 'DELETE',
      auth: false,
      ownerTicket: SECRET,
    })
    expect(toasts[0][0]).toContain('this device only')
    expect(ctl.hsPostTicket('mine01')).toBe(SECRET)
    reply = () => ({ ok: true, data: { success: true } })
    await ctl.deleteFeedPost({ base36_id: 'mine01' })
    expect(ctl.hsPostTicket('mine01')).toBeNull()
  })

  test('a post with no ticket here is deleted through the account route', async () => {
    await ctl.deleteFeedPost({ base36_id: 'acct01' })
    expect(sent.at(-1)).toMatchObject({ path: '/api/messages/acct01', method: 'DELETE' })
    expect(sent.at(-1).ownerTicket).toBeUndefined()
  })
})
