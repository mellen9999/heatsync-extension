// The account frames the site sends to every socket of yours, now heard here: whisper:sent, vote:mine, you:changed,
// mod:panel-changed. Worker half through the real service worker (frame in, what the tabs are told out); tab half
// by lifting the shipped functions. own-name:changed is heard (describe below); dm:sent, dm:read and inbox:read are heard (dm-sent-and-read-elsewhere.test.js).
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bootSw, disposeAll } from './harness/sw.js'

afterEach(disposeAll)

const AUTH = { name: 'auth', value: 'tok-1', domain: 'heatsync.org' }
const got = async (frame, type) => {
  const sw = await bootSw({ cookies: [AUTH], tabs: [{ id: 7, url: 'https://www.twitch.tv/kripp' }], sockets: 'open' })
  sw.socket().receive(frame)
  await sw.settle()
  return sw.broadcasts(type).map((m) => m.message)
}

const MC = join(import.meta.dir, '..', 'src', 'multichat')
const src = (f) => readFileSync(join(MC, f), 'utf8')
const fn = (code, name) => {
  const a = code.indexOf(`function ${name}(`)
  if (a < 0) throw new Error(`${name} not found`)
  return code.slice(a, code.indexOf('\n}', a) + 2)
}

describe('whisper:sent', () => {
  const frame = {
    type: 'whisper:sent',
    id: 41,
    sender_user_id: '1',
    recipient_user_id: '2',
    from_twitch_id: '100',
    to_twitch_id: '200',
    from_display_name: 'me',
    from_color: '#ff0000',
    content: 'hi\u0007 there ',
    created_at: '2026-12-13T10:00:00.000Z',
  }
  test('reaches the tabs shaped: the id, the recipient, the words, the time', async () => {
    const [m] = await got(frame, 'whisper_sent')
    expect(m.data).toEqual({
      id: '41',
      to_twitch_id: '200',
      content: 'hi  there',
      created_at: '2026-12-13T10:00:00.000Z',
    })
  })
  test('a frame with no id, a junk recipient or no words reaches nobody', async () => {
    expect(await got({ ...frame, id: '' }, 'whisper_sent')).toEqual([])
    expect(await got({ ...frame, to_twitch_id: 'x; drop' }, 'whisper_sent')).toEqual([])
    expect(await got({ ...frame, content: '   ' }, 'whisper_sent')).toEqual([])
  })

  function rig({ users = [['twitch:bob', { platform: 'twitch', userId: 200 }]], timeline = [], tab = 'chan' } = {}) {
    const g = {
      whisperTimeline: timeline,
      whisperUsers: new Map(users),
      gateAtBoot: () => true,
      renders: 0,
      saves: 0,
    }
    const api = new Function(
      'g',
      `const whisperTimeline = g.whisperTimeline, whisperUsers = g.whisperUsers, gateAtBoot = g.gateAtBoot
let currentTab = ${JSON.stringify(tab)}, lastWhisperKey = null
const trimWhisperTimeline = () => {}, renderWhispersTab = () => { g.renders++ }, whisperSaveDebounced = () => { g.saves++ }
${fn(src('whispers.js'), '_hashText')}
const _whisperSeen = new Set(), _WHISPER_SEEN_MAX = 2000
${fn(src('whispers.js'), '_whisperDedupKey')}
${fn(src('whispers.js'), '_whisperMarkSeen')}
const _WHISPER_SENT_MATCH_MS = 60000
${fn(src('whispers.js'), 'handleSentWhisper')}
return { handleSentWhisper, last: () => lastWhisperKey }`,
    )(g)
    return { ...api, g }
  }
  const data = { id: '41', to_twitch_id: '200', content: 'hi there', created_at: '2026-12-13T10:00:00.000Z' }
  const at = Date.parse(data.created_at)

  test("one sent from another client is drawn as yours, in the person's thread, once", () => {
    const r = rig({ tab: 'whispers' })
    r.handleSentWhisper(data)
    r.handleSentWhisper(data) // the same id again (a replay, a second socket): nothing
    expect(r.g.whisperTimeline).toHaveLength(1)
    expect(r.g.whisperTimeline[0]).toMatchObject({
      self: true,
      key: 'twitch:bob',
      platform: 'twitch',
      text: 'hi there',
      id: '41',
      status: 'sent',
      time: at,
    })
    expect(r.last()).toBe('twitch:bob')
    expect(r.g.renders).toBe(1) // the open whispers tab redraws
  })
  test('the row a send made here already drew takes the id and is not doubled', () => {
    const own = {
      self: true,
      platform: 'twitch',
      key: 'twitch:bob',
      text: 'hi there',
      status: 'pending',
      time: at - 800,
    }
    const r = rig({ timeline: [own] })
    r.handleSentWhisper(data)
    expect(r.g.whisperTimeline).toEqual([{ ...own, id: '41' }])
    expect(r.g.saves).toBe(1)
  })
  test('two identical sends in a row each keep their own row and id', () => {
    const mk = (time) => ({ self: true, platform: 'twitch', key: 'twitch:bob', text: 'hi there', status: 'sent', time })
    const r = rig({ timeline: [mk(at - 900), mk(at - 400)] })
    r.handleSentWhisper(data)
    r.handleSentWhisper({ ...data, id: '42' })
    expect(r.g.whisperTimeline.map((m) => m.id)).toEqual(['41', '42'])
  })
  test('a failed send, an old line or other words is not adopted; the echo is drawn beside it', () => {
    const bad = { self: true, platform: 'twitch', key: 'twitch:bob', text: 'hi there', status: 'failed', time: at }
    const old = {
      self: true,
      platform: 'twitch',
      key: 'twitch:bob',
      text: 'hi there',
      status: 'sent',
      time: at - 3600000,
    }
    const r = rig({ timeline: [bad, old] })
    r.handleSentWhisper(data)
    expect(r.g.whisperTimeline).toHaveLength(3)
    expect(bad.id).toBeUndefined()
  })
  test('a recipient this panel has no thread with is left to the site, not drawn under a made-up name', () => {
    const r = rig({ users: [] })
    r.handleSentWhisper(data)
    expect(r.g.whisperTimeline).toEqual([])
  })
  test('whispers switched off draws nothing', () => {
    const r = rig()
    r.g.gateAtBoot = () => false
    // the lifted function closed over the original gate: rebuild with the switch off
    const off = new Function(
      'g',
      `const whisperTimeline = g.whisperTimeline, whisperUsers = g.whisperUsers, gateAtBoot = () => false
let currentTab = 'x', lastWhisperKey = null
const _whisperMarkSeen = () => false, _whisperDedupKey = () => 'k', trimWhisperTimeline = () => {}, renderWhispersTab = () => {}, whisperSaveDebounced = () => {}
const _WHISPER_SENT_MATCH_MS = 60000
${fn(src('whispers.js'), 'handleSentWhisper')}
return handleSentWhisper`,
    )(r.g)
    off(data)
    expect(r.g.whisperTimeline).toEqual([])
  })
  test('the panel hears the relay on its own listener', () => {
    expect(src('whispers.js')).toMatch(/msg\?\.type === 'whisper_sent' && msg\.data\) handleSentWhisper\(msg\.data\)/)
  })
})

