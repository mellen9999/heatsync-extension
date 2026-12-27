/**
 * A panel that is up, with the host's own chat hidden behind it, and no use (12-17: kick's page changed,
 * the panel was 340x0 under the bottom edge and kick's chat hidden: no chat for 11 hours, nothing noticed).
 * The guard in src/multichat/panel-guard.js, run as written: after 3s unusable it forgets every size read
 * from the host, looks again 2s later, and if the panel is still no use shows the host's chat and says so
 * once. Not in fullscreen, popout, hidden by choice, a window too small, a hidden tab, the host's chat showing.
 */
import { afterEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'panel-guard.js'), 'utf8')

let win
afterEach(() => win?.happyDOM.close())

/** the guard on a page: `o` sets the platform, dock, window and body classes; boxes are what the browser would give */
function page(o = {}) {
  win = new Window()
  const doc = win.document
  doc.body.className = o.body || ''
  doc.body.innerHTML = `<div id="hs-mc-container"></div>${o.html || ''}`
  const c = doc.getElementById('hs-mc-container')
  const [l, t, w, h] = o.box || [1260, 900, 340, 0]
  c.getBoundingClientRect = () => ({ left: l, top: t, width: w, height: h, right: l + w, bottom: t + h })
  if (o.display) c.style.display = o.display
  if (o.above) {
    // a collapsed column: the container's own display is fine, something above it is hidden
    const col = doc.createElement('div')
    col.style.display = o.above
    doc.body.insertBefore(col, c)
    col.appendChild(c)
  }
  if (o.cv) c.checkVisibility = o.cv
  if (o.hidden) Object.defineProperty(doc, 'hidden', { value: true })
  if (o.fullscreen) Object.defineProperty(doc, 'fullscreenElement', { value: doc.body })
  for (const v of ['--hs-kick-topnav-h', '--hs-kick-sidebar-w']) doc.documentElement.style.setProperty(v, '900px')
  const calls = { hidden: [], reports: [], diag: [], repush: [] }
  const api = new Function(
    'document',
    'window',
    'getComputedStyle',
    'chatPosition',
    'chatWidth',
    'chatHeight',
    'isKick',
    'hostPlatform',
    'setNativeChatHidden',
    'hsReportOnce',
    'hsDiag',
    'repushKickHostSizes',
    'repushTwitchHostSizes',
    'cleanup',
    `${SRC}\nreturn { panelUnusable, panelGuardStep, panelGuardTick, flags: () => ({ off: _hostMeasuredOff, back: _panelGaveBack }) }`,
  )(
    doc,
    { innerWidth: o.win?.[0] ?? 1600, innerHeight: o.win?.[1] ?? 900 },
    (e) => e.style,
    o.pos || 'right',
    o.chatW ?? 340,
    o.chatH ?? 315,
    (o.platform || 'kick') === 'kick',
    o.platform || 'kick',
    (v) => calls.hidden.push(v),
    (...a) => calls.reports.push(a),
    (...a) => calls.diag.push(a),
    () => calls.repush.push('kick'),
    () => calls.repush.push('twitch'),
    {},
  )
  const vars = () => [
    doc.documentElement.style.getPropertyValue('--hs-kick-topnav-h'),
    doc.documentElement.style.getPropertyValue('--hs-kick-sidebar-w'),
  ]
  return { ...api, calls, vars }
}
const KICK_HIDDEN = 'hs-kick-native-hidden'
const WIN = { w: 1600, h: 900 }
const RIGHT = { pos: 'right', w: 340, h: 315 }

test('the 12-17 box, 340 wide and 0 tall under the bottom edge, is no use', () => {
  const g = page()
  expect(g.panelUnusable({ left: 1260, top: 900, width: 340, height: 0 }, WIN, RIGHT)).toBe('off')
  // the nightly's window: the same box, 1280x720
  expect(g.panelUnusable({ left: 940, top: 720, width: 340, height: 0 }, { w: 1280, h: 720 }, RIGHT)).toBe('off')
})

