// dev only: shots + computed styles of every settings control, the tab menu and the popup in the built chrome ext (bun run build.js chrome --no-test first; W=340|700 TAG=x bun scripts/render/settings-law.ts, shots in /tmp/claude-1000/law)
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchWithExtension } from '../lib/chromium'
import { startMockIrc } from '../lib/mock-irc'
import { PLATFORMS, fixtureHtml } from './lib'

const OUT = process.env.OUT || '/tmp/claude-1000/law'
const TAG = process.env.TAG || 'a'
const W = Number(process.env.W || 340)
const irc = startMockIrc()!
const prof = mkdtempSync(join(tmpdir(), 'hs-ext-law-'))
const c = await launchWithExtension(prof, ['--window-size=1900,1000', `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`, '--ignore-certificate-errors'], { viewport: { width: 1700, height: 900 } })
const rows: any[] = []
const states: any[] = []
const sig = (r: any) => `${r.tag}.${r.cls.split(' ')[0]}`
const stateAudit = async (pg: any, where: string, rootSel: string) => {
  const seen = new Set<string>()
  const n: number = await pg.evaluate((rs: string) => [...(document.querySelector(rs) as any).querySelectorAll('button, select')].length, rootSel)
  for (let i = 0; i < n; i++) {
    const info = await pg.evaluate(([rs, i]: any) => { const e: any = [...(document.querySelector(rs) as any).querySelectorAll('button, select')][i]; const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return { vis: r.width > 0 && r.height > 0, tag: e.tagName.toLowerCase(), cls: String(e.className), dis: e.disabled, txt: (e.textContent || '').trim().slice(0, 10), active: e.classList.contains('active') || e.getAttribute('aria-pressed') === 'true' } }, [rootSel, i])
    if (!info.vis) continue
    const key = `${where}|${info.tag}.${info.cls.split(' ')[0]}${info.cls ? '' : ':' + info.txt}|${info.dis}|${info.active}`
    if (seen.has(key)) continue
    seen.add(key)
    const read = () => pg.evaluate(([rs, i]: any) => { const e: any = [...(document.querySelector(rs) as any).querySelectorAll('button, select')][i]; const s = getComputedStyle(e); return `${s.backgroundColor}/${s.color}/${s.borderTopWidth} ${s.borderTopColor}` }, [rootSel, i])
    await pg.evaluate(([rs, i]: any) => { const e: any = [...(document.querySelector(rs) as any).querySelectorAll('button, select')][i]; e.scrollIntoView({ block: 'center' }) }, [rootSel, i])
    await pg.mouse.move(5, 5); await pg.waitForTimeout(60)
    const rest = await read()
    const box = await pg.evaluate(([rs, i]: any) => { const r = [...(document.querySelector(rs) as any).querySelectorAll('button, select')][i].getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] }, [rootSel, i])
    await pg.mouse.move(box[0], box[1]); await pg.waitForTimeout(60)
    const hover = await read()
    await pg.mouse.move(5, 5)
    await pg.keyboard.press('Shift'); await pg.evaluate(([rs, i]: any) => ([...(document.querySelector(rs) as any).querySelectorAll('button, select')][i] as any).focus(), [rootSel, i]); await pg.waitForTimeout(60)
    const focus = await read()
    await pg.evaluate(() => (document.activeElement as any)?.blur())
    await pg.evaluate(([rs, i]: any) => { ([...(document.querySelector(rs) as any).querySelectorAll('button, select')][i] as any).disabled = true }, [rootSel, i])
    const disabled = await read()
    await pg.evaluate(([rs, i]: any) => { ([...(document.querySelector(rs) as any).querySelectorAll('button, select')][i] as any).disabled = false }, [rootSel, i])
    states.push({ where, kind: `${info.tag}.${info.cls.split(' ')[0]}${info.cls ? '' : ':' + info.txt}${info.active ? ' [chosen]' : ''}${info.dis ? ' [disabled]' : ''}`, rest, hover, focus, disabled })
  }
}
const AUDIT = `(root) => {
  const q = [...root.querySelectorAll('button, select, a.hs-btn, input[type=button], input[type=submit]')]
  return q.filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }).map((e, i) => {
    const s = getComputedStyle(e)
    return { i, tag: e.tagName.toLowerCase(), cls: String(e.className).slice(0, 60), id: e.id, txt: (e.textContent || e.title || '').trim().slice(0, 14), dis: !!e.disabled, bg: s.backgroundColor, ink: s.color, bd: s.borderTopWidth + ' ' + s.borderTopColor, op: s.opacity }
  })
}`
try {
  await c.route('https://heatsync.org/**', (r: any) => r.abort())
  await c.route(PLATFORMS[0].glob, (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }))
  await c.addCookies([{ name: 'auth', value: 'harnesstoken0000', domain: 'heatsync.org', path: '/', secure: true }, { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true }, { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true }])
  let sw = c.serviceWorkers()[0]; if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
  const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  const store = async (o: any) => { const s = await c.newPage(); await s.goto(`chrome-extension://${id}/popup.html`); await s.evaluate(async (x: any) => { /* @ts-ignore */ await chrome.storage.local.set(x) }, o); await s.close() }
  await store({ hs_chat_width: W, hs_tour_seen: true, heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] }, user_info: { username: 'probeuser' } })
  const p = await c.newPage()
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#hs-mc-input'); await p.waitForTimeout(2500)
  const clip = { x: 1700 - 60 - Math.max(W, 300) - 60, y: 0, width: Math.max(W, 300) + 100, height: 900 }
  const shot = async (n: string) => { await p.waitForTimeout(300); await p.screenshot({ path: `${OUT}/${TAG}-${W}-${n}.png`, clip }) }
  await p.evaluate(() => (document.querySelector('button.hs-mc-util-btn[title="settings"]') as HTMLElement).click()); await p.waitForTimeout(700)
  const subs: string[] = await p.evaluate(() => [...document.querySelectorAll('.hs-mc-set-subtab[data-set-subtab]')].map((e: any) => e.dataset.setSubtab))
  for (const sub of subs) {
    await p.evaluate((s: string) => (document.querySelector(`.hs-mc-set-subtab[data-set-subtab="${s}"]`) as HTMLElement).click(), sub); await p.waitForTimeout(500)
    await shot(`set-${sub}`)
    await stateAudit(p, `settings:${sub}`, '#hs-mc-messages')
    const a = await p.evaluate(`(${AUDIT})(document.getElementById('hs-mc-messages'))`)
    for (const r of a as any[]) rows.push({ where: `settings:${sub}`, ...r })
    // scrolled halves
    const sh = await p.evaluate(() => { for (const e of document.querySelectorAll('.hs-mc-set-subtab-body')) if (e.scrollHeight > e.clientHeight + 40) { (e as HTMLElement).scrollTop = 99999; return 1 } return 0 })
    if (sh) { await shot(`set-${sub}-end`); const b = await p.evaluate(`(${AUDIT})(document.getElementById('hs-mc-messages'))`); for (const r of b as any[]) rows.push({ where: `settings:${sub}:end`, ...r }) }
  }
  // tab edit panel
  await p.evaluate(() => (document.querySelector('button.hs-mc-util-btn[title="settings"]') as HTMLElement).click()); await p.waitForTimeout(300)
  await p.evaluate(() => document.querySelector('.hs-mc-tab[data-tab="probechan"]')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 1400, clientY: 40, button: 2 }))); await p.waitForTimeout(700)
  await shot('tab-menu')
  console.log('MENU', JSON.stringify(await p.evaluate(() => { const m = document.getElementById('hs-mc-ctx-menu')!; const it = m.firstElementChild as HTMLElement; it.focus(); const a = getComputedStyle(m), b = getComputedStyle(it); return { font: a.fontFamily, radius: a.borderRadius, itemOutline: b.outlineStyle, itemBg: b.backgroundColor, itemInk: b.color } })))
  await p.evaluate(() => { const b = [...document.querySelectorAll('button, div, span')].find((e) => e.textContent?.trim() === 'edit' && e.children.length === 0 && (e as any).getBoundingClientRect().width > 0) as HTMLElement | undefined; b?.click() }); await p.waitForTimeout(700)
  await shot('tab-edit')
  for (const r of (await p.evaluate(`(${AUDIT})(document.getElementById('hs-mc-container'))`)) as any[]) rows.push({ where: 'tab-edit', ...r })
  await stateAudit(p, 'tab-edit', '#hs-mc-container')
  // popup
  const pp = await c.newPage(); await pp.setViewportSize({ width: 300, height: 700 }); await pp.goto(`chrome-extension://${id}/popup.html`); await pp.waitForTimeout(800)
  await pp.screenshot({ path: `${OUT}/${TAG}-popup.png`, fullPage: true })
  for (const r of (await pp.evaluate(`(${AUDIT})(document)`)) as any[]) rows.push({ where: 'popup', ...r })
  await stateAudit(pp, 'popup', 'body')
  writeFileSync(`${OUT}/${TAG}-${W}-states.json`, JSON.stringify(states, null, 1))
  writeFileSync(`${OUT}/${TAG}-${W}-audit.json`, JSON.stringify(rows, null, 1))
  const tally: Record<string, number> = {}
  for (const r of rows) { const k = `${r.bg}|${r.ink}|${r.bd}|dis=${r.dis}`; tally[k] = (tally[k] || 0) + 1 }
  console.log(Object.entries(tally).sort((x, y) => y[1] - x[1]).map(([k, n]) => `${n}\t${k}`).join('\n'))
} finally { await c.close().catch(() => {}); irc.stop() }
process.exit(0)
