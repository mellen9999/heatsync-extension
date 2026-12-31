/**
 * A live frame carries a picture's place, not the picture, while its scan runs (media_held scan_pending,
 * moderation_pending, no urls). message:approved then fetches the picture once, in the background, and
 * every copy and every drawn box takes it where it stands. Sliced from source, run as written.
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { t } from './en-t.js'

const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const EMBED = read('feed-embed.js')
const ENGAGE = read('feed-engage.js')
const slice = (code, a, b) => {
  const s = code.indexOf(a)
  const e = code.indexOf(b, s)
  if (s < 0 || e < 0) throw new Error(`marker moved: ${a} / ${b}`)
  return code.slice(s, e)
}
const held = slice(EMBED, 'const HS_MEDIA_SETTING', '\nfunction _buildFeedResolvedHtml')
const media = slice(EMBED, 'function buildFeedMediaHtml', '// "show" on a held post')
const approve = `${slice(ENGAGE, 'function feedApplyModeration(', '\n}\n')}\n}`

const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const PIC = 'https://x.test/a.webp'
const answer = {
  media: [{ id: 1, type: 'image', url: PIC, width: 800, height: 600 }],
  media_url: PIC,
  media_type: 'image',
  media_width: 800,
  media_height: 600,
}

let win
let doc
let copies
let calls
let answers
let waits
const rig = () => {
  win = new Window()
  doc = win.document
  calls = []
  waits = []
  const apiFetch = (path, opts) => {
    calls.push({ path, opts })
    const next = answers.length > 1 ? answers.shift() : answers[0]
    return Promise.resolve(next)
  }
  return new Function(
    'document',
    'CSS',
    'getComputedStyle',
    'attr',
    't',
    'getSetting',
    'apiFetch',
    'mcSignal',
    'cleanup',
    'feedCachedCopies',
    'attachFeedFallbacks',
    'safeUrl',
    'hsProxyImg',
    'parseFeedEmbed',
    'extractFeedEmbed',
    'hsFacadeIframes',
    `${held}\n${media}\n${approve}\nreturn { buildFeedMediaHtml, feedApplyModeration }`,
  )(
    doc,
    { escape: (s) => s },
    (el) => win.getComputedStyle(el),
    attr,
    t,
    () => false,
    apiFetch,
    { aborted: false },
    {
      setPageTimeout: (fn, ms) => {
        waits.push(ms)
        fn()
      },
    },
    (id) => copies.filter((m) => m.base36_id === id),
    () => {},
    (u) => u,
    (u) => u,
    () => '',
    () => '',
    (h) => h,
  )
}

const frame = (extra = {}) => ({
  base36_id: '00004a',
  has_media: true,
  media: [],
  media_url: null,
  thumbnail_url: null,
  media_held: ['scan_pending'],
  moderation_pending: true,
  ...extra,
})
const draw = (api, m) => {
  const row = doc.createElement('div')
  row.className = 'hs-feed-msg'
  row.innerHTML = api.buildFeedMediaHtml(m)
  doc.body.appendChild(row)
  return row
}
const settle = () => new Promise((r) => setTimeout(r, 0))

let api
let feed
let thread
beforeEach(() => {
  answers = [{ ok: true, data: answer }]
  api = rig()
  feed = frame()
  thread = frame()
  copies = [thread, feed]
})

describe('a held frame, then message:approved', () => {
  test('the box says being checked, no show button, with the post id on it', () => {
    const row = draw(api, feed)
    expect(row.textContent).toContain('[media hidden — being checked]')
    expect(row.querySelector('.hs-mc-held-post').dataset.mid).toBe('00004a')
    expect(row.querySelector('.hs-mc-held-post-show')).toBeNull()
  })

  test('one fetch for the id, every copy filled, every box draws the picture in place', async () => {
    const a = draw(api, feed)
    const b = draw(api, thread)
    const n = api.feedApplyModeration({ id: '00004a', categories: [], flagged: false })
    expect(n).toBe(0) // nothing to repaint: the boxes fill where they stand
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual({ path: '/api/messages/00004a/media', opts: { auth: true } })
    await settle()
    for (const row of [a, b]) {
      expect(row.querySelector('.hs-mc-held-post')).toBeNull()
      expect(row.querySelector('img.hs-feed-media-img').getAttribute('src')).toBe(PIC)
    }
    for (const m of [feed, thread]) {
      expect(m.media_url).toBe(PIC)
      expect(m.media_held).toBeUndefined()
      expect(m.moderation_pending).toBeUndefined()
    }
  })

  test('the box the picture will take is held by its own size before it decodes', async () => {
    const row = draw(api, feed)
    api.feedApplyModeration({ id: '00004a', categories: [], flagged: false })
    await settle()
    expect(row.querySelector('.hs-feed-media').style.minHeight).toBe('320px') // 800x600 shown at the 320px height cap
  })

  test('a second approval, or a second frame, does not fetch again', async () => {
    api.feedApplyModeration({ id: '00004a', categories: [], flagged: false })
    await settle()
    feed = frame()
    copies = [feed]
    api.feedApplyModeration({ id: '00004a', categories: [], flagged: false })
    await settle()
    expect(calls).toHaveLength(1)
  })

  test('a flagged answer asks for nothing and the box names the category, with show, as a post that arrived flagged', async () => {
    const row = draw(api, feed)
    expect(api.feedApplyModeration({ id: '00004a', categories: ['nsfw'], flagged: true })).toBe(2)
    await settle()
    expect(calls).toHaveLength(0)
    expect(feed.media_held).toEqual(['nsfw'])
    const arrived = draw(api, frame({ media_held: ['nsfw'], moderation_pending: undefined }))
    row.innerHTML = api.buildFeedMediaHtml(feed)
    expect(row.innerHTML).toBe(arrived.innerHTML)
    expect(row.textContent).toContain('[media hidden — nsfw]')
    expect(row.querySelector('.hs-mc-held-post-show')).not.toBeNull()
  })

  test('a flag that names no category is read like an approval', async () => {
    api.feedApplyModeration({ id: '00004a', categories: [], flagged: true })
    await settle()
    expect(calls).toHaveLength(1)
  })

  test("the poster's own copy (the file came back from the POST) is left alone", async () => {
    const own = frame({ media_held: undefined, media_url: PIC })
    copies = [own]
    expect(api.feedApplyModeration({ id: '00004a', categories: [], flagged: false })).toBe(1)
    await settle()
    expect(calls).toHaveLength(0)
    expect(own.moderation_pending).toBeUndefined()
  })
})

describe('a fetch that does not land', () => {
  test('a network error, a 429 and a 5xx try again on a backoff, then the picture lands', async () => {
    answers = [
      { ok: false, error: 'offline' },
      { ok: false, status: 429 },
      { ok: false, status: 503 },
      { ok: true, data: answer },
    ]
    const row = draw(api, feed)
    api.feedApplyModeration({ id: '00004a', categories: [], flagged: false })
    await settle()
    expect(calls).toHaveLength(4)
    expect(waits).toEqual([1500, 4000, 10000])
    expect(row.querySelector('img')).not.toBeNull()
  })

  test('a spent ladder leaves the box with show, and show is there for another go', async () => {
    answers = [{ ok: false, status: 502 }]
    const row = draw(api, feed)
    api.feedApplyModeration({ id: '00004a', categories: [], flagged: false })
    await settle()
    expect(calls).toHaveLength(4)
    expect(row.querySelector('.hs-mc-held-post-show')).not.toBeNull()
    expect(row.textContent).toContain('being checked')
    expect(feed.media_held).toEqual(['scan_pending'])
  })

  test('a 403 (login or age) leaves the box with show and does not retry', async () => {
    answers = [{ ok: false, status: 403, code: 'login_required' }]
    const row = draw(api, feed)
    api.feedApplyModeration({ id: '00004a', categories: [], flagged: false })
    await settle()
    expect(calls).toHaveLength(1)
    expect(waits).toEqual([])
    expect(row.querySelector('.hs-mc-held-post-show').dataset.mid).toBe('00004a')
  })

  test('a 404 means the post is gone: its box goes', async () => {
    answers = [{ ok: false, status: 404 }]
    const row = draw(api, feed)
    api.feedApplyModeration({ id: '00004a', categories: [], flagged: false })
    await settle()
    expect(calls).toHaveLength(1)
    expect(row.querySelector('.hs-mc-held-post')).toBeNull()
    expect(feed.has_media).toBe(false)
  })

  test('an answer with nothing drawable is a spent try, not a blank', async () => {
    answers = [{ ok: true, data: { media: [], media_url: null } }]
    const row = draw(api, feed)
    api.feedApplyModeration({ id: '00004a', categories: [], flagged: false })
    await settle()
    expect(row.querySelector('.hs-mc-held-post-show')).not.toBeNull()
  })
})
