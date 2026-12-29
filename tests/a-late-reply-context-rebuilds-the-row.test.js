/**
 * nl_kripp 12-29, 11:31-11:34 PT: three replies drew as plain lines in the ext (no reply bar, no red, the @name left in)
 * while the terminal and the desktop app drew them right. 1: ennortix answered mellen with only an emote. 2: BazaarInfo
 * answered ennortix. 3: BazaarInfo answered mellen ("@mellen ..." in its words).
 *
 * One line reaches the ext twice (the direct reader and the server's fanout, or the page's own tap): whichever lands
 * first claims the id and the other copy is dropped. When the first has no reply tags, the second copy's context was
 * lost by three layers in a row: the worker dropped the copy whole (bgIrcSeenLiveId), the panel's repair set the line's
 * replyTo but nothing made the drawn row rebuild (main-live.js reuses a row unless its epoch or `_rev` moved), and a
 * reply that became a mention that way never reached the mentions tab. Each is held here: the worker grafts, the line
 * takes it with a moved revision, the diff compares that revision, a mention is told once.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bgSource } from './bg-src.js'
import { hsAdoptReplyTo } from './helpers/reply-mention.js'

const BG = bgSource()
const fn = (name) => {
  const start = BG.indexOf(`function ${name}(`)
  if (start === -1) throw new Error(`${name} not found in chrome/background.js`)
  return BG.slice(start, BG.indexOf('\n}', start) + 2)
}

// the worker's ring and tab broadcast, as bgIrcGraftReply sees them
function worker(rows) {
  const sent = []
  const persisted = []
  const BG_IRC = { channels: new Map([['nl_kripp', { getAll: () => rows }]]) }
  const graft = new Function(
    'BG_IRC',
    'bgIrcPersistChannel',
    'bgIrcBroadcast',
    `${fn('bgIrcGraftReply')}\nreturn bgIrcGraftReply`,
  )(
    BG_IRC,
    (ch) => persisted.push(ch),
    (p) => sent.push(p),
  )
  return { graft, sent, persisted }
}

const parent = (user, id) => ({
  user,
  login: user.toLowerCase(),
  text: 'making a mac and cheese',
  id,
  userId: '9',
  threadId: id,
})

describe('the worker takes the reply context of a second copy', () => {
  test('1: an emote-only reply to the viewer, first copy without tags', () => {
    const first = { id: 'e1', channel: 'nl_kripp', user: 'ennortix', text: '@mellen ennortixLUL' }
    const w = worker([first])
    w.graft('nl_kripp', {
      id: 'e1',
      channel: 'nl_kripp',
      user: 'ennortix',
      text: '@mellen ennortixLUL',
      replyTo: parent('mellen', 'p1'),
    })
    expect(first.replyTo.user).toBe('mellen')
    expect(w.sent).toEqual([{ type: 'bg_irc_reply', channel: 'nl_kripp', id: 'e1', replyTo: first.replyTo }])
    expect(w.persisted).toEqual(['nl_kripp'])
  })
  test('2: BazaarInfo answering another chatter', () => {
    const first = { id: 'b2', channel: 'nl_kripp', user: 'BazaarInfo', text: '@ennortix he meant minecraft shaders' }
    const w = worker([{ id: 'x', channel: 'nl_kripp' }, first])
    w.graft('nl_kripp', { ...first, replyTo: parent('ennortix', 'p2') })
    expect(first.replyTo.user).toBe('ennortix')
    expect(w.sent.length).toBe(1)
  })
  test('3: BazaarInfo answering the viewer, the @name in its words', () => {
    const first = { id: 'b3', channel: 'nl_kripp', user: 'BazaarInfo', text: '@mellen breathe.' }
    const w = worker([first])
    w.graft('nl_kripp', { ...first, replyTo: parent('mellen', 'p3') })
    expect(first.replyTo.user).toBe('mellen')
  })
  test('a line that has its parent keeps it, a plain copy and an unknown id change nothing', () => {
    const had = { id: 'h1', replyTo: { user: 'carol' } }
    const w = worker([had])
    w.graft('nl_kripp', { id: 'h1', replyTo: parent('mellen', 'p') })
    w.graft('nl_kripp', { id: 'h1' })
    w.graft('nl_kripp', { id: 'nope', replyTo: parent('mellen', 'p') })
    w.graft('nl_kripp', { replyTo: parent('mellen', 'p') })
    expect(had.replyTo.user).toBe('carol')
    expect(w.sent).toEqual([])
    expect(worker([]).graft('gone', { id: 'h1', replyTo: parent('a', 'p') })).toBeUndefined()
  })
})

describe('the panel line takes it and its row is rebuilt', () => {
  test('replyTo set, memo dropped, revision moved (the diff rebuilds a row whose revision differs)', () => {
    const m = { id: 'e1', text: '@mellen ennortixLUL', _renderedHtml: '<b>old</b>' }
    expect(hsAdoptReplyTo(m, parent('mellen', 'p1'))).toBe(true)
    expect(m.replyTo.user).toBe('mellen')
    expect(m._renderedHtml).toBeNull()
    expect(m._rev).toBe(1)
    // a second copy of it again changes nothing
    expect(hsAdoptReplyTo(m, parent('mellen', 'p1'))).toBe(false)
    expect(m._rev).toBe(1)
  })
  test('nothing to take: no parent, an empty name, no line', () => {
    const m = { id: 'x' }
    expect(hsAdoptReplyTo(m, null)).toBe(false)
    expect(hsAdoptReplyTo(m, { user: '' })).toBe(false)
    expect(hsAdoptReplyTo(null, parent('a', 'p'))).toBe(false)
    expect(m._rev).toBeUndefined()
  })
  test('the render diff reads that revision, the build stamps it', () => {
    const live = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-live.js'), 'utf8')
    const msgs = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-messages.js'), 'utf8')
    expect(live).toContain("(existing.dataset.hsRev || '') !== String(_rm?._rev || '')")
    expect(msgs).toContain('if (m._rev) div.dataset.hsRev = String(m._rev)')
  })
  test('both repairs of a reply that came late go through it', () => {
    const irc = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'irc.js'), 'utf8')
    const main = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main.js'), 'utf8')
    const storage = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-storage.js'), 'utf8')
    expect(irc).toContain('hsAdoptReplyTo(live, m.replyTo)')
    expect(main).toContain('hsAdoptReplyTo(m, msg.replyTo)')
    // a reply to you that arrived with no tags is told to the mentions tab once
    expect(main).toMatch(/!was && isMention\(m\)/)
    expect(storage).toContain("msg.type === 'bg_irc_reply'")
  })
})