describe('vote:mine', () => {
  test('reaches the tabs shaped; a junk id or a non-boolean vote reaches nobody', async () => {
    const [v] = await got({ type: 'vote:mine', message_id: '4a', voted: true, score: 7 }, 'vote:mine')
    expect(v.data).toEqual({ type: 'vote:mine', message_id: '4a', voted: true, score: 7 })
    const [c] = await got({ type: 'vote:mine', message_id: '4a', voted: false, score: 'x' }, 'vote:mine')
    expect(c.data).toMatchObject({ voted: false, score: null })
    expect(await got({ type: 'vote:mine', message_id: 'no spaces', voted: true, score: 1 }, 'vote:mine')).toEqual([])
    expect(await got({ type: 'vote:mine', message_id: '4a', voted: 'yes', score: 1 }, 'vote:mine')).toEqual([])
  })
  const apply = new Function(
    'clEmoteUrlAllowed',
    `${fn(src('feed-engage.js'), 'feedFrameApply')}; return feedFrameApply`,
  )(() => true)
  test('lights or clears the arrow and sets the absolute score', () => {
    const m = { user_vote: null, vote_score: 1 }
    expect(apply(m, { type: 'vote:mine', message_id: 'p', voted: true, score: 4 }, '7')).toBe('vote')
    expect([m.user_vote, m.vote_score]).toEqual([1, 4])
    apply(m, { type: 'vote:mine', message_id: 'p', voted: true, score: 4 }, '7') // an echo of the same: no change
    expect([m.user_vote, m.vote_score]).toEqual([1, 4])
    apply(m, { type: 'vote:mine', message_id: 'p', voted: false, score: 3 }, '7')
    expect([m.user_vote, m.vote_score]).toEqual([null, 3])
    apply(m, { type: 'vote:mine', message_id: 'p', voted: false, score: null }, '7') // no score: the old one stays
    expect(m.vote_score).toBe(3)
  })
  test('the feed switch gates it like the other feed frames', () => {
    expect(src('social.js')).toMatch(/_FEED_EVENTS = new Set\(\[[^\]]*'vote:mine'/)
    expect(src('social.js')).toContain('vote:(updated|mine)')
  })
})

describe('you:changed', () => {
  test('a tag or a note reaches the tabs; the kinds the overlay has no surface for do not', async () => {
    const [t] = await got({ type: 'you:changed', what: 'tags' }, 'you_changed')
    expect(t).toMatchObject({ what: 'tags', id: '' })
    const [n] = await got({ type: 'you:changed', what: 'notes', id: '42' }, 'you_changed')
    expect(n).toMatchObject({ what: 'notes', id: '42' })
    const [j] = await got({ type: 'you:changed', what: 'notes', id: 'x y;' }, 'you_changed')
    expect(j.id).toBe('')
    for (const what of ['feed-token', 'claims', 'push', 'display', 'junk']) {
      expect(await got({ type: 'you:changed', what }, 'you_changed')).toEqual([])
    }
  })
  test('tags drop the held tag cards; a note re-reads that person; a note with no id drops every card', () => {
    const calls = []
    const hsYouChanged = new Function(
      'hsTagCardForget',
      'pcRefreshCardFor',
      'pcRefreshAfterFollowChange',
      `${fn(src('profile-card.js'), 'hsYouChanged')}; return hsYouChanged`,
    )(
      () => calls.push('tags'),
      (ids) => calls.push(['card', ids]),
      () => calls.push('all'),
    )
    hsYouChanged('tags', '')
    hsYouChanged('notes', '42')
    hsYouChanged('notes', '')
    hsYouChanged('push', '')
    expect(calls).toEqual(['tags', ['card', ['42']], 'all'])
    expect(src('main-state.js')).toContain("msg?.type === 'you_changed') return void hsYouChanged(msg.what, msg.id)")
  })
  test('forgetting a tag card empties both its cache and its in-flight reads', () => {
    const cache = new Map([['a', 1]])
    const inflight = new Map([['a', 1]])
    new Function(
      '_tagCardCache',
      '_tagCardInflight',
      `${fn(src('tag-card.js'), 'hsTagCardForget')}; hsTagCardForget()`,
    )(cache, inflight)
    expect(cache.size + inflight.size).toBe(0)
  })
  test('a re-read card takes the note from the payload too', async () => {
    const open = { username: 'a', platform: 'twitch', data: { id: 'u1' }, note: 'old' }
    let renders = 0
    const reread = new Function(
      'env',
      'fetchCardPayload',
      'renderProfileCardView',
      `let activeProfileCard = env.open
${fn(src('profile-card.js'), 'pcRereadOpenCard')}; return pcRereadOpenCard`,
    )(
      { open },
      async () => ({ profile: { color: '#00ff00' }, note: 'new words' }),
      () => renders++,
    )
    reread(open)
    await new Promise((r) => setTimeout(r, 0))
    expect(open.note).toBe('new words')
    expect(renders).toBe(1)
  })
})

describe('mod:panel-changed', () => {
  test('a panel the overlay has reaches the tabs; any other does not', async () => {
    for (const panel of ['chat-settings', 'blocked-terms', 'automod', 'unban']) {
      const [m] = await got({ type: 'mod:panel-changed', panel }, 'mod_panel_changed')
      expect(m.panel).toBe(panel)
    }
    expect(await got({ type: 'mod:panel-changed', panel: 'shield' }, 'mod_panel_changed')).toEqual([])
    expect(await got({ type: 'mod:panel-changed' }, 'mod_panel_changed')).toEqual([])
  })
  const live = () => new Function(`${src('mod-panel-live.js')}; return { hsModPanelFollow, hsModPanelChanged }`)()
  test('an open panel hears its own panel only, and stops when it closes', () => {
    const { hsModPanelFollow, hsModPanelChanged } = live()
    const seen = []
    const stop = hsModPanelFollow('unban', () => seen.push('unban'))
    hsModPanelFollow('automod', () => seen.push('automod'))
    hsModPanelChanged('unban')
    hsModPanelChanged('blocked-terms')
    stop()
    hsModPanelChanged('unban')
    hsModPanelChanged('automod')
    expect(seen).toEqual(['unban', 'automod'])
  })
  test('a panel that throws does not stop the others', () => {
    const { hsModPanelFollow, hsModPanelChanged } = live()
    const seen = []
    hsModPanelFollow('unban', () => {
      throw new Error('x')
    })
    hsModPanelFollow('unban', () => seen.push('ok'))
    hsModPanelChanged('unban')
    expect(seen).toEqual(['ok'])
  })
  test('the relay is in the bundle list before the panels that use it', () => {
    const b = readFileSync(join(import.meta.dir, '..', 'build.js'), 'utf8')
    expect(b).toContain("'mod-panel-live.js'")
  })
})

describe('own-name:changed', () => {
  test('reaches the tabs as one own_name_changed with none of the frame in it', async () => {
    const sent = await got({ type: 'own-name:changed', unread: 9, hits: [{ text: '<b>x</b>' }] }, 'own_name_changed')
    expect(sent).toEqual([{ type: 'own_name_changed' }])
  })
  test('the listener in the said-your-name cell is the one that asks', () => {
    expect(src('own-name.js')).toMatch(/msg\?\.type === 'own_name_changed'/)
  })
})
