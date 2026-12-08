import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { t } from './en-t.js'

/**
 * Signed out is a supported way to use the extension. An account action the server refuses with
 * 401 used to show its raw "follow failed: Authentication required" in red. It now says, once and
 * plainly, what to do (hsNeedsAccount / hsSignedOutGate in auth-state.js). Real code, sliced.
 */
const ROOT = join(import.meta.dir, '..', 'src', 'multichat')
const read = (f) => readFileSync(join(ROOT, f), 'utf8')
const carve = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)))
const AUTH = read('auth-state.js')
const HELPERS =
  carve(AUTH, 'function hsNeedsAccountToast', '\n/** the server refused') +
  AUTH.slice(AUTH.indexOf('/** the server refused'))
const CARD = read('profile-card.js')
const FOLLOW = carve(CARD, 'function pcKickNameHint(', '// Heatsync block/unblock')
const COPY = 'that needs a heatsync account: log in at heatsync.org'

function followRig(resp, auth = true) {
  const toasts = []
  const asked = []
  const card = { data: { relationship: { youFollow: false } } }
  const drawn = []
  const fn = new Function(
    'env',
    `const { apiFetch, showToast, t, hsAuthToken, renderProfileCardView, _patchProfileCacheRel, safeSendMessage, hsLocalFollowMode } = env
let activeProfileCard = env.card
${HELPERS}
${FOLLOW}
return pcToggleFollow`,
  )({
    apiFetch: async (...a) => {
      asked.push(a)
      return resp
    },
    showToast: (m, k) => toasts.push([m, k]),
    t,
    hsAuthToken: auth,
    card,
    renderProfileCardView: () => drawn.push(card.data.relationship.youFollow),
    _patchProfileCacheRel: () => {},
    safeSendMessage: () => {},
    hsLocalFollowMode: () => false,
  })
  return { follow: fn, toasts, asked, card, drawn }
}

describe('the copy', () => {
  test('is plain, lowercase and points at the real place to log in', () => {
    expect(t('mc_needs_account')).toBe(COPY)
  })
})

describe('a follow refused for want of a login', () => {
  test('401 -> one info toast with the plain words, button put back, no server text', async () => {
    const r = followRig({ ok: false, status: 401, error: 'Authentication required' }, false)
    await r.follow('p1', 'bob', false)
    expect(r.toasts).toEqual([[COPY, 'info']])
    expect(r.card.data.relationship.youFollow).toBe(false)
    expect(r.drawn).toEqual([true, false]) // flipped, then put back
  })

  test('any other refusal still says follow failed, in red', async () => {
    const r = followRig({ ok: false, status: 500, error: 'boom' })
    await r.follow('p1', 'bob', false)
    expect(r.toasts).toEqual([['follow failed: boom', 'error']])
  })
})

describe('the shared helpers', () => {
  const rig = (auth) => {
    const toasts = []
    const h = new Function('showToast', 't', 'hsAuthToken', `${HELPERS}\nreturn { hsSignedOutGate, hsNeedsAccount }`)(
      (m, k) => toasts.push([m, k]),
      t,
      auth,
    )
    return { ...h, toasts }
  }
  test('gate: known signed out toasts once and says stop', () => {
    const r = rig(false)
    expect(r.hsSignedOutGate()).toBe(true)
    expect(r.toasts).toEqual([[COPY, 'info']])
  })
  test('gate: signed in, or not read yet, lets the action through silently', () => {
    for (const a of ['token', null]) {
      const r = rig(a)
      expect(r.hsSignedOutGate()).toBe(false)
      expect(r.toasts).toEqual([])
    }
  })
  test('hsNeedsAccount only answers a 401', () => {
    const r = rig('token')
    expect(r.hsNeedsAccount({ ok: false, status: 500 })).toBe(false)
    expect(r.hsNeedsAccount(undefined)).toBe(false)
    expect(r.toasts).toEqual([])
    expect(r.hsNeedsAccount({ ok: false, status: 401 })).toBe(true)
    expect(r.toasts).toEqual([[COPY, 'info']])
  })
})

describe('the whisper follow button', () => {
  test('a 401 goes through the helper, not the raw follow-failed toast', () => {
    const w = read('whispers.js')
    const seg = carve(w, 'const resp = await apiFetch(`/api/follow/', 'retryWhisperSend(sendId)')
    expect(seg).toContain('hsNeedsAccount(resp)')
  })
})
