// dev only: every element the ext puts outside its panel, measured on a HOSTILE host page (build first; TAG=before|after bun scripts/render/host-leak.ts, output /tmp/claude-1000/leak)
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchWithExtension } from '../lib/chromium'
import { startMockIrc } from '../lib/mock-irc'
import { PLATFORMS, fixtureHtml } from './lib'

const OUT = process.env.OUT || '/tmp/claude-1000/leak'
const TAG = process.env.TAG || 'before'
const HOST = `body{font-family:"Times New Roman";font-size:22px} button,input,select,a{border-radius:12px;font-family:Georgia;color:hotpink;outline:auto} *:focus-visible{outline:3px solid blue;border-radius:8px}`
const SELS = (process.env.SELS || '').split(',').filter(Boolean)
const IDS = ['hs-vol-osd', 'hs-img-peek', 'hs-resize-ghost', 'hs-resize-overlay', 'hs-c-resize-handle', 'hs-c-resize-overlay', 'hs-c-resize-ghost', 'hs-hint-layer', 'hs-settings-tip', 'hs-feed-postlink-preview', 'hs-badge-tooltip', 'hs-emote-tooltip', 'hs-user-tooltip', 'hs-link-tooltip', 'hs-mc-tour-arrow', 'hs-mc-live-picker', 'hs-mc-ctx-menu', 'hs-mc-reply-stack', 'hs-mc-reply-stack-down', 'hs-chat-restore-pill', 'hs-yt-peek-bar', 'hs-pcard-floating', 'hs-perf-log', 'hs-vi-cheatsheet', 'hs-user-color-picker', 'hs-mc-msg-ctx', 'hs-mc-container']
const CLS = ['hs-notif-layer', 'hs-note-editor', 'hs-mc-ctx', 'hs-event-chip', 'hs-emote-strip', 'heatsync-hover-overlay', 'heatsync-emote-hover-preview', 'heatsync-floating-toast']
const IDS2 = ['heatsync-toast', 'heatsync-emote-tooltip', 'heatsync-cycle-tooltip', 'heatsync-emote-preview-singleton', 'heatsync-tab-preview', 'heatsync-native-back']
const irc = startMockIrc()!
const prof = mkdtempSync(join(tmpdir(), 'hs-ext-leak-'))
const c = await launchWithExtension(prof, ['--window-size=1900,1000', `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`, '--ignore-certificate-errors'], { viewport: { width: 1700, height: 900 } })
try {
  await c.route('https://heatsync.org/**', (r: any) => r.abort())
  await c.route(PLATFORMS[0].glob, (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body).replace('</head>', `<style>${HOST}</style></head>`) }))
  await c.addCookies([{ name: 'auth', value: 'harnesstoken0000', domain: 'heatsync.org', path: '/', secure: true }, { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true }, { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true }])
  let sw = c.serviceWorkers()[0]; if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
  const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  const s0 = await c.newPage(); await s0.goto(`chrome-extension://${id}/popup.html`); await s0.evaluate(async () => { /* @ts-ignore */ await chrome.storage.local.set({ hs_chat_width: 340, hs_tour_seen: true, heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] }, user_info: { username: 'probeuser' } }) }); await s0.close()
  const p = await c.newPage()
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#hs-mc-input'); await p.waitForTimeout(2500)
  const SCAN = `(() => {
    const mine = (e) => /^(hs-|heatsync)/.test(e.id) || [...e.classList].some((c) => /^(hs-|heatsync)/.test(c))
    const roots = [...document.body.children].filter((e) => mine(e) && e.id !== 'hs-mc-container')
    const out = []
    for (const r of roots) {
      const els = [r, ...r.querySelectorAll('*')]
      for (const e of els) {
        const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
        const foc = e.matches('button, a[href], input, select, textarea, [tabindex]')
        if (!own && !foc) continue
        const s = getComputedStyle(e)
        if (s.display === 'none' || s.visibility === 'hidden') continue
        const bad = []
        const fam = s.fontFamily.toLowerCase()
        if (!/monospace|mono/.test(fam)) bad.push('font:' + s.fontFamily.split(',')[0])
        if (parseFloat(s.fontSize) < 13) bad.push('size:' + s.fontSize)
        if (foc && parseFloat(s.borderTopLeftRadius) > 0) bad.push('radius:' + s.borderTopLeftRadius)
        if (foc && /105, 180/.test(s.color)) bad.push('hostcolor')
        if (foc) { e.focus(); const f = getComputedStyle(e); if (f.outlineStyle !== 'none' && /0, 0, 255/.test(f.outlineColor)) bad.push('hostfocus'); e.blur() }
        if (bad.length) out.push((r.id || r.className.toString().split(' ')[0]) + ' > ' + e.tagName.toLowerCase() + (e.className ? '.' + e.className.toString().split(' ')[0] : '') + ' ' + bad.join(' ') + ' "' + (e.textContent || '').trim().slice(0, 14) + '"')
      }
    }
    return [...new Set(out)]
  })()`
  const rows: string[] = []
  const clip = { x: 1700 - 60 - 340 - 60, y: 0, width: 440, height: 900 }
  const step = async (name: string, fn: () => Promise<void>) => {
    try { await fn(); await p.waitForTimeout(700) } catch (e) { console.log(`!! ${name}: ${String(e).slice(0, 120)}`); return }
    await p.screenshot({ path: `${OUT}/${TAG}-${name}.png` }).catch(() => {})
    const r = (await p.evaluate(SCAN)) as string[]
    for (const x of r) rows.push(`${name}\t${x}`)
    console.log(`${name}: ${r.length} leaks`)
  }
  const base = (i: string) => `@display-name=mockuser${i};color=#FF4500;user-id=${100 + i.length};id=${i}`
  const priv = (i: string, text: string) => irc.push(`${base(i)} :mockuser!x@x.tmi.twitch.tv PRIVMSG #probechan :${text}\r\n`)
  for (let i = 0; i < 6; i++) priv(`r${i}`, `line ${i} with a link https://example.com/${i} and words`)
  await p.waitForTimeout(1500)
  const esc = () => p.keyboard.press('Escape')
  await step('tab-menu', async () => { await p.evaluate(() => document.querySelector('.hs-mc-tab[data-tab="probechan"]')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 1400, clientY: 40, button: 2 }))) })
  await esc(); await p.mouse.click(10, 500)
  await step('row-menu', async () => { await p.click('#hs-mc-messages .hs-mc-msg:last-of-type .hs-mc-text', { button: 'right' }) })
  await esc()
  await step('user-tooltip', async () => { await p.hover('#hs-mc-messages .hs-mc-msg:last-of-type .hs-mc-user'); await p.waitForTimeout(900) })
  await step('link-tooltip', async () => { await p.hover('#hs-mc-messages .hs-mc-msg:last-of-type a'); await p.waitForTimeout(900) })
  await step('user-card', async () => { await p.click('#hs-mc-messages .hs-mc-msg:last-of-type .hs-mc-user'); await p.waitForTimeout(900) })
  await esc(); await p.mouse.click(10, 500)
  await step('row-hints', async () => { await p.click('#hs-mc-input'); await esc(); await p.keyboard.press('Alt+r'); await p.keyboard.press('f') })
  await esc(); await esc()
  await step('settings-tip', async () => { await p.evaluate(() => (document.querySelector('button.hs-mc-util-btn[title="settings"]') as HTMLElement).click()); await p.waitForTimeout(600); await p.hover('.hs-mc-setting-label'); await p.waitForTimeout(900) })
  await step('note-editor', async () => { await p.evaluate(() => (document.querySelector('.hs-mc-tab[data-tab="probechan"]') as HTMLElement).click()); await p.waitForTimeout(400); await p.click('#hs-mc-messages .hs-mc-msg:last-of-type .hs-mc-user', { button: 'right' }); await p.waitForTimeout(400); await p.evaluate(() => { const i = [...document.querySelectorAll('.hs-mc-ctx .hs-mc-em-item')].find((e) => /note/i.test(e.textContent || '')) as HTMLElement; i?.click() }) })
  await esc()
  await step('vi-cheatsheet', async () => { await p.keyboard.press('Shift+?') })
  await esc()
  await step('toast', async () => { await p.evaluate(() => (document.querySelector('.hs-mc-tab[data-tab="probechan"]') as HTMLElement).click()); irc.stop() ; await p.click('#hs-mc-input'); await p.keyboard.type('x'); await p.keyboard.press('Enter'); await p.waitForTimeout(1500) })
  // every name the creators use, as a bare root on the hostile page: font, size, radius of a bare button inside
  const names = await p.evaluate(([ids, cls, ids2]: any) => {
    const out: string[] = []
    const one = (kind: string, n: string) => { const d = document.createElement('div'); if (kind === 'id') d.id = n; else d.className = n; d.innerHTML = '<span>t</span><button>b</button>'; d.style.cssText = 'position:fixed;left:0;top:0'; document.body.appendChild(d); const a = getComputedStyle(d), b = getComputedStyle(d.querySelector('button')!); out.push(`${n}\t${a.fontFamily.split(',')[0]} ${a.fontSize}\tbutton ${b.fontFamily.split(',')[0]} r${b.borderTopLeftRadius}`); d.remove() }
    for (const n of ids) one('id', n); for (const n of cls) one('class', n); for (const n of ids2) one('id', n)
    return out
  }, [IDS, CLS, IDS2])
  writeFileSync(`${OUT}/${TAG}-names.txt`, names.join('\n'))
  console.log(names.filter((x) => !/monospace 1[3-9]|monospace [2-9]\d/.test(x) || !/button monospace r0px/.test(x)).join('\n'))
  writeFileSync(`${OUT}/${TAG}-real.txt`, rows.join('\n'))
  console.log(rows.join('\n'))
} finally { await c.close().catch(() => {}); irc.stop() }
process.exit(0)
