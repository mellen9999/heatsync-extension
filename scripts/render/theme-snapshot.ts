// theme snapshot: the built chrome ext in a real chromium on a mock twitch page, then every colour the chrome
// paints (color, background, borders, outline, shadows, caret) of every hs- element, in a handful of states,
// written as JSON. dev only, not shipped. It is the proof a colour sweep is a visual no-op: run it on the build
// before the change and on the build after, then diff the two files. A theme code in THEME is worn first, so the
// same script also takes the per-preset screenshots.
//
//   bun run build.js chrome --no-test && OUT=/tmp/x/after.json bun scripts/render/theme-snapshot.ts
//   env: OUT (json path)  SHOTS (dir for png per state)  THEME (a theme code, stored as the account's setting first)  W (panel width, 340)
//        EDIT_BG (a hex typed into the background swatch before the screenshots, to see the clamp note + live recolour)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { launchWithExtension } from '../lib/chromium'
import { startMockIrc } from '../lib/mock-irc'
import { PLATFORMS, fixtureHtml, until } from './lib'
import { mkTmp } from '../lib/tmp'

const OUT = process.env.OUT || '/tmp/claude-1000/theme-snapshot.json'
const SHOTS = process.env.SHOTS || ''
const THEME = process.env.THEME || ''
const W = Number(process.env.W || 340)
const EDIT_BG = process.env.EDIT_BG || ''
const irc = startMockIrc()!
const prof = mkTmp('hs-ext-theme-')
const c = await launchWithExtension(
  prof,
  ['--window-size=1900,1000', `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`, '--ignore-certificate-errors', '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests'],
  { viewport: { width: 1700, height: 900 } },
)

// one pass over the page: a key per element (its structural path) and the colours it paints
const SNAP = `(() => {
  const PROPS = ['color','backgroundColor','borderTopColor','borderRightColor','borderBottomColor','borderLeftColor','outlineColor','boxShadow','caretColor','textDecorationColor','fill','stroke']
  const out = {}
  const path = (el) => {
    const parts = []
    for (let e = el; e && e.nodeType === 1 && e !== document.documentElement; e = e.parentElement) {
      const sib = e.parentElement ? [...e.parentElement.children].indexOf(e) : 0
      parts.unshift(e.tagName === 'BODY' ? 'body' : e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + ':' + sib)
    }
    return parts.join('>')
  }
  const roots = [...document.querySelectorAll('[id^="hs-"], [class*="hs-"], [class*="heatsync"], [id*="heatsync"]')]
  const all = new Set()
  for (const r of roots) { all.add(r); for (const d of r.querySelectorAll('*')) all.add(d) }
  for (const el of all) {
    const cs = getComputedStyle(el)
    if (cs.display === 'none') continue
    const rec = {}
    for (const p of PROPS) {
      let v = cs[p]
      if (p.startsWith('border') && (cs[p.replace('Color', 'Style')] === 'none' || parseFloat(cs[p.replace('Color', 'Width')]) === 0)) continue
      if (p === 'outlineColor' && cs.outlineStyle === 'none') continue
      if (p === 'boxShadow' && v === 'none') continue
      rec[p] = v
    }
    rec.cls = [...el.classList].join('.')
    out[path(el)] = rec
  }
  return out
})()`

