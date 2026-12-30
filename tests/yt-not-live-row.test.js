/**
 * "youtube: not live right now" is a dim gray row in the tab, no fill, the [Y] mark kept, said once: the desktop
 * app's look (net_events.rs YtStatus). A repeated not-live answer adds nothing; another status clears it.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { platformMarkHtml } from '../src/lib/palette.js'
import { ytSlotUrl } from '../src/lib/utils.js'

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
  'ytMarkRef',
  `${LEG.slice(at, LEG.indexOf('\n}\n', at) + 3)}; return ytNotLiveRow`,
)(
  doc,
  escapeHtml,
  platformMarkHtml,
  true,
  'twitch',
  () => '',
  new Map(),
  () => null,
)

test("the copy is the desktop app's words, lowercase", () => {
  expect(EN.mc_social_yt_not_live.message).toBe('youtube: not live right now')
})

test('a not-live row reads [Y] then the words, in the dim gray token, with no fill', () => {
  const box = doc.createElement('div')
  const row = ytNotLiveRow(box, 'yt1', EN.mc_social_yt_not_live.message)
  expect(row.textContent).toBe('[Y]youtube: not live right now') // no video id to link to: the letter, as ever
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
  const ytNotLiveAt = new Map()
  const since = new Map()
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
    'ytNotLiveAt',
    'ytSlotUrl',
    'ytMarkRef',
    `const YT_NOT_LIVE_ROW = '.hs-mc-empty[data-hs-yt-state="not-live"]'; ${grab('ytLineKeyFrom')}${grab('ytNotLiveNote')}${grab('ytNotLiveBefore')}${grab('ytNotLiveRow')}${grab('ytNotLiveShow')}; return { ytNotLiveShow, ytNotLiveNote }`,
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
    (ts) => `<i data-t="${ts}"></i>`,
    since,
    ytNotLiveAt,
    ytSlotUrl,
    () => null,
  )
  return Object.assign(fn, { ytNotLiveAt, since })
}

test("the words carry the tab's handle, from a url or a bare handle; none when it names none", () => {
  const r = rig(
    [
      ['a', 'https://www.youtube.com/@kripparrian/live'],
      ['b', '@Other.Chan'],
      ['c', 'https://www.youtube.com/watch?v=abcdefghijk'],
      ['d', 'kripparrian'],
      ['e', 'UCabcdefghijklmnopqrstuv'],
    ],
    ['a', 'b', 'c', 'd', 'e', 'nope'].map((id) => [id, 'not-live']),
  )
  const said = (id) => {
    const pane = doc.createElement('div')
    r.ytNotLiveShow(pane, id)
    return pane.textContent
  }
  expect(said('a')).toBe('[Y]youtube: not live right now (@kripparrian)')
  expect(said('b')).toBe('[Y]youtube: not live right now (@Other.Chan)')
  expect(said('c')).toBe('[Y]youtube: not live right now')
  // a saved slot with no @ (what the edit panel keeps) names its handle too: desktop + tui say it for every tab
  expect(said('d')).toBe('[Y]youtube: not live right now (@kripparrian)')
  expect(said('e')).toBe('[Y]youtube: not live right now')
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
  expect(LIVE.split('ytNotLiveShow(msgsEl, id)').length - 1).toBe(1) // the empty tab: no lines, nothing clipped
  expect(LIVE.split('ytNotLiveShow(msgsEl, id, _clipped)').length - 1).toBe(2) // the diff and restored paths say what the draw left out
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

// 12-29 mellen: "the not-live line is not going up in chat like a normal message". Three things put it back at the bottom:
// the render's sweep detached it to pin it again at the end, the first line appended took it for the empty-list
// placeholder when it was the first child, and a row trimmed off the top was said again under the lines.
const LIVE_SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-live.js'), 'utf8')
const MESSAGES_SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-messages.js'), 'utf8')

test('a render keeps the not-live row where it is; any other yt-status pin of the tab is pinned again at the end', () => {
  const a = LIVE_SRC.indexOf('function sweepPaneRows(')
  const sweep = new Function(
    'removeRow',
    '_msgKeyIndex',
    `${LIVE_SRC.slice(a, LIVE_SRC.indexOf('\n}\n', a) + 3)}; return sweepPaneRows`,
  )((el) => el.remove(), new Set())
  const box = doc.createElement('div')
  const row = (state) => {
    const el = doc.createElement('div')
    el.className = 'hs-mc-empty'
    el.dataset.hsYtStatus = '1'
    el.dataset.hsYtStatusTab = 't1'
    if (state) el.dataset.hsYtState = state
    return el
  }
  const msg = (k) => {
    const el = doc.createElement('div')
    el.className = 'hs-mc-msg'
    el.dataset.msgKey = k
    return el
  }
  const notLive = row('not-live')
  const notice = row('')
  for (const el of [msg('a'), notLive, msg('b'), notice]) box.appendChild(el)
  const detached = []
  const out = sweep(box, 't1', new Set(['a', 'b']), new Map(), detached)
  expect(out.kept).toBe(1)
  expect(detached).toEqual([notice])
  expect([...box.children].map((c) => c.dataset.msgKey ?? 'row')).toEqual(['a', 'row', 'b'])
  expect(box.children[1]).toBe(notLive)
})

test('the first line appended, and a line we sent, leave the not-live row in the list', () => {
  expect(MESSAGES_SRC).toContain(
    "if (first?.classList.contains('hs-mc-empty') && !first.hasAttribute('data-hs-yt-state')) first.remove()",
  )
  expect(MESSAGES_SRC).toContain("msgsEl.querySelector('.hs-mc-empty:not([data-hs-yt-state])')?.remove()")
})

const line = (k) => {
  const el = doc.createElement('div')
  el.className = 'hs-mc-msg'
  el.dataset.msgKey = k
  return el
}
const paneOf = (...keys) => {
  const pane = doc.createElement('div')
  for (const k of keys) pane.appendChild(line(k))
  return pane
}
const order = (pane) => [...pane.children].map((c) => c.dataset.msgKey ?? 'ROW').join(' ')

test('the row keeps the spot it was said in: a pane drawn again puts it between the lines it came between', () => {
  const r = rig([['a', '@kripparrian']], [['a', 'not-live']])
  const pane = paneOf('m1', 'm2')
  r.ytNotLiveShow(pane, 'a')
  pane.appendChild(line('m3'))
  pane.appendChild(line('m4'))
  expect(order(pane)).toBe('m1 m2 ROW m3 m4')
  // a switch away and back, a restore: the pane is drawn from the buffer, the row is not in it
  const again = paneOf('m1', 'm2', 'm3', 'm4', 'm5')
  r.ytNotLiveShow(again, 'a')
  expect(order(again)).toBe('m1 m2 ROW m3 m4 m5')
  r.ytNotLiveShow(again, 'a') // and a draw with the row standing adds nothing
  expect(again.querySelectorAll('[data-hs-yt-state]').length).toBe(1)
})

test('a row said above every line goes over the first line that came after it, and goes with it when that line is cut', () => {
  const r = rig([['a', '@kripparrian']], [['a', 'not-live']])
  const pane = doc.createElement('div')
  r.ytNotLiveShow(pane, 'a')
  pane.appendChild(line('m1'))
  pane.appendChild(line('m2'))
  r.ytNotLiveShow(pane, 'a') // a draw the row survives notes the line under it
  const again = paneOf('m1', 'm2', 'm3')
  r.ytNotLiveShow(again, 'a')
  expect(order(again)).toBe('ROW m1 m2 m3')
  const cut = paneOf('m2', 'm3') // m1 went off the top, and the row with it
  r.ytNotLiveShow(cut, 'a')
  expect(order(cut)).toBe('m2 m3')
})

test('a row whose line went off the top is gone with it, not said again; another answer says it anew at the end', () => {
  const r = rig([['a', '@kripparrian']], [['a', 'not-live']])
  r.ytNotLiveShow(paneOf('m1', 'm2'), 'a')
  const later = paneOf('m3', 'm4') // the pane keeps the last lines: m2 is cut
  r.ytNotLiveShow(later, 'a')
  expect(order(later)).toBe('m3 m4')
  r.ytNotLiveAt.delete('a') // youtube said another word, and not-live again
  r.ytNotLiveShow(later, 'a')
  expect(order(later)).toBe('m3 m4 ROW')
})

test('a draw that holds only the newest lines leaves out a row that stood alone, and a later whole draw brings it', () => {
  const r = rig([['a', '@kripparrian']], [['a', 'not-live']])
  r.ytNotLiveShow(doc.createElement('div'), 'a')
  const newest = paneOf('m400', 'm401')
  r.ytNotLiveShow(newest, 'a', true)
  expect(order(newest)).toBe('m400 m401')
  const whole = paneOf('m1', 'm2')
  r.ytNotLiveShow(whole, 'a', false)
  expect(order(whole)).toBe('ROW m1 m2')
})

test('a row first drawn at the end of a list wears the time it lands, not an older time the answer came unseen', () => {
  const r = rig([['a', '@x']], [['a', 'not-live']])
  r.since.set('a', 1000)
  const pane = doc.createElement('div')
  const before = Date.now()
  r.ytNotLiveShow(pane, 'a')
  const stamp = Number(pane.querySelector('i').dataset.t)
  expect(stamp).toBeGreaterThanOrEqual(before)
  // drawn again with the answer standing: the same row, its time kept
  r.since.set('a', 5)
  r.ytNotLiveShow(pane, 'a')
  expect(Number(pane.querySelector('i').dataset.t)).toBe(stamp)
})