test('a panel on screen but only a strip tall or wide is no use; one at its place is fine', () => {
  const g = page()
  expect(g.panelUnusable({ left: 1260, top: 80, width: 340, height: 60 }, WIN, RIGHT)).toBe('tiny')
  expect(g.panelUnusable({ left: 1560, top: 80, width: 40, height: 820 }, WIN, RIGHT)).toBe('tiny')
  expect(g.panelUnusable({ left: 1260, top: 80, width: 340, height: 820 }, WIN, RIGHT)).toBe('')
  // docked at the bottom it starts low by design, a third of the window tall
  expect(g.panelUnusable({ left: 0, top: 585, width: 1600, height: 315 }, WIN, { pos: 'bottom', w: 340, h: 315 })).toBe(
    '',
  )
  // docked at the right and starting in the lower half is not where it was put
  expect(g.panelUnusable({ left: 1260, top: 500, width: 340, height: 400 }, WIN, RIGHT)).toBe('low')
})

test('a panel the person dragged small is theirs: not judged against the floor', () => {
  const g = page()
  expect(g.panelUnusable({ left: 1520, top: 80, width: 80, height: 820 }, WIN, { pos: 'right', w: 80, h: 315 })).toBe(
    '',
  )
})

test('it waits 3s, forgets the host sizes, waits 2s more, then gives the host chat back, once', () => {
  const g = page({ body: KICK_HIDDEN })
  expect(g.vars()).toEqual(['900px', '900px'])
  g.panelGuardTick(1000)
  g.panelGuardTick(3999)
  expect(g.vars()).toEqual(['900px', '900px']) // 2.999s: nothing yet
  g.panelGuardTick(4000)
  expect(g.vars()).toEqual(['', '']) // 3s: the stylesheet's own fallbacks apply
  expect(g.flags()).toEqual({ off: true, back: false })
  expect(g.calls.hidden).toEqual([])
  g.panelGuardTick(5999) // not yet 2s after
  expect(g.calls.hidden).toEqual([])
  g.panelGuardTick(6000)
  expect(g.calls.hidden).toEqual([false])
  expect(g.flags().back).toBe(true)
  // one line, with the box and the dock
  expect(g.calls.reports).toHaveLength(1)
  const [key, msg] = g.calls.reports[0]
  expect(key).toBe('panel-guard:off')
  expect(msg).toContain('box=[1260,900,340,0]')
  expect(msg).toContain('dock=right 340x315')
  for (let t = 7000; t < 20000; t += 1000) g.panelGuardTick(t)
  expect(g.calls.hidden).toEqual([false])
  expect(g.calls.reports).toHaveLength(1)
})

/** the container's box, from now on */
const boxNow = (box) => {
  const [l, t, w, h] = box
  win.document.getElementById('hs-mc-container').getBoundingClientRect = () => ({
    left: l,
    top: t,
    width: w,
    height: h,
    right: l + w,
    bottom: t + h,
  })
}
const FINE = [1260, 80, 340, 820]
const BAD = [1260, 900, 340, 0]

test('a later bad spell goes the same way: 3s, forget the sizes, 2s more, then give back', () => {
  const g = page({ body: KICK_HIDDEN })
  g.panelGuardTick(1000)
  g.panelGuardTick(4000) // clear
  boxNow(FINE)
  g.panelGuardTick(5000)
  g.panelGuardTick(8000) // fine for 3s: the sizes are read again
  boxNow(BAD)
  g.panelGuardTick(600000)
  g.panelGuardTick(602999)
  expect(g.calls.hidden).toEqual([]) // 2.999s: nothing yet
  g.panelGuardTick(603000) // clear again
  expect(g.calls.hidden).toEqual([])
  g.panelGuardTick(604999)
  expect(g.calls.hidden).toEqual([])
  g.panelGuardTick(605000)
  expect(g.calls.hidden).toEqual([false])
  expect(g.calls.reports).toHaveLength(1)
})

