// dev only: drives the text-bearing body-level roots for real and measures box, overflow and clipping (HOST=0 plain fixture, else hostile; TAG=before|after)
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchWithExtension } from '../lib/chromium'
import { startMockIrc } from '../lib/mock-irc'
import { PLATFORMS, fixtureHtml } from './lib'

const OUT = process.env.OUT || '/tmp/claude-1000/leak'
const TAG = process.env.TAG || 'before'
const HOST0 = `body{font-family:"Times New Roman";font-size:22px} button,input,select,a{border-radius:12px;font-family:Georgia;color:hotpink;outline:auto} *:focus-visible{outline:3px solid blue;border-radius:8px}`
const HOST = process.env.HOST === '0' ? '' : HOST0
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
  const M = `(() => {
    const mine = (e) => /^(hs-|heatsync)/.test(e.id) || [...e.classList].some((c) => /^(hs-|heatsync)/.test(c))
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight
    const out = []
    for (const r of [...document.body.children].filter((e) => mine(e) && e.id !== 'hs-mc-container')) {
      const b = r.getBoundingClientRect(); const cs = getComputedStyle(r)
      if (cs.display === 'none' || (b.width === 0 && b.height === 0)) continue
      const ov = []
      for (const e of [r, ...r.querySelectorAll('*')]) {
        const s = getComputedStyle(e)
        if (s.display === 'none' || s.display === 'inline') continue
        if (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) ov.push((e.className || e.tagName).toString().split(' ')[0] + ' ' + e.scrollWidth + 'x' + e.scrollHeight + ' in ' + e.clientWidth + 'x' + e.clientHeight + ' ov:' + s.overflowX + '/' + s.overflowY)
      }
      out.push((r.id || r.className.toString().split(' ')[0]) + ' ' + Math.round(b.width) + 'x' + Math.round(b.height) + ' @' + Math.round(b.left) + ',' + Math.round(b.top) + (b.right > vw + 1 || b.bottom > vh + 1 || b.left < -1 || b.top < -1 ? ' OUTSIDE' : '') + ' font:' + cs.fontFamily.split(',')[0].replace(/"/g, '') + ' ' + cs.fontSize + (ov.length ? ' OVER[' + ov.slice(0, 3).join('; ') + ']' : ''))
    }
    return out
  })()`
  const lines: string[] = []
  const step = async (name: string, fn: () => Promise<void>) => {
    try { await fn(); await p.waitForTimeout(800) } catch (e) { console.log(`!! ${name}: ${String(e).slice(0, 110)}`); return }
    await p.screenshot({ path: `${OUT}/${TAG}-${HOST ? 'host' : 'plain'}-${name}.png` }).catch(() => {})
    const r = (await p.evaluate(M)) as string[]
    for (const x of r) lines.push(`${name}\t${x}`)
    console.log(`${name}: ${r.length ? r.join(' | ') : '(none open)'}`)
  }
  const tag = (i: string, ex = '') => `@display-name=mockuser${i};color=#FF4500;user-id=${100 + i.length};id=${i}${ex}`
  const priv = (i: string, text: string, ex = '') => irc.push(`${tag(i, ex)} :mockuser!x@x.tmi.twitch.tv PRIVMSG #probechan :${text}\r\n`)
  for (let i = 0; i < 5; i++) priv(`r${i}`, `line ${i} with a link https://example.com/${i} and a words`)
  priv('rp', 'a reply to the first line', ';reply-parent-msg-id=r0;reply-parent-user-login=mockuser;reply-parent-display-name=mockuser;reply-parent-msg-body=line\\s0\\swith\\sa\\slink')
  await p.waitForTimeout(1800)
  const esc = () => p.keyboard.press('Escape')
  await step('reply-stack', async () => { await p.click('.hs-mc-reply-ctx') })
  await esc(); await p.mouse.click(10, 500)
  await step('user-card', async () => { await p.click('#hs-mc-messages .hs-mc-msg:nth-last-of-type(2) .hs-mc-user'); await p.waitForTimeout(1000) })
  await esc(); await p.mouse.click(10, 500)
  await step('user-tooltip', async () => { await p.hover('#hs-mc-messages .hs-mc-msg:nth-last-of-type(3) .hs-mc-user'); await p.waitForTimeout(1000) })
  await step('link-tooltip', async () => { await p.hover('#hs-mc-messages .hs-mc-msg:nth-last-of-type(3) a'); await p.waitForTimeout(1000) })
  await p.mouse.move(5, 5)
  await step('tab-menu', async () => { await p.evaluate(() => document.querySelector('.hs-mc-tab[data-tab="probechan"]')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 1400, clientY: 40, button: 2 }))) })
  await esc(); await p.mouse.click(10, 500)
  await step('row-menu', async () => { await p.click('#hs-mc-messages .hs-mc-msg:last-of-type .hs-mc-text', { button: 'right' }) })
  await esc()
  const sendSw = async (msg: any) => { const s = await c.newPage(); await s.goto(`chrome-extension://${id}/popup.html`); await s.evaluate(async (m: any) => { /* @ts-ignore */ const tabs = await chrome.tabs.query({ url: 'https://www.twitch.tv/*' }); /* @ts-ignore */ for (const t of tabs) await chrome.tabs.sendMessage(t.id, m) }, msg); await s.close() }
  await step('row-hints', async () => { await p.click('#hs-mc-input'); await esc(); await p.keyboard.press('Alt+r'); await p.keyboard.press('f') })
  await esc(); await esc()
  await step('stream-event', async () => { await sendSw({ type: 'stream_event', eventType: 'stream:online', channel: 'probechan', platform: 'twitch', game: 'Just Chatting', title: 'a title' }) })
  await step('emote-outage', async () => { await sendSw({ type: 'channel_emotes_update', platform: 'twitch', channelOwner: 'probechan', emotes: [], stale: ['7tv', 'bttv'] }) })
  await step('toast-error', async () => { irc.stop(); await p.click('#hs-mc-input'); await p.keyboard.type('a line that cannot go out'); await p.keyboard.press('Enter'); await p.waitForTimeout(3500) })
  await step('settings-tip', async () => { await p.evaluate(() => (document.querySelector('button.hs-mc-util-btn[title="settings"]') as HTMLElement).click()); await p.waitForTimeout(600); await p.hover('.hs-mc-setting-label'); await p.waitForTimeout(900) })
  await step('hidden-pill', async () => { await p.evaluate(() => { const b = [...document.querySelectorAll('.hs-mc-size-btn')].find((e) => /hidden/.test(e.textContent || '')) as HTMLElement; b?.click() }) })
  writeFileSync(`${OUT}/${TAG}-${HOST ? 'host' : 'plain'}-drive.txt`, lines.join('\n'))
} finally { await c.close().catch(() => {}); irc.stop() }
process.exit(0)
