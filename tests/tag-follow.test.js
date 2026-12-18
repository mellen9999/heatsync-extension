/**
 * Follow a hashtag (the site's wire: POST / DELETE /api/tags/:tag/follow, GET /api/tags/following).
 * Signed out the follow is kept on this browser and moves to the account at sign-in. lib/local-follows.js
 * and tag-follow.js run for real with stubbed globals; a button is drawn on a real page.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { t } from './en-t.js'

const SRC = join(import.meta.dir, '..', 'src')
const read = (f) => readFileSync(join(SRC, f), 'utf8')
const LIB = read('lib/local-follows.js').replace(/^export /gm, '')
const CODE = `${LIB}\n${read('multichat/tag-follow.js')}`

function fakeStore(init = {}) {
  const data = { ...init }
  return { data, get: async (k) => ({ [k]: data[k] }), set: async (o) => Object.assign(data, o) }
}

function load({ auth = false, answers = {}, store = fakeStore() } = {}) {
  const calls = []
  const toasts = []
  const forgot = []
  const menus = []
  const copied = []
  const opened = []
  const win = new Window()
  const g = {
    t,
    document: win.document,
    api: { storage: { local: store } },
    hsAuthToken: auth,
    hsLocalFollowMode: () => auth === false,
    apiFetch: async (path, opts = {}) => {
      calls.push([opts.method || 'GET', path])
      const hit = answers[`${opts.method || 'GET'} ${path}`]
      return hit ?? { ok: true, data: { success: true } }
    },
    hsNeedsAccount: (r) => {
      if (r?.status !== 401) return false
      toasts.push(['needs account'])
      return true
    },
    showToast: (m, k) => toasts.push([m, k]),
    hsTagCardForget: () => forgot.push(1),
    log: () => {},
    HS_CL_PUBLIC_ORIGIN: 'https://heatsync.org',
    showHsCtxMenu: (...a) => menus.push(a),
    mcCopyToClipboard: (...a) => copied.push(a),
    window: { open: (...a) => opened.push(a) },
  }
  const api = new Function(
    ...Object.keys(g),
    `${CODE}\nreturn { hsTagFollowing, hsTagFollowsLoad, hsTagFollowSet, hsTagFollowDeviceMerge, hsTagFollowButton, hsTagChip, hsTagMenuOpen, hsTagCardLocalYou, hsTagFollowsReset, getSet: () => hsTagFollows }`,
  )(...Object.values(g))
  g.hsAuthToken = auth
  return { ...api, calls, toasts, forgot, store, menus, copied, opened, win }
}

describe('signed out: kept on this browser', () => {
  test('follow and unfollow write the tags list, never the network', async () => {
    const a = load({ auth: false })
    expect(await a.hsTagFollowSet('Cats', true)).toBe(true)
    expect(a.store.data.heatsync_local_tags).toEqual([{ id: 'cats', username: '' }])
    expect(a.hsTagFollowing('cats')).toBe(true)
    expect(a.calls).toEqual([])
    expect(await a.hsTagFollowSet('cats', false)).toBe(true)
    expect(a.store.data.heatsync_local_tags).toEqual([])
    expect(a.hsTagFollowing('cats')).toBe(false)
    expect(a.forgot).toHaveLength(2)
  })
  test('the people-follows list is a different key and is left alone', async () => {
    const a = load({ auth: false, store: fakeStore({ heatsync_local_follows: [{ id: 'u1', username: 'bob' }] }) })
    await a.hsTagFollowSet('cats', true)
    expect(a.store.data.heatsync_local_follows).toEqual([{ id: 'u1', username: 'bob' }])
  })
  test('the list is read back from the browser', async () => {
    const a = load({ auth: false, store: fakeStore({ heatsync_local_tags: [{ id: 'dogs', username: '' }] }) })
    expect(await a.hsTagFollowsLoad()).toBe(true)
    expect(a.hsTagFollowing('DOGS')).toBe(true)
  })
  test('a name that is not a tag is refused before anything is written', async () => {
    const a = load({ auth: false })
    for (const bad of ['', 'a', '1abc', 'a b', '../x', 'x'.repeat(31), '<b>'])
      expect(await a.hsTagFollowSet(bad, true)).toBe(false)
    expect(a.store.data.heatsync_local_tags).toBeUndefined()
  })
  test('the 201st says the limit, not a bare failure', async () => {
    const full = Array.from({ length: 200 }, (_, i) => ({ id: `t${i}x`, username: '' }))
    const a = load({ auth: false, store: fakeStore({ heatsync_local_tags: full }) })
    expect(await a.hsTagFollowSet('onemore', true)).toBe(false)
    expect(a.toasts).toEqual([['200 follows is the limit without an account', 'error']])
  })
})

describe('signed in: the account', () => {
  test('follow POSTs, unfollow DELETEs, the tag encoded', async () => {
    const a = load({ auth: true })
    expect(await a.hsTagFollowSet('cats', true)).toBe(true)
    expect(await a.hsTagFollowSet('cats', false)).toBe(true)
    expect(a.calls).toEqual([
      ['POST', '/api/tags/cats/follow'],
      ['DELETE', '/api/tags/cats/follow'],
    ])
    expect(a.hsTagFollowing('cats')).toBe(false)
  })
  test('a refusal changes nothing and says so once', async () => {
    const a = load({
      auth: true,
      answers: { 'POST /api/tags/cats/follow': { ok: false, status: 404, error: 'Tag not found' } },
    })
    expect(await a.hsTagFollowSet('cats', true)).toBe(false)
    expect(a.hsTagFollowing('cats')).toBe(false)
    expect(a.toasts).toEqual([['that didn’t work — try again', 'error']])
  })
  test('a 401 asks for an account, not a generic failure', async () => {
    const a = load({ auth: true, answers: { 'POST /api/tags/cats/follow': { ok: false, status: 401 } } })
    await a.hsTagFollowSet('cats', true)
    expect(a.toasts).toEqual([['needs account']])
  })
  test("the account's list is read from /api/tags/following, hostile names dropped", async () => {
    const a = load({
      auth: true,
      answers: {
        'GET /api/tags/following': {
          ok: true,
          data: { tags: [{ name: 'Cats' }, { name: '<img>' }, { name: 5 }, null, { name: 'ok_1' }] },
        },
      },
    })
    expect(await a.hsTagFollowsLoad()).toBe(true)
    expect([...a.getSet()].sort()).toEqual(['cats', 'ok_1'])
  })
  test('an answer that is not a list leaves the old list', async () => {
    const a = load({ auth: true, answers: { 'GET /api/tags/following': { ok: true, data: {} } } })
    expect(await a.hsTagFollowsLoad()).toBe(false)
  })
  test('login not read yet: nothing asked', async () => {
    const a = load({ auth: null })
    expect(await a.hsTagFollowsLoad()).toBe(false)
    expect(a.calls).toEqual([])
  })
})

describe('sign-in moves the device list to the account', () => {
  test('each goes up; the ones that took leave the list, the ones that did not stay', async () => {
    const a = load({
      auth: true,
      store: fakeStore({
        heatsync_local_tags: [
          { id: 'cats', username: '' },
          { id: 'gone', username: '' },
          { id: 'later', username: '' },
        ],
      }),
      answers: {
        'POST /api/tags/gone/follow': { ok: false, status: 404 },
        'POST /api/tags/later/follow': { ok: false, status: 503 },
      },
    })
    await a.hsTagFollowDeviceMerge()
    expect(a.store.data.heatsync_local_tags.map((e) => e.id)).toEqual(['later'])
  })
  test('signed out: nothing is sent', async () => {
    const a = load({ auth: false, store: fakeStore({ heatsync_local_tags: [{ id: 'cats', username: '' }] }) })
    await a.hsTagFollowDeviceMerge()
    expect(a.calls).toEqual([])
  })
  test('the sign-in hook calls it', () => {
    expect(read('multichat/auth-state.js')).toContain('hsTagFollowDeviceMerge()')
  })
})

describe('the button', () => {
  test('says follow, flips to following on a click, and back', async () => {
    const a = load({ auth: false })
    const b = a.hsTagFollowButton('cats')
    expect(b.textContent).toBe('follow')
    expect(b.getAttribute('aria-pressed')).toBe('false')
    expect(b.getAttribute('aria-label')).toBe('follow #cats')
    b.click()
    await new Promise((r) => setTimeout(r, 10))
    expect(b.textContent).toBe('following')
    expect(b.getAttribute('aria-pressed')).toBe('true')
    expect(b.getAttribute('aria-label')).toBe('unfollow #cats')
    expect(b.classList.contains('on')).toBe(true)
    b.click()
    await new Promise((r) => setTimeout(r, 10))
    expect(b.textContent).toBe('follow')
  })
  test('a refused follow leaves it off', async () => {
    const a = load({ auth: true, answers: { 'POST /api/tags/cats/follow': { ok: false, status: 500 } } })
    const b = a.hsTagFollowButton('cats')
    b.click()
    await new Promise((r) => setTimeout(r, 10))
    expect(b.textContent).toBe('follow')
    expect(b.disabled).toBe(false)
  })
})

describe('the hover card', () => {
  const model = { name: 'cats', stats: [], you: null }
  test('signed out it says what this browser keeps, and the cached model is untouched', async () => {
    const a = load({ auth: false, store: fakeStore({ heatsync_local_tags: [{ id: 'cats', username: '' }] }) })
    const m = await a.hsTagCardLocalYou(model)
    expect(m.you).toEqual({ label: 'you', value: 'following' })
    expect(model.you).toBeNull()
  })
  test("signed in the server's own row stands", async () => {
    const a = load({ auth: true })
    expect(await a.hsTagCardLocalYou(model)).toBe(model)
    expect(await a.hsTagCardLocalYou(null)).toBeNull()
  })
})

describe('a button drawn before the list was read', () => {
  test('asks once, then says following for a tag already followed', async () => {
    const a = load({ auth: false, store: fakeStore({ heatsync_local_tags: [{ id: 'cats', username: '' }] }) })
    const b = a.hsTagFollowButton('cats')
    expect(b.textContent).toBe('follow')
    await new Promise((r) => setTimeout(r, 10))
    expect(b.textContent).toBe('following')
    expect(b.getAttribute('aria-pressed')).toBe('true')
    const c = a.hsTagFollowButton('cats') // the list is held now: no second read
    expect(c.textContent).toBe('following')
  })
})

describe('the chip', () => {
  test('a real tag name gets its button beside the chip; a name the route would refuse stays bare', () => {
    const a = load({ auth: true })
    const chip = a.hsTagFollowButton('x').ownerDocument.createElement('a')
    const pair = a.hsTagChip(chip, 'cats')
    expect(pair.className).toBe('hs-discover-tag')
    expect([...pair.children].map((c) => c.tagName)).toEqual(['A', 'BUTTON'])
    expect(a.hsTagChip(chip, 'Not A Tag!')).toBe(chip)
    expect(a.hsTagChip(chip, '9lives')).toBe(chip)
  })
})

describe('right-click on a #tag', () => {
  const click = (a, tag, o = {}) => {
    const el = a.win.document.createElement('a')
    el.className = 'hs-hashtag'
    el.setAttribute('data-tag', tag)
    a.win.document.body.appendChild(el)
    const ev = {
      target: el,
      clientX: 5,
      clientY: 6,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true
      },
      stopPropagation() {},
      ...o,
    }
    return { ev, taken: a.hsTagMenuOpen(ev) }
  }
  test('opens a menu: follow, open, copy link; the first row says what a click does', async () => {
    const a = load({ auth: false })
    const { ev, taken } = click(a, 'Cats')
    expect(taken).toBe(true)
    expect(ev.defaultPrevented).toBe(true)
    await new Promise((r) => setTimeout(r, 5))
    const [x, y, header, items] = a.menus[0]
    expect([x, y, header]).toEqual([5, 6, '#cats'])
    expect(items.map((i) => i.label)).toEqual(['follow #cats', 'open in new tab', 'copy link'])
    await items[0].fn()
    expect(a.hsTagFollowing('cats')).toBe(true)
    items[1].fn()
    expect(a.opened[0][0]).toBe('https://heatsync.org/feed/tags/cats')
    items[2].fn()
    expect(a.copied[0][0]).toBe('https://heatsync.org/feed/tags/cats')
  })
  test('a followed tag says unfollow', async () => {
    const a = load({ auth: false, store: fakeStore({ heatsync_local_tags: [{ id: 'cats', username: '' }] }) })
    click(a, 'cats')
    await new Promise((r) => setTimeout(r, 5))
    expect(a.menus[0][3][0].label).toBe('unfollow #cats')
  })
  test('anything that is not a tag name leaves the browser its own menu', () => {
    const a = load()
    for (const tag of ['', 'x', '9lives', 'a b', "a'><img", 'A'.repeat(40)]) {
      const { ev, taken } = click(a, tag)
      expect(taken).toBe(false)
      expect(ev.defaultPrevented).toBe(false)
    }
    expect(a.menus).toEqual([])
  })
  test('the row menu handler asks first, right after the emote and native-menu bail-outs (one line of input.js)', () => {
    const input = read('multichat/input.js')
    const at = input.indexOf('if (hsTagMenuOpen(e)) return')
    expect(at).toBeGreaterThan(input.indexOf('keepsNativeMenu(e)) return'))
    expect(at).toBeLessThan(input.indexOf('const userEl = e.target.closest'))
  })
})

describe('a sign-in or a sign-out', () => {
  test('forgets the list held, so the next button reads the side now in use', async () => {
    const a = load({
      auth: true,
      answers: { 'GET /api/tags/following': { ok: true, data: { tags: [{ name: 'cats' }] } } },
    })
    await a.hsTagFollowsLoad()
    expect(a.hsTagFollowing('cats')).toBe(true)
    a.hsTagFollowsReset()
    expect(a.hsTagFollowing('cats')).toBe(false)
    a.calls.length = 0
    const b = a.hsTagFollowButton('cats') // drawn before the list is read: it asks again
    await new Promise((r) => setTimeout(r, 0))
    expect(a.calls).toEqual([['GET', '/api/tags/following']])
    expect(b.getAttribute('aria-pressed')).toBe('true')
  })
  test('the auth change in the panel calls it, in the branch that runs on either direction', () => {
    expect(read('multichat/social.js')).toMatch(/log\('Auth state changed:'[^\n]*\n\s*hsTagFollowsReset\(\)/)
  })
})

describe('wiring', () => {
  const social = read('multichat/social.js')
  test('discover draws the button beside real tag names only (the button reads the list itself)', () => {
    expect(social).toContain('hsTagChip(chip, name)')
  })
  test('the hover card asks for the local row', () => {
    expect(read('multichat/tag-card.js')).toContain('hsTagCardLocalYou(await fetchTagCard(')
  })
})