const states: Record<string, any> = {}
try {
  for (const h of ['https://heatsync.org/**', 'https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.betterttv.net/**', 'https://cdn.7tv.app/**'])
    await c.route(h, (r: any) => r.abort())
  await c.route(PLATFORMS[0].glob, (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }))
  await c.addCookies([
    { name: 'auth', value: 'harnesstoken0000', domain: 'heatsync.org', path: '/', secure: true },
    { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
    { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
  ])
  let sw = c.serviceWorkers()[0]
  if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
  const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  const store = async (o: any) => {
    const s = await c.newPage()
    await s.goto(`chrome-extension://${id}/popup.html`)
    await s.evaluate(async (x: any) => {
      // @ts-ignore
      await chrome.storage.local.set(x)
    }, o)
    await s.close()
  }
  await store({
    heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }, { id: 'b', twitch: 'shortone', kick: '', youtube: '' }] },
    user_info: { username: 'probeuser' },
    hs_chat_width: W,
    hs_tour_seen: true,
  })
  if (THEME) {
    const s = await c.newPage()
    await s.goto(`chrome-extension://${id}/popup.html`)
    await s.evaluate(async (code: string) => {
      // @ts-ignore
      const cur = (await chrome.storage.sync.get('ui_settings')).ui_settings || {}
      // @ts-ignore
      await chrome.storage.sync.set({ ui_settings: { ...cur, theme: code } })
    }, THEME)
    await s.close()
  }
  const p = await c.newPage()
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
  await p.waitForSelector('#hs-mc-input')
  await p.waitForTimeout(2500)
  await until(p, () => irc.frames.some((f: string) => f.startsWith('PASS oauth:')), 15000).catch(() => false)

  const base = (id: string, extra = '') => `@display-name=mockuser${id};color=#FF4500;user-id=${100 + id.length};id=${id}${extra ? `;${extra}` : ''}`
  const priv = (id: string, text: string, extra = '', nick = 'mockuser') => irc.push(`${base(id, extra)} :${nick}!x@x.tmi.twitch.tv PRIVMSG #probechan :${text}\r\n`)
  const note = (id: string, msgid: string, text: string, extra = '') =>
    irc.push(`@display-name=mockuser;color=#00FF00;user-id=7;id=${id};msg-id=${msgid};system-msg=mockuser\\sdid\\sa\\sthing${extra ? `;${extra}` : ''} :tmi.twitch.tv USERNOTICE #probechan${text ? ` :${text}` : ''}\r\n`)
  priv('p1', 'a plain line of chat with a few words in it')
  priv('p2', 'second plain line to make zebra stripes visible here')
  priv('rp', 'a reply to the line above', 'reply-parent-msg-id=p1;reply-parent-user-login=mockuser;reply-parent-display-name=mockuser;reply-parent-msg-body=a\\splain\\sline', 'replier')
  priv('mn', '@probeuser a line that mentions you directly')
  priv('me', '\u0001ACTION does a thing with an action line\u0001')
  priv('bl', 'a blue name line', 'color=#0000FF')
  note('sb', 'sub', 'a resub message from the mock user', 'msg-param-cumulative-months=6;msg-param-sub-plan=1000')
  note('rd', 'raid', '', 'msg-param-viewerCount=42;msg-param-displayName=MockRaider')
  note('an', 'announcement', 'an announcement line with some words in it', 'msg-param-color=PURPLE')
  priv('fm', 'hello this is my very first message here', 'first-msg=1')
  priv('dl', 'this line gets deleted by a moderator soon')
  await p.waitForTimeout(1500)
  irc.push('@login=mockuser;target-msg-id=dl :tmi.twitch.tv CLEARMSG #probechan :this line gets deleted by a moderator soon\r\n')
  await p.waitForTimeout(2500)

  const take = async (name: string) => {
    await p.waitForTimeout(500)
    states[name] = await p.evaluate(SNAP)
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true })
      await p.screenshot({ path: `${SHOTS}/${name}.png`, clip: { x: 1700 - 60 - Math.max(W, 300) - 60, y: 0, width: Math.max(W, 300) + 100, height: 900 } })
    }
  }
  const click = (sel: string) => p.evaluate((s: string) => (document.querySelector(s) as HTMLElement | null)?.click(), sel)
  await take('rows')
  await click('button.hs-mc-util-btn[title="settings"]')
  await p.waitForTimeout(700)
  await take('settings')
  await p.evaluate(() => document.querySelector('[data-set-row="theme"]')?.scrollIntoView({ block: 'start' }))
  await take('theme-row')
  if (EDIT_BG) {
    await p.evaluate((v: string) => {
      const i = document.querySelector('[data-th-slot="bg"]') as HTMLInputElement
      i.value = v
      i.dispatchEvent(new Event('change', { bubbles: true }))
    }, EDIT_BG)
    await p.waitForTimeout(600)
    await p.evaluate(() => document.querySelector('[data-set-row="theme"]')?.scrollIntoView({ block: 'start' }))
    await take('theme-edited')
    console.log('mirror:', await p.evaluate(() => localStorage.getItem('hs_theme_vars')))
    console.log('html:', await p.evaluate(() => document.documentElement.getAttribute('style')))
  }
  // each settings sub-tab, so every control the panel draws is in the snapshot
  const subs: string[] = await p.evaluate(() => [...document.querySelectorAll('.hs-mc-set-subtab')].map((e: any) => e.dataset.sub || e.textContent))
  for (let i = 0; i < subs.length; i++) {
    await p.evaluate((n: number) => (document.querySelectorAll('.hs-mc-set-subtab')[n] as HTMLElement)?.click(), i)
    await p.waitForTimeout(300)
    await take(`settings-${i}`)
  }
  await click('button.hs-mc-util-btn[title="settings"]')
  await p.waitForTimeout(300)
  await click('#hs-mc-emote-btn')
  await p.waitForTimeout(600)
  await take('picker')
  await p.keyboard.press('Escape')
  await p.evaluate(() => (document.querySelector('.hs-mc-tab[data-tab="probechan"]') as HTMLElement | null)?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 1500, clientY: 40 })))
  await p.waitForTimeout(400)
  await take('tab-menu')
  await p.keyboard.press('Escape')
  await p.evaluate(() => (document.querySelector('.hs-mc-msg .hs-mc-msg-menu, .hs-mc-msg') as HTMLElement | null)?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 1500, clientY: 300 })))
  await p.waitForTimeout(400)
  await take('row-menu')
  await p.keyboard.press('Escape')

  // the extension's own pages
  for (const page of ['popup.html', 'welcome.html']) {
    const e = await c.newPage()
    await e.setViewportSize({ width: 360, height: 700 })
    await e.goto(`chrome-extension://${id}/${page}`, { waitUntil: 'load' })
    await e.waitForTimeout(500)
    states[page] = await e.evaluate(
      `(() => { const out = {}; for (const el of document.body.querySelectorAll('*')) { const cs = getComputedStyle(el); if (cs.display === 'none') continue; const k = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + '.' + [...el.classList].join('.') + ':' + [...el.parentElement.children].indexOf(el) + '@' + (el.parentElement.tagName); out[k + '/' + Object.keys(out).length] = { color: cs.color, bg: cs.backgroundColor, bt: cs.borderTopColor, bb: cs.borderBottomColor, bl: cs.borderLeftColor, br: cs.borderRightColor } } out['body'] = { bg: getComputedStyle(document.body).backgroundColor }; out['html'] = { bg: getComputedStyle(document.documentElement).backgroundColor }; return out })()`,
    )
    if (SHOTS) await e.screenshot({ path: `${SHOTS}/${page}.png` })
    await e.close()
  }
  mkdirSync(dirname(OUT), { recursive: true })
  writeFileSync(OUT, JSON.stringify(states, null, 1))
  console.log(`wrote ${OUT}: ${Object.entries(states).map(([k, v]) => `${k}=${Object.keys(v).length}`).join(' ')}`)
} finally {
  await c.close().catch(() => {})
  irc.stop?.()
  process.exit(0)
}
