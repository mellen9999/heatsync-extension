/**
 * "youtube: not live right now" is a dim gray row in the tab, no fill, the [Y] mark kept, said once: the desktop
 * app's look (net_events.rs YtStatus). A repeated not-live answer adds nothing; another status clears it.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { platformMarkHtml } from '../src/lib/palette.js'

const SOCIAL = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'social.js'), 'utf8')
const LEG = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'yt-leg-status.js'), 'utf8')
const EN = JSON.parse(readFileSync(join(import.meta.dir, '..', 'src', '_locales', 'en', 'messages.json'), 'utf8'))
const win = new Window()
const doc = win.document
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const at = LEG.indexOf('function ytNotLiveRow(')
const ytNotLiveRow = new Function(
  'document',
  'escapeHtml',
  'platformMarkHtml',
  'platformBadgesEnabled',
  'hostPlatform',
  'noticeStampHtml',
  'ytLegSince',
  `${LEG.slice(at, LEG.indexOf('\n}\n', at) + 3)}; return ytNotLiveRow`,
)(doc, escapeHtml, platformMarkHtml, true, 'twitch', () => '', new Map())

test("the copy is the desktop app's words, lowercase", () => {
  expect(EN.mc_social_yt_not_live.message).toBe('youtube: not live right now')
})

test('a not-live row reads [Y] then the words, in the dim gray token, with no fill', () => {
  const box = doc.createElement('div')
  const row = ytNotLiveRow(box, 'yt1', EN.mc_social_yt_not_live.message)
  expect(row.textContent).toBe('[Y]youtube: not live right now')
  expect(row.style.color).toBe('var(--hs-dim)')
  expect(row.style.background).toBe('')
  expect(row.style.backgroundColor).toBe('')
  expect(row.className).toBe('hs-mc-empty')
  expect(row.className).not.toMatch(/hs-fill|hs-filled/)
  expect(row.querySelector('.hs-mc-pb-yt')).not.toBeNull()
})

test('it shows once: a second not-live adds nothing, another status lets it come back', () => {
  const box = doc.createElement('div')
  const words = EN.mc_social_yt_not_live.message
  expect(ytNotLiveRow(box, 'yt1', words)).not.toBeNull()
  expect(ytNotLiveRow(box, 'yt1', words)).toBeNull()
  expect(ytNotLiveRow(box, 'yt1', words)).toBeNull()
  expect(box.querySelectorAll('[data-hs-yt-state="not-live"]').length).toBe(1)
  box.querySelector('[data-hs-yt-status]').remove() // connected / ended clears the row
  expect(ytNotLiveRow(box, 'yt1', words)).not.toBeNull()
})

test('it takes the place of an older yt-status row, and the answer is wired to it', () => {
  const box = doc.createElement('div')
  const old = doc.createElement('div')
  old.className = 'hs-mc-empty'
  old.dataset.hsYtStatus = '1'
  old.textContent = 'youtube: relay is full, retrying later'
  box.appendChild(old)
  ytNotLiveRow(box, 'yt1', 'youtube: not live right now')
  expect(box.querySelectorAll('[data-hs-yt-status]').length).toBe(1)
  expect(box.textContent).not.toContain('relay is full')
  expect(SOCIAL).toContain("if (msg.status === 'not-live') {")
  expect(SOCIAL).toContain('ytNotLiveShow(msgsEl, targetChannelId)')
})

// the row's words and when it is said, run from the source: the tab's handle after the words, and again for every pane
// the tab is drawn in while the answer stands (restore included), once in each
function rig(urls, status) {
  const grab = (name) => {
    const a = LEG.indexOf(`function ${name}(`)
    return LEG.slice(a, LEG.indexOf('\n}\n', a) + 3)
  }
  const ytLegStatus = new Map(status)
  const fn = new Function(
    'document',
    'escapeHtml',
    'ytSubscribedUrls',
    'ytLegStatus',
    't',
    'platformMarkHtml',
    'platformBadgesEnabled',
    'hostPlatform',
    'trimChildren',
    'noticeStampHtml',
    'ytLegSince',
    `${grab('ytNotLiveRow')}${grab('ytNotLiveShow')}; return { ytNotLiveShow }`,
  )(
    doc,
    escapeHtml,
    new Map(urls),
    ytLegStatus,
    (k) => EN[k].message,
    (p) => `[${p[0].toUpperCase()}]`,
    true,
    'twitch',
    () => {},
    () => '',
    new Map(),
  )
  return fn
}

test("the words carry the tab's handle, from a url or a bare handle; none when it names none", () => {
  const r = rig(
    [
      ['a', 'https://www.youtube.com/@kripparrian/live'],
      ['b', '@Other.Chan'],
      ['c', 'https://www.youtube.com/watch?v=abcdefghijk'],
    ],
    ['a', 'b', 'c', 'nope'].map((id) => [id, 'not-live']),
  )
  const said = (id) => {
    const pane = doc.createElement('div')
    r.ytNotLiveShow(pane, id)
    return pane.textContent
  }
  expect(said('a')).toBe('[Y]youtube: not live right now (@kripparrian)')
  expect(said('b')).toBe('[Y]youtube: not live right now (@Other.Chan)')
  expect(said('c')).toBe('[Y]youtube: not live right now')
  expect(said('nope')).toBe('[Y]youtube: not live right now')
})

test('a pane drawn for a tab whose answer is not-live gets the row once; another answer, or no answer, adds none', () => {
  const r = rig(
    [['a', 'https://www.youtube.com/@kripparrian/live']],
    [
      ['a', 'not-live'],
      ['b', 'connected'],
      ['c', 'ended'],
    ],
  )
  const pane = doc.createElement('div')
  r.ytNotLiveShow(pane, 'a')
  r.ytNotLiveShow(pane, 'a')
  expect(pane.querySelectorAll('[data-hs-yt-state="not-live"]').length).toBe(1)
  expect(pane.textContent).toBe('[Y]youtube: not live right now (@kripparrian)')
  for (const id of ['b', 'c', 'never-asked']) {
    const other = doc.createElement('div')
    r.ytNotLiveShow(other, id)
    expect(other.children.length, id).toBe(0)
  }
  // the next pane the tab is drawn in (a restore, a switch back) says it again
  const again = doc.createElement('div')
  r.ytNotLiveShow(again, 'a')
  expect(again.querySelectorAll('[data-hs-yt-state="not-live"]').length).toBe(1)
})

test('every draw of a tab ends on that check: the diff path, the restored path and the empty tab', () => {
  const LIVE = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-live.js'), 'utf8')
  expect(LIVE.split('ytNotLiveShow(msgsEl, id)').length - 1).toBe(3)
})

// where it sits: a row of the message list, left aligned like a chat line, never a centered or pinned notice; it
// scrolls up with the messages that come after it
test('the row is left aligned, a plain row of the message list that scrolls up with new messages', () => {
  const CSS = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles', '09-tooltips-menus.css'), 'utf8')
  const rule = /\.hs-mc-empty\[data-hs-yt-status\]\s*\{([^}]*)\}/.exec(CSS)?.[1] ?? ''
  expect(rule).toContain('text-align: left')
  expect(rule).not.toMatch(/center|sticky|fixed|absolute|position/)
  const box = doc.createElement('div')
  box.id = 'hs-mc-messages'
  const row = ytNotLiveRow(box, 'yt1', 'youtube: not live right now')
  expect(row.dataset.hsYtStatus).toBe('1') // the attribute the left rule keys on
  expect(row.parentElement).toBe(box)
  expect(row.style.position).toBe('')
  for (let i = 0; i < 3; i++) {
    const m = doc.createElement('div')
    m.className = 'hs-mc-msg'
    box.appendChild(m)
  }
  // new messages land after the row: it moves up the list as they come
  expect(box.firstElementChild).toBe(row)
  expect(row.nextElementSibling?.className).toBe('hs-mc-msg')
})