test('after a heal the host sizes are read again; the guard does not flap forever', () => {
  const g = page({ body: KICK_HIDDEN })
  g.panelGuardTick(1000)
  g.panelGuardTick(4000)
  expect(g.flags().off).toBe(true)
  boxNow(FINE)
  g.panelGuardTick(5000)
  g.panelGuardTick(7999) // fine for 2.999s: not yet
  expect(g.flags().off).toBe(true)
  g.panelGuardTick(8000)
  expect(g.flags().off).toBe(false)
  expect(g.calls.repush).toEqual(['kick'])
  // the readers' sizes break it again: one more clear is allowed, and then the sizes stay forgotten
  boxNow(BAD)
  g.panelGuardTick(9000)
  g.panelGuardTick(12000) // clear
  expect(g.flags().off).toBe(true)
  boxNow(FINE)
  g.panelGuardTick(13000)
  g.panelGuardTick(20000)
  expect(g.flags().off).toBe(true)
  expect(g.calls.repush).toEqual(['kick'])
  expect(g.calls.hidden).toEqual([])
})

test('twitch re-reads its own sizes after a heal', () => {
  const g = page({ platform: 'twitch', html: '<div class="hs-native-hidden"></div>' })
  g.panelGuardTick(1000)
  g.panelGuardTick(4000)
  boxNow(FINE)
  g.panelGuardTick(5000)
  g.panelGuardTick(8000)
  expect(g.calls.repush).toEqual(['twitch'])
})

test('a look that judged nothing is not "fine": a hidden tab or fullscreen after a clear brings no restore', () => {
  for (const hide of [
    (d) => Object.defineProperty(d, 'hidden', { value: true }),
    (d) => Object.defineProperty(d, 'fullscreenElement', { value: d.body }),
    (d) => d.body.classList.remove(KICK_HIDDEN), // the host's own chat showing
  ]) {
    const g = page({ body: KICK_HIDDEN })
    g.panelGuardTick(1000)
    g.panelGuardTick(4000) // clear
    expect(g.flags().off).toBe(true)
    hide(win.document)
    for (let t = 5000; t <= 30000; t += 1000) g.panelGuardTick(t)
    expect(g.flags().off).toBe(true)
    expect(g.calls.repush).toEqual([])
  }
})

test('a heal that does not hold 3s (it breaks again) does not read the sizes again', () => {
  const g = page({ body: KICK_HIDDEN })
  g.panelGuardTick(1000)
  g.panelGuardTick(4000) // clear
  boxNow(FINE)
  g.panelGuardTick(5000)
  g.panelGuardTick(7000)
  boxNow(BAD)
  g.panelGuardTick(7500)
  boxNow(FINE)
  g.panelGuardTick(8000) // the 3s count starts over here
  g.panelGuardTick(10999)
  expect(g.calls.repush).toEqual([])
  g.panelGuardTick(11000)
  expect(g.calls.repush).toEqual(['kick'])
})

test('reading the sizes again measures the host again before it pushes (what was read while they were forgotten may be what broke it)', () => {
  const host = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
  const carve = (src, name) =>
    src.slice(src.indexOf(`function ${name}(`), src.indexOf('\n}\n', src.indexOf(`function ${name}(`)) + 3)
  const order = []
  new Function(
    'updateKickTopNavHeight',
    'syncKickSidebarVar',
    'document',
    `${carve(host('kick-host.js'), 'repushKickHostSizes')}\nlet _kickTopNavH = 77\nrepushKickHostSizes()`,
  )(
    () => order.push('measure'),
    () => order.push('sidebar'),
    { documentElement: { style: { setProperty: (k, v) => order.push(`${k}=${v}`) } } },
  )
  expect(order).toEqual(['measure', 'sidebar', '--hs-kick-topnav-h=77px'])
  const tw = []
  new Function(
    'updateTwitchSideNavWidth',
    'updateTwitchTopNavHeight',
    'document',
    `${carve(host('twitch-host.js'), 'repushTwitchHostSizes')}\nlet _twitchSideNavW = 240, _twitchTopNavH = 50\nrepushTwitchHostSizes()`,
  )(
    () => tw.push('side'),
    () => tw.push('top'),
    { documentElement: { style: { setProperty: (k, v) => tw.push(`${k}=${v}`) } } },
  )
  expect(tw).toEqual(['side', 'top', '--hs-twitch-sidenav-w=240px', '--hs-twitch-topnav-h=50px'])
})

