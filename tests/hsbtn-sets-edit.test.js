// the picker's Sets tab: save the current set, star, delete (the site's emote-set-manager: POST /api/user/sets,
// PUT .../:id/star, DELETE .../:id). The real list builder and handlers out of heatsync-button.js run on a
// real page with a fake background; a helper the carved code starts using that is not declared fails by name.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { t } from './en-t.js'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'heatsync-button.js'), 'utf8')
const carve = (from, to) => SRC.slice(SRC.indexOf(from), SRC.indexOf(to, SRC.indexOf(from)))
const LIST = carve('    function renderSetsList(', "    // the sets tab's apply / save")
// the save / star / delete / apply logic is its own embedded file (native-set-edit.js); the picker binds its helpers
const EDIT = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'native-set-edit.js'), 'utf8')
// signed out, the same buttons keep the device list's sets (native-device-trail.js, embedded before it)
const DEVICE = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'native-device-trail.js'), 'utf8')
const BIND = carve('    hsSetEditBind({', '    async function loadSets() {')

function load({ sets = [], loggedIn = true, answer = () => ({ ok: true, data: {} }) } = {}) {
  const win = new Window()
  const document = win.document
  const asked = []
  const toasts = []
  const grid = document.createElement('div')
  document.body.appendChild(grid)
  const st = { savedSetsCache: sets, renders: 0 }
  const g = {
    document,
    t,
    cachedAuthToken: loggedIn ? 'tok' : null,
    browser: {
      runtime: {
        sendMessage: async (m) => {
          asked.push(m)
          return answer(m)
        },
      },
    },
    showPickerToast: (m) => toasts.push(m),
    acctErr: (resp, key) => (resp?.status === 401 ? 'needs account' : resp?.error || (key ? t(key) : undefined)),
    setsLoaded: true,
    isLoading: { sets: false },
    loadErrors: { sets: null },
    getCache: () => st.savedSetsCache,
    loadSets: async () => {},
    renderEmoteGrid: () => {
      st.renders++
      api.renderSetsList(grid, loggedIn)
    },
    currentTab: 'sets',
    applySet: async () => true,
  }
  const api = new Function(
    ...Object.keys(g),
    `const __get = () => getCache() // the list lives in the page's closure: read through a getter
     ${LIST.replaceAll('savedSetsCache', '__get()')}
     ${DEVICE}
     ${EDIT}
     ${BIND}
     return { renderSetsList, hsSetEditClick, hsSetApplyClick }`,
  )(...Object.values(g))
  api.renderSetsList(grid, loggedIn)
  grid.addEventListener('click', api.hsSetEditClick)
  const click = async (el) => {
    el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }))
    await new Promise((r) => setTimeout(r, 5))
  }
  return { grid, asked, toasts, st, click, win, api, rerender: () => api.renderSetsList(grid, loggedIn) }
}

const SET = { id: 7, name: 'mine', emote_count: 3, starred: false }

test('signed out: the save row is there (the sets live on this device), no star, no account call', async () => {
  const h = load({ loggedIn: false, sets: [{ id: 'mix', name: 'mix', starred: false, emote_count: 2 }] })
  expect(h.grid.querySelector('.heatsync-set-save-input')).not.toBeNull()
  expect(h.grid.querySelector('.heatsync-set-star')).toBeNull()
  const input = h.grid.querySelector('.heatsync-set-save-input')
  input.value = ' night '
  await h.click(h.grid.querySelector('.heatsync-set-save-btn'))
  expect(h.asked).toEqual([{ type: 'emote_list', op: 'set_save', name: 'night' }])
})

test('signed in with no sets: the save row is there, with the empty line under it', () => {
  const h = load({ sets: [] })
  expect(h.grid.querySelector('.heatsync-set-save-input')).not.toBeNull()
  expect(h.grid.querySelector('.heatsync-empty')).not.toBeNull()
})

test('save sends the site body, clears the name and says saved; an empty name sends nothing', async () => {
  const h = load({ sets: [SET] })
  const input = h.grid.querySelector('.heatsync-set-save-input')
  await h.click(h.grid.querySelector('.heatsync-set-save-btn'))
  expect(h.asked).toEqual([])
  input.value = '  night run '
  await h.click(h.grid.querySelector('.heatsync-set-save-btn'))
  expect(h.asked).toEqual([
    {
      type: 'api_fetch',
      path: '/api/user/sets',
      method: 'POST',
      auth: true,
      body: { name: 'night run', sourceType: 'snapshot' },
    },
  ])
  expect(h.toasts).toEqual(['set saved'])
  expect(h.st.renders).toBe(1)
})

test('a set the account already has says so', async () => {
  const h = load({ sets: [SET], answer: () => ({ ok: true, data: { success: true, alreadyExists: true } }) })
  h.grid.querySelector('.heatsync-set-save-input').value = 'mine'
  await h.click(h.grid.querySelector('.heatsync-set-save-btn'))
  expect(h.toasts).toEqual(['already saved'])
})

test("a refusal shows the server's words, bounded, keeps the typed name, redraws nothing", async () => {
  const h = load({ sets: [SET], answer: () => ({ ok: false, status: 400, error: 'x'.repeat(500) }) })
  const input = h.grid.querySelector('.heatsync-set-save-input')
  input.value = 'mine'
  await h.click(h.grid.querySelector('.heatsync-set-save-btn'))
  expect(h.toasts[0]).toHaveLength(120)
  expect(input.value).toBe('mine')
  expect(h.st.renders).toBe(0)
})

test('a redraw keeps a name half typed', () => {
  const h = load({ sets: [SET] })
  h.grid.querySelector('.heatsync-set-save-input').value = 'half'
  h.rerender()
  expect(h.grid.querySelector('.heatsync-set-save-input').value).toBe('half')
})

test('star is a PUT on the id, then the list is read again', async () => {
  const h = load({ sets: [SET] })
  const star = h.grid.querySelector('.heatsync-set-star')
  expect(star.getAttribute('aria-pressed')).toBe('false')
  await h.click(star)
  expect(h.asked).toEqual([{ type: 'api_fetch', path: '/api/user/sets/7/star', method: 'PUT', auth: true }])
  expect(h.st.renders).toBe(1)
})

test('delete needs a second click, then a DELETE on the id', async () => {
  const h = load({ sets: [SET] })
  const del = h.grid.querySelector('.heatsync-set-del')
  expect(del.textContent).toBe('delete')
  await h.click(del)
  expect(h.asked).toEqual([])
  expect(del.textContent).toBe('delete?')
  await h.click(del)
  expect(h.asked).toEqual([{ type: 'api_fetch', path: '/api/user/sets/7', method: 'DELETE', auth: true }])
  expect(h.st.renders).toBe(1)
})

test('a 401 says an account is needed, not a bare failure', async () => {
  const h = load({ sets: [SET], answer: () => ({ ok: false, status: 401, error: '401' }) })
  await h.click(h.grid.querySelector('.heatsync-set-star'))
  expect(h.toasts).toEqual(['needs account'])
})

test('apply (moved with the rest): the first click asks, the second applies through the picker', async () => {
  const h = load({ sets: [SET] })
  h.grid.addEventListener('click', h.api.hsSetApplyClick)
  const btn = h.grid.querySelector('.heatsync-set-apply-btn')
  await h.click(btn)
  expect(btn.classList.contains('confirming')).toBe(true)
  await h.click(btn)
  expect(btn.classList.contains('applied')).toBe(true)
  expect(btn.textContent).toBe('applied')
})
