/**
 * the settings tab's muted and blocked lists were drawn once, when the tab opened: a mute or block that came in from
 * the site or another device while the tab was open stayed off the list until it was opened again. The lists are now
 * drawn again where they stand when the push arrives (refreshPeopleLists), and nothing else in the tab moves.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const read = (...p) => readFileSync(join(import.meta.dir, '..', ...p), 'utf8')
const UI = read('src', 'multichat', 'settings-ui.js')
const STORAGE = read('src', 'multichat', 'main-storage.js')
const carve = (name) => {
  const a = UI.indexOf(`function ${name}(`)
  if (a === -1) throw new Error(`${name} not found — source drifted`)
  return UI.slice(a, UI.indexOf('\n}\n', a) + 3)
}

function world({ tab = 'settings', taken = false } = {}) {
  const win = new Window()
  const doc = win.document
  doc.body.innerHTML =
    '<div id="hs-mc-messages"><div class="hs-mc-settings-panel">' +
    '<input id="q" value="half typed">' +
    '<div id="before">a</div>' +
    '<div class="hs-mc-settings-group" data-hs-muted-list><div>old</div></div>' +
    '<div class="hs-mc-settings-group" data-hs-blocked-list><div>old</div></div>' +
    '<div id="after">b</div></div></div>'
  const state = { mutedUsers: new Set(), blockedUsers: new Set(), currentTab: tab, taken }
  const api = new Function(
    'document',
    'state',
    `const { mutedUsers, blockedUsers } = state
     const t = (k) => k
     const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
     const hsXButtonHtml = (cls, label, attrs) => '<button type="button" class="hs-x ' + cls + '" aria-label="' + label + '" ' + attrs + '>x</button>'
     const hsPaneTaken = () => state.taken
     let currentTab = state.currentTab
     ${carve('_renderMutedGroup')}
     ${carve('_renderBlockedGroup')}
     ${carve('refreshPeopleLists')}
     return { refreshPeopleLists }`,
  )(doc, state)
  return { doc, state, ...api }
}

describe('the settings tab lists of people', () => {
  test('a mute and a block that arrive while it is open appear in their lists, in place', () => {
    const w = world()
    const before = w.doc.getElementById('before')
    const q = w.doc.getElementById('q')
    q.focus()
    w.state.mutedUsers.add('twitch:alice')
    w.state.blockedUsers.add('kick:bob')
    w.refreshPeopleLists()
    const muted = w.doc.querySelector('[data-hs-muted-list]')
    const blocked = w.doc.querySelector('[data-hs-blocked-list]')
    expect(muted.textContent).toContain('alice')
    expect(muted.querySelector('[data-username="twitch:alice"]')).not.toBeNull()
    expect(blocked.textContent).toContain('bob')
    expect(blocked.querySelector('[data-key="kick:bob"]')).not.toBeNull()
    // nothing else was touched: the same nodes, the half typed box still has its text and the keyboard
    expect(w.doc.getElementById('before')).toBe(before)
    expect(w.doc.getElementById('q')).toBe(q)
    expect(q.value).toBe('half typed')
    expect(w.doc.activeElement).toBe(q)
  })

  test('an unmute that arrives takes the name off the list, and the keyboard stays on the list', () => {
    const w = world()
    w.state.mutedUsers.add('twitch:alice')
    w.state.mutedUsers.add('twitch:carol')
    w.refreshPeopleLists()
    w.doc.querySelector('[data-username="twitch:carol"]').focus()
    w.state.mutedUsers.delete('twitch:alice')
    w.refreshPeopleLists()
    expect(w.doc.querySelector('[data-hs-muted-list]').textContent).not.toContain('alice')
    expect(w.doc.activeElement.getAttribute('data-username')).toBe('twitch:carol')
  })

  test('not on the settings tab, or with a confirm open: nothing is drawn', () => {
    for (const o of [{ tab: 'live' }, { taken: true }]) {
      const w = world(o)
      w.state.mutedUsers.add('twitch:alice')
      w.refreshPeopleLists()
      expect(w.doc.querySelector('[data-hs-muted-list]').textContent).toBe('old')
    }
  })

  test('the panel is told by every mute and block frame the page takes', () => {
    for (const kind of ['user_muted', 'user_unmuted', 'mutes_cleared', 'user_blocked', 'user_unblocked']) {
      const a = STORAGE.indexOf(`msg.type === '${kind}'`)
      expect(a, kind).toBeGreaterThan(-1)
      const body = STORAGE.slice(
        a,
        STORAGE.indexOf("msg.type === '", a + 20) > 0 ? STORAGE.indexOf("msg.type === '", a + 20) : a + 1500,
      )
      expect(body, kind).toContain('refreshPeopleLists()')
    }
  })
})