test('a panel that comes back by itself is left alone', () => {
  const g = page({ body: KICK_HIDDEN })
  g.panelGuardTick(1000)
  g.panelGuardTick(2000)
  const doc = win.document
  doc.getElementById('hs-mc-container').getBoundingClientRect = () => ({
    left: 1260,
    top: 80,
    width: 340,
    height: 820,
    right: 1600,
    bottom: 900,
  })
  g.panelGuardTick(3000)
  g.panelGuardTick(4500) // the old 3s mark: it was fine at 3000
  g.panelGuardTick(9000)
  expect(g.calls.hidden).toEqual([])
  expect(g.calls.reports).toEqual([])
})

const never = (name, o) =>
  test(`not fired: ${name}`, () => {
    const g = page({ body: KICK_HIDDEN, ...o })
    for (let t = 1000; t <= 12000; t += 1000) g.panelGuardTick(t)
    expect(g.calls.hidden).toEqual([])
    expect(g.calls.reports).toEqual([])
    expect(g.flags()).toEqual({ off: false, back: false })
  })
never('chat hidden by the person', { body: `${KICK_HIDDEN} hs-chat-hidden` })
never('chat position hidden', { pos: 'hidden' })
never('fullscreen (class)', { body: `${KICK_HIDDEN} hs-fs` })
never('fullscreen (element)', { fullscreen: true })
never('popout window', { body: `${KICK_HIDDEN} hs-popout` })
never('a window smaller than two floors', { win: [280, 900] })
never('a hidden tab', { hidden: true })
never('the host chat showing (native not hidden)', { body: '' })
never('the panel hidden by a rule', { display: 'none', box: [0, 0, 0, 0] })
// a column folded away above the panel (twitch's collapsed right column) is "nothing to judge", not a broken panel
never('a hidden ancestor (no checkVisibility)', { above: 'none', box: [0, 0, 0, 0] })
never('a hidden ancestor (checkVisibility says so)', { cv: () => false, box: [0, 0, 0, 0] })

test('checkVisibility true and a bad box: still judged; a visible ancestor does not hide the panel', () => {
  const g = page({ body: KICK_HIDDEN, cv: () => true })
  for (let t = 1000; t <= 8000; t += 1000) g.panelGuardTick(t)
  expect(g.calls.hidden).toEqual([false])
  const h = page({ body: KICK_HIDDEN, above: 'block' })
  for (let t = 1000; t <= 8000; t += 1000) h.panelGuardTick(t)
  expect(h.calls.hidden).toEqual([false])
})

test('twitch and youtube: the same guard, each gives back its own chat', () => {
  const tw = page({ platform: 'twitch', html: '<div class="chat-shell hs-native-hidden"></div>' })
  for (let t = 1000; t <= 8000; t += 1000) tw.panelGuardTick(t)
  expect(tw.calls.hidden).toEqual([false])
  const yt = page({ platform: 'yt', body: 'hs-platform-yt' })
  for (let t = 1000; t <= 8000; t += 1000) yt.panelGuardTick(t)
  expect(yt.calls.hidden).toEqual([]) // youtube's chat comes back by a body class, not the setter
  expect(win.document.body.classList.contains('hs-panel-gave-back')).toBe(true)
  // youtube's chat is not ours to give back while it is showing anyway
  const off = page({ platform: 'yt', body: 'hs-platform-yt hs-offline' })
  for (let t = 1000; t <= 8000; t += 1000) off.panelGuardTick(t)
  expect(win.document.body.classList.contains('hs-panel-gave-back')).toBe(false)
})

test('wired: it starts with the page, and nothing hides the host chat again after it gave it back', () => {
  const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
  expect(read('main.js')).toContain('startPanelGuard()')
  expect(read('main-tabs.js')).toContain('if (hidden && _panelGaveBack) return')
  expect(readFileSync(join(import.meta.dir, '..', 'build.js'), 'utf8')).toContain("'panel-guard.js'")
  // youtube's hide rules let go of it (the frame, its list item, the chat container, the live-chat card)
  const css = read('styles/17-platform-position.css')
  expect(css.match(/:not\(\.hs-panel-gave-back\):has\(#hs-mc-container\)/g)).toHaveLength(4)
})
