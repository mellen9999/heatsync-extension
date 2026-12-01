// visual sweep: the built chrome ext in a real chromium, mock irc + mock names only, a style scan (off-palette
// colour, radius, gradient, shadow, font <13, text past the panel) after every state, shots to OUT.
// dev only, not shipped. run (build first: bun run build.js chrome --no-test):
//   nice -n 19 bun scripts/render/visual-sweep.ts                 rows + composer + card + settings (default)
//   PH2=1 ...  picker tabs, reply bar, hover   PH3=1 ...  hover audit of every clickable
//   PH5=1 ...  whisper rows (seeded timeline)   PH6=1 ...  row height + text x per frame while emotes load (DELAY=ms slows the cdn)
//   PH4=1 ...  tab edit panel, whispers, pin bar, picker empty, settings in 400px steps (events dispatched, no pointer)
// env: W=panel width (340)  DPR=device scale (1)  TAG=shot prefix  OUT=shot dir (/tmp/claude-1000/vs)
// needs /tmp/claude-1000/fx/{anim,static}_{32x32,38x32,128x32}.webp for the animated emote fixtures
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchWithExtension } from '../lib/chromium'
import { startMockIrc } from '../lib/mock-irc'
import { PLATFORMS, fixtureHtml, until } from './lib'

const OUT = process.env.OUT || '/tmp/claude-1000/vs'
const TAG = process.env.TAG || 'before'
const FX = '/tmp/claude-1000/fx'
const WIDTHS = (process.env.WIDTHS || '700,1100,1700').split(',').map(Number)
const SHAPE: Record<string, string> = { FX32: '32x32', FX38: '38x32', FX128: '128x32' }
const IDS: Record<string, string> = { kekA: 'FX32', kekB: 'FX38', kekC: 'FX128', kekZ: 'FX32' }
const irc = startMockIrc()!
const prof = mkdtempSync(join(tmpdir(), 'hs-ext-vs-'))
const c = await launchWithExtension(prof, ['--window-size=1900,1000', `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`, '--ignore-certificate-errors', '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests'], { viewport: { width: 1700, height: 900 }, deviceScaleFactor: Number(process.env.DPR || 1) })
const log = (s: string) => console.log(s)
try {
  for (const h of ['https://heatsync.org/**', 'https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.betterttv.net/**']) await c.route(h, (r: any) => r.abort())
  await c.route('https://cdn.7tv.app/emote/**', (r: any) => {
    const u = r.request().url(); const shape = SHAPE[u.split('/')[4]]
    if (!shape) return r.fulfill({ status: 404, body: '' })
    void (async () => { if (process.env.DELAY) await new Promise((ok) => setTimeout(ok, Number(process.env.DELAY))); r.fulfill({ status: 200, contentType: 'image/webp', headers: { 'access-control-allow-origin': '*' }, body: readFileSync(`${FX}/${/_static/.test(u) ? 'static' : 'anim'}_${shape}.webp`) }) })() 
  })
  if (process.env.PROBE) c.on('request', (rq: any) => { if (/cdn\.7tv/.test(rq.url())) log('REQ ' + rq.url()) })
  await c.route(PLATFORMS[0].glob, (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }))
  await c.addCookies([{ name: 'auth', value: 'harnesstoken0000', domain: 'heatsync.org', path: '/', secure: true }, { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true }, { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true }])
  let sw = c.serviceWorkers()[0]; if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
  const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  const store = async (o: any) => { const s = await c.newPage(); await s.goto(`chrome-extension://${id}/popup.html`); await s.evaluate(async (x: any) => { /* @ts-ignore */ await chrome.storage.local.set(x) }, o); await s.close() }
  const url = (n: string) => `https://cdn.7tv.app/emote/${IDS[n]}/2x.webp`
  const names = Object.keys(IDS)
  await store({
    heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }, { id: 'a', twitch: 'longchannelnamethatgoesonandon', kick: '', youtube: '' }, { id: 'b', twitch: 'shortone', kick: '', youtube: '' }, { id: 'c', twitch: 'thirdchan', kick: '', youtube: '' }, { id: 'd', twitch: 'fourthchannel', kick: '', youtube: '' }] },
    user_info: { username: 'probeuser' },
    emote_inventory: names.map((name) => ({ name, url: url(name), source: '7tv', zero_width: name === 'kekZ' })),
    global_emotes: names.map((name) => ({ name, url: url(name), source: '7tv', animated: true, zeroWidth: name === 'kekZ' })),
  })
  const p = await c.newPage()
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#hs-mc-input'); await p.waitForTimeout(2500)
  await until(p, () => irc.frames.some((f: string) => f.startsWith('PASS oauth:')), 15000).catch(() => false)

  const SCAN = `(() => {
    const OK = new Set(['#000000','#ff0000','#00ff00','#ffff00','#8888ff','#ff00ff','#00ffff','#ffffff','#444444','#808080','#bcbcbc','#808000','#800080','#000080','#008080','#5f0000','#870000','#ff8700','#c8a8ff','#00ad03'])
    const hex = (c) => { const m = /rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/.exec(c); if (!m) return null; if (m[4] !== undefined && +m[4] === 0) return null; const h = (n) => (+n).toString(16).padStart(2,'0'); return '#' + h(m[1]) + h(m[2]) + h(m[3]) + (m[4] !== undefined && +m[4] < 1 ? '@a' + m[4] : '') }
    const roots = [...document.querySelectorAll('[id^="hs-"], [class*="hs-"]')].filter((e) => !e.closest('#host-content'))
    const seen = new Set(roots)
    const all = new Set()
    for (const r of roots) { all.add(r); for (const d of r.querySelectorAll('*')) all.add(d) }
    const out = new Map()
    const note = (el, issue, val) => {
      const sig = (el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + '.' + [...el.classList].slice(0, 3).join('.'))
      const key = sig + ' | ' + issue + ' ' + val
      const o = out.get(key) || { n: 0, sig, issue, val, txt: (el.textContent || '').trim().slice(0, 30) }
      o.n++; out.set(key, o)
    }
    const cont = document.getElementById('hs-mc-container')?.getBoundingClientRect()
    for (const el of all) {
      const cs = getComputedStyle(el)
      if (cs.display === 'none' || cs.visibility === 'hidden') continue
      const r = el.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) continue
      for (const prop of ['color','backgroundColor','borderTopColor','borderRightColor','borderBottomColor','borderLeftColor','outlineColor']) {
        if ((prop.startsWith('border') && cs[prop.replace('Color','Style')] === 'none') || (prop.startsWith('border') && parseFloat(cs[prop.replace('Color','Width')]) === 0)) continue
        if (prop === 'outlineColor' && cs.outlineStyle === 'none') continue
        if (prop === 'color' && !(el.childNodes && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))) continue
        const h = hex(cs[prop]); if (!h) continue
        const base = h.split('@')[0]
        if (!OK.has(base)) note(el, 'colour ' + prop, h)
        else if (h.includes('@a')) note(el, 'alpha ' + prop, h)
      }
      const br = ['borderTopLeftRadius','borderTopRightRadius','borderBottomLeftRadius','borderBottomRightRadius'].map((k) => cs[k]).find((v) => v && v !== '0px')
      if (br && !(r.width <= 12 && r.height <= 12)) note(el, 'radius', br)
      if (cs.backgroundImage.includes('gradient')) note(el, 'gradient', '')
      if (cs.boxShadow !== 'none') note(el, 'box-shadow', cs.boxShadow.slice(0, 40))
      if (cs.textShadow !== 'none') note(el, 'text-shadow', '')
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
      if (own && parseFloat(cs.fontSize) < 13) note(el, 'font<13', cs.fontSize)
      if (cont && own && r.right > cont.right + 1 && r.left < cont.right) note(el, 'overflows panel right', Math.round(r.right - cont.right) + 'px')
      if (own && el.scrollWidth > el.clientWidth + 2 && cs.overflowX === 'visible' && el.clientWidth > 0) note(el, 'text wider than box', el.scrollWidth + '>' + el.clientWidth)
    }
    return [...out.values()].sort((a, b) => b.n - a.n)
  })()`
  const base = (id: string, extra = '') => `@display-name=mockuser${id};color=#FF4500;user-id=${100 + id.length};id=${id}${extra ? `;${extra}` : ''}`
  const priv = (id: string, text: string, extra = '', nick = 'mockuser') => irc.push(`${base(id, extra)} :${nick}!x@x.tmi.twitch.tv PRIVMSG #probechan :${text}\r\n`)
  const note = (id: string, msgid: string, text: string, extra = '') => irc.push(`@display-name=mockuser;color=#00FF00;user-id=7;id=${id};msg-id=${msgid};system-msg=mockuser\\sdid\\sa\\sthing${extra ? `;${extra}` : ''} :tmi.twitch.tv USERNOTICE #probechan${text ? ` :${text}` : ''}\r\n`)
  const rows = async () => {
    priv('p1', 'a plain line of chat with a few words in it')
    priv('p2', 'second plain line to make zebra stripes visible here')
    priv('rp', 'a reply to the line above', 'reply-parent-msg-id=p1;reply-parent-user-login=mockuser;reply-parent-display-name=mockuser;reply-parent-msg-body=a\\splain\\sline\\sof\\schat\\swith\\sa\\sfew\\swords\\sin\\sit', 'replier')
    priv('mn', '@probeuser a line that mentions you directly')
    priv('me', '\u0001ACTION does a thing with an action line\u0001')
    note('sb', 'sub', 'a resub message from the mock user', 'msg-param-cumulative-months=6;msg-param-sub-plan=1000')
    note('rd', 'raid', '', 'msg-param-viewerCount=42;msg-param-displayName=MockRaider')
    note('an', 'announcement', 'an announcement line with some words in it', 'msg-param-color=PURPLE')
    priv('fm', 'hello this is my very first message here', 'first-msg=1')
    priv('lw', 'A'.repeat(120) + ' https://example.com/a/very/long/link/that/goes/on/and/on/and/on/and/on/forever/and/ever')
    priv('eo', 'kekA')
    priv('eo2', 'kekA kekB kekC')
    priv('st', 'stacked kekA kekZ and after kekB kekZ')
    priv('rt', 'שלום עולם this is mixed rtl مرحبا بالعالم and back')
    priv('dl', 'this line gets deleted by a moderator soon')
    await p.waitForTimeout(1500)
    irc.push('@login=mockuser;target-msg-id=dl :tmi.twitch.tv CLEARMSG #probechan :this line gets deleted by a moderator soon\r\n')
    await p.waitForTimeout(3000)
  }
  const shot = async (name: string, sel = '#hs-mc-container') => {
    const el = await p.$(sel)
    if (el) await el.screenshot({ path: `${OUT}/${TAG}-${name}.png` })
    else await p.screenshot({ path: `${OUT}/${TAG}-${name}.png` })
  }
  const scan = async (name: string) => {
    const r: any[] = await p.evaluate(SCAN)
    writeFileSync(`${OUT}/${TAG}-${name}.scan.json`, JSON.stringify(r, null, 1))
    log(`== ${name}: ${r.length} issue groups`)
    for (const o of r.slice(0, 60)) log(`  ${String(o.n).padStart(3)}x ${o.sig} | ${o.issue} ${o.val}${o.txt ? ' "' + o.txt + '"' : ''}`)
  }
  const open = async (w: number) => {
    await store({ hs_chat_width: w, hs_tour_seen: true })
    await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#hs-mc-input'); await p.waitForTimeout(2500)
    await until(p, () => irc.frames.some((f: string) => f.startsWith('PASS oauth:')), 15000).catch(() => false)
  }
  await open(Number(process.env.W || 340))
  await rows()
  const snap = async (name: string) => { await p.screenshot({ path: `${OUT}/${TAG}-${name}.png`, clip: { x: 1700 - 60 - Math.max(Number(process.env.W || 340), 300) - 60, y: 0, width: Math.max(Number(process.env.W || 340), 300) + 100, height: 900 } }) }
  const scan2 = async (name: string) => {
    const r: any[] = (await p.evaluate(SCAN)).filter((o: any) => !(/hs-mc-user/.test(o.sig) && o.issue === 'colour color') && !(o.issue === 'colour color' && o.sig.includes('hs-mc-text')))
    writeFileSync(`${OUT}/${TAG}-${name}.scan.json`, JSON.stringify(r, null, 1))
    log(`== ${name}: ${r.length} groups`)
    for (const o of r.slice(0, 14)) log(`  ${String(o.n).padStart(3)}x ${o.sig} | ${o.issue} ${o.val}${o.txt ? ` "${o.txt}"` : ''}`)
  }
  const step = async (name: string, fn: () => Promise<void>) => {
    try { await fn(); await p.waitForTimeout(700); await snap(name); await scan2(name) } catch (e) { log(`!! ${name}: ${String(e).slice(0, 160)}`) }
  }
  const wipe = () => p.evaluate(() => { const i = document.getElementById('hs-mc-input'); if (i) i.textContent = '' })
  if (process.env.PH3) {
    const cands: string[] = await p.evaluate(() => {
      const seen = new Set<string>()
      const out: string[] = []
      document.querySelectorAll('#hs-mc-messages .hs-mc-msg *, #hs-mc-tabbar *, #hs-mc-inputbar *').forEach((e: any) => {
        if (!e.offsetWidth || e.children.length > 3) return
        const cs = getComputedStyle(e)
        const clickable = cs.cursor === 'pointer' || e.tagName === 'A' || e.tagName === 'BUTTON'
        if (!clickable) return
        const key = e.tagName + '.' + [...e.classList].slice(0, 3).join('.')
        if (seen.has(key)) return
        seen.add(key)
        e.setAttribute('data-hs-audit', String(out.length))
        out.push(key)
      })
      return out
    })
    for (let i = 0; i < cands.length; i++) {
      try {
        const el = await p.$(`[data-hs-audit="${i}"]`)
        if (!el) continue
        await el.scrollIntoViewIfNeeded()
        const before = await el.evaluate((e: any) => { const cs = getComputedStyle(e); return `${cs.backgroundColor} / ${cs.color}` })
        await el.hover({ timeout: 2000 })
        const after = await el.evaluate((e: any) => { const cs = getComputedStyle(e); return `${cs.backgroundColor} / ${cs.color}` })
        const ok = /rgb\(255, 255, 255\) \/ rgb\(0, 0, 0\)/.test(after)
        log(`${ok ? 'ok ' : 'BAD'} ${cands[i]}  rest ${before}  hover ${after}`)
      } catch (e) { log(`?? ${cands[i]}: ${String(e).slice(0, 60)}`) }
    }
  }
  if (process.env.PH4) {
    // no pointer: events are dispatched from page context so a covered control cannot time the rig out
    const fire = (sel: string, type = 'click') => p.evaluate(([s, t]: string[]) => { const e = document.querySelector(s) as HTMLElement | null; if (!e) return false; e.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: 1400, clientY: 40, button: t === 'contextmenu' ? 2 : 0 })); return true }, [sel, type])
    const longName = 'longchannelnamethatgoesonandon'
    await step('tab-edit-long', async () => { await fire(`.hs-mc-tab[data-tab="a"]`, 'contextmenu'); await p.waitForTimeout(300); await p.evaluate(() => { const it = [...document.querySelectorAll('[role=menuitem]')].find((e) => /edit/i.test(e.textContent || '')) as HTMLElement; it?.click() }) })
    await step('tab-edit-merged', async () => { await p.keyboard.press('Escape'); await fire(`.hs-mc-tab[data-tab="probechan"]`, 'contextmenu'); await p.waitForTimeout(300); await p.evaluate(() => { const it = [...document.querySelectorAll('[role=menuitem]')].find((e) => /edit/i.test(e.textContent || '')) as HTMLElement; it?.click() }) })
    await step('whispers', async () => { await fire('.hs-mc-tab[data-tab="whispers"]') })
    await step('mentions', async () => { await fire('.hs-mc-tab[data-tab="mentions"]') })
    await fire('.hs-mc-tab[data-tab="probechan"]'); await p.waitForTimeout(800)
    const sendPin = async (content: string, id: string) => {
      const s = await c.newPage(); await s.goto(`chrome-extension://${id0}/popup.html`)
      await s.evaluate(async ([ct, pid]: string[]) => {
        /* @ts-ignore */
        const tabs = await chrome.tabs.query({ url: 'https://www.twitch.tv/*' })
        /* @ts-ignore */
        for (const t of tabs) await chrome.tabs.sendMessage(t.id, { type: 'pin_set', platform: 'twitch', channel: 'probechan', pin: { id: pid, username: 'mockuser', display_name: 'mockuser', content: ct, ts: Date.now(), pinned_at: Date.now(), color: '#FF4500' } })
      }, [content, id])
      await s.close(); await p.waitForTimeout(800)
    }
    const id0 = id
    for (const [name, text] of [['pin-short', 'short pinned line'], ['pin-long', 'long pinned '.repeat(25)], ['pin-emote', 'pinned with kekA and kekB in it'], ['pin-link', 'read this https://example.com/a/very/long/link/that/goes/on/and/on/and/on/forever/and/ever now']]) {
      await step(name, async () => { await sendPin(text, `${name}-${Date.now()}`) })
      await step(`${name}-open`, async () => { await fire('#hs-mc-pinbar .hs-mc-pin-body') })
    }
    await step('picker-empty', async () => { await fire('#hs-mc-emote-btn'); await p.waitForTimeout(400); await p.evaluate(() => { const i = document.getElementById('hs-mc-emote-search') as HTMLInputElement; i.value = 'zzzzqqxx'; i.dispatchEvent(new Event('input', { bubbles: true })) }); await p.waitForTimeout(3500) })
    await step('settings-mid', async () => {
      await fire('#hs-mc-emote-btn'); await fire('button.hs-mc-util-btn[title="settings"]'); await p.waitForTimeout(500)
      const n = await p.evaluate(() => { for (const e of document.querySelectorAll('#hs-mc-container *')) { const s = getComputedStyle(e); if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && e.scrollHeight > e.clientHeight + 40) return e.scrollHeight }; return 0 })
      for (let y = 400; y < n; y += 400) {
        await p.evaluate((yy: number) => { for (const e of document.querySelectorAll('#hs-mc-container *')) { const s = getComputedStyle(e); if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && e.scrollHeight > e.clientHeight + 40) e.scrollTop = yy } }, y)
        await p.waitForTimeout(250); await snap(`settings-y${y}`)
      }
    })
  }
  if (process.env.PH5) {
    // a whisper per kind in the stored timeline (in, out, pending, failed, long, emote), then the whispers tab
    const now = Date.now()
    const w = (user: string, text: string, self: boolean, extra: Record<string, unknown> = {}, ago = 0) => ({ user: self ? 'you' : user, text, color: self ? '#ffffff' : '#FF4500', time: now - ago, self, platform: 'twitch', key: `twitch:${user}`, id: `w${ago}`, ...extra })
    await store({ hs_whispers_v2: { timeline: [w('mockuser', 'a plain whisper in', false, {}, 60000), w('mockuser', 'my answer out', true, {}, 50000), w('mockuser', 'sending now', true, { status: 'pending' }, 40000), w('mockuser', 'this one failed to send', true, { status: 'failed' }, 30000), w('mockuser', 'long ' + 'whisper '.repeat(25), false, {}, 20000), w('mockuser', 'with kekA and kekB in it', false, {}, 10000), w('mockuser', 'https://example.com/a/very/long/link/that/goes/on/and/on/and/on/forever', false, {}, 5000)], users: { 'twitch:mockuser': { platform: 'twitch', displayName: 'mockuser', color: '#FF4500' } }, lastKey: 'twitch:mockuser' } })
    await open(Number(process.env.W || 340))
    await p.evaluate(() => (document.querySelector('.hs-mc-tab[data-tab="whispers"]') as HTMLElement)?.click())
    await p.waitForTimeout(1200)
    await snap('whisper-rows'); await scan2('whisper-rows')
    if (process.env.PROBE) await p.waitForTimeout(3000)
    if (process.env.PROBE) { log('EAGER ' + await p.evaluate(async () => { const i: any = document.querySelector('#hs-mc-messages img.hs-mc-emote'); i.loading = 'eager'; await new Promise((r) => setTimeout(r, 800)); return i.complete + ' ' + i.naturalWidth + ' src=' + i.getAttribute('src') + ' cur=' + i.currentSrc + ' outer=' + i.outerHTML.slice(0, 300) })) }
    if (process.env.PROBE) log(await p.evaluate(() => { const i: any = document.querySelector('#hs-mc-messages img.hs-mc-emote'); if (!i) return 'no img'; const cs = getComputedStyle(i.closest('#hs-mc-messages')); const ch = i.closest('.hs-mc-msg'); const cc = ch ? getComputedStyle(ch) : null; return `attrloading=${i.loading} src=${i.currentSrc} cv=${cc?.contentVisibility} disp=${cc?.display} msgs-cv=${cs.contentVisibility} inDoc=${document.contains(i)} rect=${JSON.stringify(i.getBoundingClientRect())}` }))
    if (process.env.PROBE) log(await p.evaluate(() => [...document.querySelectorAll('#hs-mc-messages img.hs-mc-emote')].map((i: any) => i.alt + ' ' + i.complete + ' ' + i.naturalWidth + ' ' + i.getBoundingClientRect().width + 'x' + i.getBoundingClientRect().height + ' op' + getComputedStyle(i).opacity + ' vis' + getComputedStyle(i).visibility).join('\n')))
  }
  if (process.env.PH6) {
    // cold cache (fresh profile): sample row height + x of the text after the emote every frame for 1s
    await p.evaluate(() => {
      const out: any[] = []; (window as any).__shift = out
      const t0 = performance.now()
      const tick = () => {
        const rows = [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg')]
        for (const [k, row] of rows.filter((r) => /after text/.test(r.textContent || '')).entries()) {
          const w = document.createTreeWalker(row, NodeFilter.SHOW_TEXT); let n: any; let x = -1; let y = -1
          while ((n = w.nextNode())) { const i = n.textContent.indexOf('after text'); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 5); const b = r.getBoundingClientRect(); x = Math.round(b.left * 10) / 10; y = Math.round(b.top * 10) / 10; break } }
          const rb = row.getBoundingClientRect()
          out.push({ k, t: Math.round(performance.now() - t0), h: Math.round(rb.height * 10) / 10, x, dy: Math.round((y - rb.top) * 10) / 10 })
        }
        if (performance.now() - t0 < 1400) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    priv('sh1', 'hello kekC after text')
    priv('sh2', 'hello kekA kekB after text')
    await p.waitForTimeout(1800)
    const samples: any[] = await p.evaluate(() => (window as any).__shift)
    const last: Record<number, any> = {}; const uniq = samples.filter((s) => { const l = last[s.k]; last[s.k] = s; return !l || s.h !== l.h || s.x !== l.x || s.dy !== l.dy })
    log(`frames ${samples.length}, distinct states ${uniq.length}`)
    for (const u of uniq) log(`  row${u.k} t=${u.t}ms h=${u.h} x=${u.x} textline-dy=${u.dy}`)
  }
  if (process.env.PH7) {
    // which status glyphs draw as a colour picture inside the overlay's own font stack: one row per glyph, coloured pixels counted
    const gl = ['\u26a0', '\u26a0\ufe0e', '\u2713', '\u2717', '\u25b6', '\u23f8', '\u2605', '\u2764', '\u2699', '\u2699\ufe0e', '\u21a9', '\u2715', '\u2606', '\u2714', '\u2716']
    await p.evaluate((g: string[]) => { const m = document.getElementById('hs-mc-messages')!; m.append(...g.map((x, i) => { const d = document.createElement('div'); d.className = 'hs-mc-msg'; d.id = `gl${i}`; d.innerHTML = `<span class="hs-mc-text">${x}</span>`; return d })) }, gl)
    for (let i = 0; i < gl.length; i++) {
      const el = await p.$(`#gl${i}`); if (!el) { log(`gone ${i}`); continue }
      const buf = await el.screenshot()
      writeFileSync(`${OUT}/gl${i}.png`, buf)
    }
    log(gl.map((g, i) => `${i}=${[...g].map((c) => c.codePointAt(0)!.toString(16)).join('+')}`).join(' '))
  }
  if (process.env.PH2) {
    await step('reply-bar', async () => { await p.click('#hs-mc-messages .hs-mc-msg:nth-child(3) .hs-mc-text', { button: 'right' }); await p.waitForTimeout(400); await p.keyboard.press('5') })
    await p.keyboard.press('Escape')
    await step('picker', async () => { await p.click('#hs-mc-emote-btn') })
    const tabs = await p.$$('.hs-mc-picker-tab')
    for (let i = 0; i < Math.min(tabs.length, 7); i++) await step(`picker-tab${i}`, async () => { await (await p.$$('.hs-mc-picker-tab'))[i].click() })
    await step('picker-empty', async () => { await p.click('#hs-mc-emote-search'); await p.keyboard.type('zzzzqqxx', { delay: 20 }) })
    await p.keyboard.press('Escape')
    await step('tab-edit', async () => { await p.click('#hs-mc-tabbar .hs-mc-tab:nth-of-type(5)', { button: 'right' }) })
    await p.keyboard.press('Escape')
    await step('whispers', async () => { await p.click('#hs-mc-tabbar .hs-mc-tab:nth-of-type(2)') })
    await step('mentions', async () => { await p.click('#hs-mc-tabbar .hs-mc-tab:nth-of-type(3)') })
    // pointer states: hover a tab and a util button, report computed bg/colour
    for (const sel of ['#hs-mc-tabbar .hs-mc-tab:nth-of-type(1)', '#hs-mc-emote-btn', '#hs-mc-collapse-btn']) {
      try {
        await p.hover(sel)
        const r = await p.evaluate((s: string) => { const e = document.querySelector(s) as HTMLElement; const cs = getComputedStyle(e); return `${cs.backgroundColor} / ${cs.color}` }, sel)
        log(`hover ${sel}: ${r}`)
      } catch (e) { log(`!! hover ${sel}: ${String(e).slice(0, 100)}`) }
    }
  }
  if (!process.env.PH2 && !process.env.PH3 && !process.env.PH4 && !process.env.PH5 && !process.env.PH6 && !process.env.PH7) {
  await step('composer-long', async () => { await p.click('#hs-mc-input'); await p.keyboard.type('this is a very long draft line that keeps going and going so the composer has to wrap and grow and maybe scroll inside its box '.repeat(3), { delay: 1 }) })
  await step('composer-chips', async () => { await wipe(); await p.click('#hs-mc-input'); await p.keyboard.type('kekA kekB kekC kekZ and text ', { delay: 30 }) })
  await step('composer-colon', async () => { await wipe(); await p.click('#hs-mc-input'); await p.keyboard.type(':kek', { delay: 60 }) })
  await step('composer-slash', async () => { await wipe(); await p.click('#hs-mc-input'); await p.keyboard.type('/', { delay: 60 }) })
  await p.keyboard.press('Escape'); await wipe()
  await step('row-menu', async () => { await p.click('#hs-mc-messages .hs-mc-msg:nth-child(3) .hs-mc-text', { button: 'right' }) })
  await step('reply-bar', async () => {
    for (const it of await p.$$('.hs-mc-menu-item, [class*="ctx"] button, [class*="menu"] [role=menuitem]')) {
      if (/^\s*reply/i.test((await it.textContent()) || '')) { await it.click(); break }
    }
  })
  await p.keyboard.press('Escape')
  await step('user-card', async () => { await p.click('#hs-mc-messages .hs-mc-msg:nth-child(2) a.hs-mc-user') })
  await p.keyboard.press('Escape')
  await step('settings-top', async () => { await p.click('button.hs-mc-util-btn[title="settings"]') })
  await step('settings-bottom', async () => {
    await p.evaluate(() => {
      for (const e of document.querySelectorAll('#hs-mc-container *')) {
        const s = getComputedStyle(e)
        if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && e.scrollHeight > e.clientHeight + 40) e.scrollTop = 99999
      }
    })
  })
  }
} finally { await c.close().catch(() => {}); irc.stop() }
process.exit(0)
