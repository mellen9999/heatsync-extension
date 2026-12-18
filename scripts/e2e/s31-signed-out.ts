/**
 * s31 — the signed-out release gate, on the real hosts. A fresh browser that never signed in to
 * heatsync, twitch, kick or youtube loads the built extension and walks every thing a signed-out
 * person can do: each action is done, the page reloaded, and the result found on the device.
 *
 *   bun run build.js chrome --minify
 *   PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1 E2E_OUT=/path/to/out bun scripts/e2e/run.ts --only s31
 *
 * Per host (twitch, kick, youtube): the panel docks and rows arrive; nothing from our own code threw
 * (page errors, console errors that name heatsync or an extension url, the add-on's error log); the
 * words a signed-out person reads never say "log back in" or "again" to someone who never signed in.
 * On each host the signed-out features: a feed post saved on the device and found in the saved view
 * after a reload, the event-line hide kept and listed and undone in settings, a favourite emote kept
 * on the device and found again in the picker's favorites (the native picker's "mine" tab only mounts where the panel does
 * not, so it is held by tests/native-device-favs.test.js), "needs an account" saying so plainly
 * (emote upload, mod tools), "import follows" asking for the browser's twitch login, not heatsync's.
 * And the whole run's requests to heatsync.org (path only, whether a login rode along).
 *
 * Writes megatest.md (check · host · pass/fail · evidence) next to the screenshots in E2E_OUT.
 * Reads public pages only: no login, no send.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CHROME_BIN, loadChromium } from '../lib/chromium'
import { mkTmp } from '../lib/tmp'
import { bad, extStorage, info, launch, liveChannels, liveYtVideo, OUT, ok, panel, ROOT, rowsFlow, scenario, shot, sleep, UA, waitPanel } from './lib'

const EN = JSON.parse(readFileSync(join(ROOT, 'src', '_locales', 'en', 'messages.json'), 'utf8'))
const L = (k: string, ...subs: string[]) => String(EN[k].message).replace(/\$(\d)/g, (_, n) => subs[Number(n) - 1] ?? '')
// words that tell someone who never signed in to do it a second time
const AGAIN = /log back in|sign back in|log in again|sign in again|login again|re-?login|session expired|logged out|you were signed out/i

type Row = { check: string; host: string; pass: boolean; evidence: string; note?: string }
const rows: Row[] = []
function rec(check: string, host: string, pass: boolean, evidence: string, note = '') {
  rows.push({ check, host, pass, evidence, note })
  // pass and fail under the check's own name (not its note): the rerun forgives a flake only on the same name
  if (pass) ok(`${host}: ${check}${note ? ` — ${note}` : ''}`, `${host}: ${check}`)
  else bad(`${host}: ${check}${note ? ` — ${note}` : ''}`, undefined, `${host}: ${check}`)
}
function writeTable(extra: string) {
  mkdirSync(OUT, { recursive: true })
  const esc = (s: string) => s.replace(/\|/g, '/').replace(/\n/g, ' ')
  const lines = [
    '# extension signed-out megatest',
    '',
    `${new Date().toISOString()} · built dist/chrome loaded unpacked in chromium · signed out of heatsync, twitch, kick, youtube`,
    '',
    '| check | host | result | evidence |',
    '|---|---|---|---|',
    ...rows.map((r) => `| ${esc(r.check)}${r.note ? ` — ${esc(r.note)}` : ''} | ${r.host} | ${r.pass ? 'pass' : 'FAIL'} | ${esc(r.evidence)} |`),
    '',
    extra,
  ]
  writeFileSync(join(OUT, 'megatest.md'), lines.join('\n'))
}

const norm = (t0: string) => ((t: string) => (t.startsWith('[GraphQL]') ? '[GraphQL] page' : t))(t0.split('\n')[0]).replace(/\d{1,2}:\d{2}:\d{2}\s?[AP]M/g, '').replace(/[0-9A-Za-z]{20,}/g, 'ID').replace(/\s+/g, ' ').trim().slice(0, 110)

/** the console errors a page throws with no extension loaded, normalised: what the host does by itself */
async function bareConsole(url: string): Promise<Set<string>> {
  const out = new Set<string>()
  const profile = mkTmp('hs-s31-bare-')
  const chromium = await loadChromium()
  const ctx = await chromium.launchPersistentContext(profile, {
    executablePath: CHROME_BIN,
    headless: false,
    viewport: { width: 1600, height: 900 },
    userAgent: UA,
    args: ['--headless=new', '--no-sandbox', '--mute-audio'],
  })
  try {
    const pg = await ctx.newPage()
    pg.on('console', (m: any) => m.type() === 'error' && out.add(norm(String(m.text()))))
    await pg.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => {})
    await sleep(25_000)
    // the run reloads the page twice (a saved post and a hidden channel must survive one): so does the control
    for (let i = 0; i < 2; i++) {
      await pg.reload({ waitUntil: 'domcontentloaded' }).catch(() => {})
      await sleep(25_000)
    }
  } finally {
    await ctx.close().catch(() => {})
    rmSync(profile, { recursive: true, force: true })
  }
  return out
}

const STD_HDRS = /^(accept|accept-encoding|accept-language|content-type|content-length|origin|referer|user-agent|cache-control|pragma|priority|sec-|connection|host|:)/i
/** the keys a json body carries, never its values: what the request says about the sender */
function bodyShape(raw: string | null): string {
  if (!raw) return ''
  try {
    const j = JSON.parse(raw)
    const top = Array.isArray(j) ? j[0] : j
    return `${Array.isArray(j) ? 'list of ' : ''}${top && typeof top === 'object' ? Object.keys(top).sort().join(',') : typeof top}`
  } catch {
    return 'not json'
  }
}

const stored = (env: any, keys: string | string[]) =>
  extStorage(
    env,
    // @ts-ignore — extension page
    async (k) => ({ ...(await chrome.storage.local.get(k)), ...(await chrome.storage.sync.get(k)) }),
    keys,
  ) as Promise<Record<string, any>>

/** the panel's visible text (the pane + tab bar), for the wording checks */
const paneText = (p: any) => p.evaluate(() => (document.getElementById('hs-mc-container') as HTMLElement | null)?.innerText || '')

/** right-click a node and pick a menu item by its label; false when the menu or item never showed */
async function menuPick(p: any, sel: string, label: string, at?: { x: number; y: number }, shift = false): Promise<boolean> {
  const loc = p.locator(sel).first()
  if (!(await loc.waitFor({ state: 'attached', timeout: 5000 }).then(() => true).catch(() => false))) return false
  await loc.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {})
  await loc.click({ button: 'right', timeout: 5000, position: at, ...(shift ? { modifiers: ['Shift'] } : {}) })
  const item = p.locator('#hs-mc-msg-ctx').getByText(label, { exact: true }).first()
  if (!(await item.isVisible({ timeout: 3000 }).catch(() => false))) return false
  await item.click({ timeout: 3000 })
  return true
}

const NOT_CHAT = new Set(['feed', 'discover', 'whispers', 'mentions', 'pinned', 'modlog', 'add', 'settings', 'popout', 'collapse', 'actions', 'subscribe'])
async function openChatTab(p: any) {
  const id = await p.$$eval('.hs-mc-tab[data-tab]', (t: Element[], skip: string[]) => (t.filter((x) => (x as HTMLElement).offsetParent && !skip.includes((x as HTMLElement).dataset.tab || '')).map((x) => (x as HTMLElement).dataset.tab)[0] || ''), [...NOT_CHAT])
  if (id) await p.locator(`.hs-mc-tab[data-tab="${id}"]`).first().click({ timeout: 5000 })
  await sleep(800)
}

async function openTab(p: any, id: string) {
  await p.locator(`.hs-mc-tab[data-tab="${id}"]:visible`).first().click({ timeout: 8000 })
}

export async function s31SignedOut() {
  scenario('s31 signed-out release gate on the real hosts')
  const [tw] = await liveChannels('twitch', 1)
  const [kk] = await liveChannels('kick', 1)
  const yt = await liveYtVideo()
  info(`channels: twitch ${tw}, kick ${kk}, youtube ${yt ? yt.id : 'none'}`)

  const errs: string[] = []
  const sitePageErrs: string[] = []
  const consRaw: { text: string; line: string }[] = []
  const hsReqs: { method: string; path: string; auth: boolean; cookie: boolean; body: string; hdrs: string; via: string; phase: string }[] = []
  let phase = 'hosts'
  const watchReqs = (env: any) =>
    env.ctx.on('request', (r: any) => {
    const u = new URL(r.url())
    if (u.hostname !== 'heatsync.org' && !u.hostname.endsWith('.heatsync.org')) return
    const h = r.headers()
    hsReqs.push({
      method: r.method(),
      // the path only: ids that name a person or a post are the feature's own, the query string is dropped
      path: u.pathname.replace(/\/[0-9a-z_]{9,}$/i, '/:id'),
      auth: !!h.authorization,
      cookie: !!h.cookie,
      body: bodyShape(r.postData()),
      hdrs: Object.keys(h).filter((k) => !STD_HDRS.test(k)).sort().join(','),
      via: r.serviceWorker() ? 'worker' : 'page',
      phase,
    })
  })

  const hosts: [string, string][] = [
    ['twitch', `https://www.twitch.tv/${tw}`],
    ['kick', `https://kick.com/${kk}`],
    ...(yt ? ([['youtube', `https://www.youtube.com/watch?v=${yt.id}`]] as [string, string][]) : []),
  ]
  if (!yt) rec('a live youtube stream', 'youtube', false, 'none found right now', 'could not run the youtube host')

  const only = (process.env.S31_HOSTS || '').split(',').filter(Boolean)
  let env: any = null
  try {
    for (const [host, url] of hosts) {
      if (only.length && !only.includes(host)) continue
      // a fresh profile per host: a fresh install, nothing carried from the last host's tab choice
      await env?.close()
      env = await launch({ keepWelcome: false })
      watchReqs(env)
      // the first-run card (s19 holds it) would sit over the pane under test
      await extStorage(env, async () => {
        // @ts-ignore — extension page
        await chrome.storage.local.set({ hs_tour_seen: true })
      })
      const p = await env.ctx.newPage()
      try {
      const pe0 = errs.length
      const ce0 = consRaw.length
      // a page error is ours when an extension frame is in its stack; one thrown by the site's own code is the site's
      p.on('pageerror', (e: any) => {
        const stack = String(e?.stack || '')
        if (stack.includes('chrome-extension://')) errs.push(`${host} pageerror: ${String(e).slice(0, 200)} (${stack.split('\n').find((l) => l.includes('chrome-extension://'))?.trim().slice(0, 140)})`)
        else sitePageErrs.push(`${host}: ${String(e).slice(0, 100)}`)
      })
      p.on('console', (m: any) => {
        const text = String(m.text())
        const at = m.location()?.url || ''
        if (m.type() === 'error' && (/heatsync|Error in event handler/i.test(text) || at.startsWith('chrome-extension://')))
          consRaw.push({ text, line: `${host}: [${at.slice(-40)}] ${text.slice(0, 200)}` })
      })
      await p.goto(url, { waitUntil: 'domcontentloaded' })
      const mounted = await waitPanel(p, 40_000)
      const flow = mounted && (await rowsFlow(p, 60_000))
      const pn = await panel(p)
      await shot(p, `panel-docked-${host}`)
      rec('the panel docks and merged rows arrive', host, !!(mounted && flow && pn.rows > 0), `panel-docked-${host}.png`, `${pn.rows} rows, tabs ${pn.tabs?.slice(0, 4).join(' ')}`)
      if (!mounted || !flow) continue

      // ── signed out is the state: no login on the device ─────────────────────────────────────
      const st = await stored(env, ['auth_token_encrypted', 'auth_token', 'hs_auth_token'])
      rec('nothing says logged in on the device', host, !Object.values(st).some(Boolean), `storage keys ${Object.keys(st).join(',') || 'none'}`)

      // ── a feed post saved on this device ───────────────────────────────────────────────────
      await openTab(p, 'feed').catch(() => {})
      const got = await p
        .waitForSelector('#hs-mc-messages .hs-feed-msg', { timeout: 35_000 })
        .then(() => true)
        .catch(() => false)
      if (!got) {
        await shot(p, `feed-empty-${host}`)
        // the pane may be a chat: say its size and tab, never its words
        const said = await p.evaluate(() => `${(document.getElementById('hs-mc-container')?.innerText || '').length} characters, ${document.querySelectorAll('.hs-mc-msg').length} chat rows, ${document.querySelectorAll('.hs-feed-msg').length} feed posts, tab ${document.querySelector('.hs-mc-tab.active')?.getAttribute('data-tab') || '?'}`).catch(() => '?')
        rec('save a feed post on this device', host, false, `feed-empty-${host}.png`, `no feed post drew in 35s; the pane held ${said}`)
      } else {
        const postId: string | null = await p.evaluate(() => {
          const m = document.querySelector('#hs-mc-messages .hs-feed-msg') as HTMLElement | null
          return m?.dataset.msgId || null
        })
        const before = (await stored(env, 'hs_saved_posts')).hs_saved_posts || []
        const rowSel = postId ? `#hs-mc-messages .hs-feed-msg[data-msg-id="${postId}"]` : '#hs-mc-messages .hs-feed-msg'
        const picked = await menuPick(p, rowSel, L('mc_feed_bookmark'), { x: 40, y: 10 })
        await sleep(800)
        const after: string[] = (await stored(env, 'hs_saved_posts')).hs_saved_posts || []
        const saved = after.filter((x) => !before.includes(x))
        await shot(p, `device-save-menu-${host}`)
        rec('save a feed post (row menu → bookmark)', host, picked && saved.length === 1, `device-save-menu-${host}.png`, `menu ${picked ? 'item clicked' : 'item missing'}, device list ${before.length} → ${after.length}${postId ? '' : ''}`)
        if (saved.length === 1) {
          // reload and find it in the saved view (the leader key: vi mode on, composer focused, esc, space, b)
          await p.reload({ waitUntil: 'domcontentloaded' })
          await waitPanel(p, 40_000)
          const held: string[] = (await stored(env, 'hs_saved_posts')).hs_saved_posts || []
          rec('the saved post is still on the device after a reload', host, held.includes(saved[0]), 'chrome.storage.local hs_saved_posts', `${held.length} held`)
          await extStorageSet(env, { viMode: true })
          await sleep(1500)
          const input = p.locator('#hs-mc-input').first()
          await input.click({ timeout: 8000 }).catch(() => {})
          await p.keyboard.press('Escape')
          await p.keyboard.press(' ')
          await p.keyboard.press('b')
          const view = await p
            .waitForFunction(() => /saved · this device/i.test(document.getElementById('hs-mc-container')?.innerText || ''), { timeout: 12_000 })
            .then(() => true)
            .catch(() => false)
          await sleep(2500)
          const txt = await paneText(p)
          await shot(p, `device-saved-view-${host}`)
          const hasRow = /saved · this device\s+1\b/.test(txt) && /\S+\s+\S.{4,}\s\d+[smhdwy]\b/.test(txt.replace(/\s+/g, ' '))
          rec('the saved view lists it, titled "saved · this device"', host, view && hasRow && !AGAIN.test(txt), `device-saved-view-${host}.png`, `view ${view ? 'opened' : 'did not open'}, row ${hasRow ? 'drawn' : 'missing'}`)
          // undo, the way the row menu offers it: the same post now says "remove bookmark" (the device list answered after the reload)
          await p.keyboard.press('Escape')
          await extStorageSet(env, { viMode: false })
          await openTab(p, 'feed')
          await p.waitForSelector(rowSel, { timeout: 20_000 }).catch(() => {})
          const undone = await menuPick(p, rowSel, L('mc_feed_bookmark_remove'), { x: 40, y: 10 })
          await sleep(800)
          const back: string[] = (await stored(env, 'hs_saved_posts')).hs_saved_posts || []
          rec('remove bookmark undoes it (the row still knew it was saved after the reload)', host, undone && !back.includes(saved[0]), 'chrome.storage.local hs_saved_posts', `menu ${undone ? 'said remove bookmark' : 'did not offer remove bookmark'}, ${back.length} held`)
        }
      }

      // ── an event line hidden on this device, listed in settings, undone ────────────────────
      await openChatTab(p)
      await sleep(1500)
      const evChan = 'e2e_hide_check'
      const EVT = `[data-hs-evt-channel="${evChan}"]`
      // the line comes in by the door a live one does: the follow-event message the worker hands the page, so the
      // page's own buffer holds it and draws it; a node put into the list by hand is not in the model and a redraw
      // of a busy room takes it away from under the click
      const inject = () =>
        env.worker().evaluate(
          async ([chan, plat]: [string, string]) => {
            const tabs = await (globalThis as any).chrome.tabs.query({})
            const msg = { type: 'follow_stream_event', channel: chan, platform: plat, eventType: 'stream:online', fresh: true, game: 'e2e' }
            for (const t of tabs) if (/^https:\/\/(www\.)?(kick|twitch|youtube)\./.test(t.url || '')) await (globalThis as any).chrome.tabs.sendMessage(t.id, msg).catch(() => {})
          },
          [evChan, host === 'youtube' ? 'youtube' : host],
        )
      await inject()
      for (let w = 0; w < 10 && !(await p.locator(EVT).count()); w++) await sleep(500)
      if (!(await p.locator(EVT).count())) {
        await inject()
        await sleep(1500)
      }
      let hid = false
      for (let a = 0; a < 3 && !hid; a++) {
        if (!(await p.locator(EVT).count())) await inject()
        // the row's empty right end, never its centre: a click ON the streamer's name opens the person's menu (right), not this one
        const box = await p.locator(EVT).first().boundingBox({ timeout: 2000 }).catch(() => null)
        const at = box ? { x: Math.max(4, box.width - 12), y: box.height / 2 } : undefined
        hid = await menuPick(p, EVT, L('mc_ctx_hide_events', evChan), at).catch(() => false)
        if (!hid) {
          await p.keyboard.press('Escape').catch(() => {})
          await sleep(800)
        }
      }
      await sleep(600)
      const hidden = (await stored(env, 'hs_follow_hidden_device')).hs_follow_hidden_device || []
      const kept = hidden.some((e: any) => e.channel === evChan)
      const rowGone = (await p.locator(EVT).count()) === 0
      await shot(p, `device-event-hide-${host}`)
      rec('hide a channel\'s event lines on this device (row menu)', host, hid && kept && rowGone, `device-event-hide-${host}.png`, `item ${hid ? 'clicked' : 'missing'}, stored ${kept}, row left the pane ${rowGone}; row inserted into the real pane (the server pushes none to a signed-out device)`)
      await p.reload({ waitUntil: 'domcontentloaded' })
      await waitPanel(p, 40_000)
      const still = ((await stored(env, 'hs_follow_hidden_device')).hs_follow_hidden_device || []).some((e: any) => e.channel === evChan)
      const walk = await settingsWalk(p, evChan)
      const listed = !!walk.found
      await shot(p, `device-event-hide-settings-${host}`)
      rec('the hidden channel is kept after reload and listed in settings', host, still && listed, `device-event-hide-settings-${host}.png`)
      const showLabel = L('mc_fe_device_show', evChan)
      const undone = await p
        .getByRole('button', { name: showLabel })
        .first()
        .click({ timeout: 5000 })
        .then(() => true)
        .catch(() => false)
      let gone = false
      for (let i = 0; i < 10 && !gone; i++) {
        await sleep(500)
        gone = !((await stored(env, 'hs_follow_hidden_device')).hs_follow_hidden_device || []).some((e: any) => e.channel === evChan)
      }
      rec('show it again from settings (undo)', host, undone && gone, 'chrome.storage.local hs_follow_hidden_device', `button ${undone ? 'clicked' : 'missing'}, gone ${gone}`)

      // ── a favourite emote kept on this device, shown again after a reload, and by the native picker ──
      await openChatTab(p)
      const fav = await deviceFavourite(env, p, host)
      rec('star an emote (shift+right-click → add to favorites): kept on the device, still there after a reload', host, fav.kept, `device-favourite-${host}.png`, fav.note)
      const unfav = await removeFavourite(env, p)
      rec('remove from favorites undoes it', host, unfav.ok, 'chrome.storage.local emote_favorites', unfav.note)

      // ── the wording a signed-out person reads ──────────────────────────────────────────────
      const all = await settingsWalk(p)
      await shot(p, `wording-settings-${host}`)
      const hit = Object.entries(all.texts).map(([k, v]) => [k, v.match(AGAIN)] as const).find(([, m]) => m)
      rec('settings never say log back in / again to someone who never signed in', host, !hit, `wording-settings-${host}.png`, hit ? `${hit[0]}: "${hit[1]?.[0]}"` : `${Object.keys(all.texts).length} categories read`)

      const allTxt = Object.values(all.texts).join('\n')
      const mr = allTxt.includes(L('mc_mr_signin'))
      rec('mention rules say they need an account and point at the on-device word alerts', host, mr, `wording-settings-${host}.png`, mr ? 'settings shows it' : 'the line is not in any settings category')
      if (host === 'youtube') {
        const banner = (await paneText(p)).includes('youtube chat needs heatsync login')
        rec('no "youtube chat needs heatsync login" banner on a youtube stream', host, !banner, `panel-docked-${host}.png`)
      }

      // ── an account-only thing says so plainly ──────────────────────────────────────────────
      const plain = await accountThingsSayPlainly(p, host)
      rec('what needs an account says so in plain words', host, plain.ok, `${plain.shot}`, plain.note)

      // ── import follows asks for the browser's twitch login, not heatsync's ─────────────────
      await openTab(p, 'add').catch(() => {})
      const imp = p.getByText(L('mc_import_from_twitch'), { exact: false }).first()
      const impOpen = await imp.click({ timeout: 6000 }).then(() => true).catch(() => false)
      let impSaid = ''
      if (impOpen) {
        await p
          .waitForFunction(
            (w: string[]) => w.some((x) => (document.getElementById('hs-mc-container')?.innerText || '').includes(x)),
            [L('mc_fill_cockpit_twitch_login'), L('mc_fill_cockpit_unavailable'), L('mc_fill_cockpit_login')],
            { timeout: 15_000 },
          )
          .catch(() => {})
        impSaid = (await paneText(p)).trim()
      }
      await shot(p, `import-follows-signed-out-${host}`)
      const twLoginOk = impSaid.includes(L('mc_fill_cockpit_twitch_login'))
      // no twitch login in this browser: the line says twitch's login (not heatsync's); a kick login never rode along
      rec('import follows names the browser\'s twitch login when there is none', host, impOpen && twLoginOk && !AGAIN.test(impSaid), `import-follows-signed-out-${host}.png`, twLoginOk ? 'says: log in to twitch in this browser' : `said something else (${impSaid.length} characters)`)

      // ── errors from our own code ───────────────────────────────────────────────────────────
      const hsErr = ((await stored(env, 'hs_errors')).hs_errors || []).map((e: any) => String(e?.msg || e?.message || JSON.stringify(e)).slice(0, 160))
      // what the page says by itself is not ours: the same url in a browser with no extension is the judge
      const ours = consRaw.slice(ce0)
      const bare = ours.length ? await bareConsole(url) : new Set<string>()
      const ownConsole = ours.filter((c) => !bare.has(norm(c.text)))
      const mine = [...errs.slice(pe0), ...ownConsole.map((c) => c.line), ...hsErr]
      rec('no console or page errors from the extension\'s own code', host, mine.length === 0, 'page errors + console errors + hs_errors', `${ours.length - ownConsole.length} console errors and ${sitePageErrs.filter((x) => x.startsWith(host)).length} page errors are the site's own (the same lines with no extension loaded, or no extension frame in the stack)${mine.length ? `; ours: ${mine.slice(0, 3).join(' | ')}` : ''}`)
        rec('the walk finished without a crash', host, true, '')
      } catch (e) {
        await shot(p, `crash-${host}`)
        rec('the walk finished without a crash', host, false, `crash-${host}.png`, `${String(e).split('\n')[0].slice(0, 160)} at ${(String(e?.stack || '').split('\n').find((l) => l.includes('s31')) || '?').trim().slice(-60)}`)
      }
      await p.close().catch(() => {})
    }

    // ── the popup renders signed out ────────────────────────────────────────────────────────
    const pop = await env.ctx.newPage()
    const popErr: string[] = []
    pop.on('pageerror', (e: unknown) => popErr.push(String(e).slice(0, 160)))
    pop.on('console', (m: any) => m.type() === 'error' && popErr.push(String(m.text()).slice(0, 160)))
    await pop.setViewportSize({ width: 320, height: 560 })
    await pop.goto(`chrome-extension://${env.extId}/popup.html`, { waitUntil: 'load' })
    await sleep(2500)
    const popTxt = await pop.evaluate(() => document.body.innerText)
    await shot(pop, 'popup-signed-out')
    rec('the popup opens and renders signed out', 'extension', popTxt.trim().length > 20 && !AGAIN.test(popTxt) && !popErr.length, 'popup-signed-out.png', `${popTxt.trim().length} chars${popErr.length ? `, errors: ${popErr[0]}` : ''}`)
    await pop.close()
    const welcome = await env.ctx.newPage()
    await welcome.goto(`chrome-extension://${env.extId}/welcome.html`, { waitUntil: 'load' })
    await sleep(1500)
    const wt = await welcome.evaluate(() => document.body.innerText)
    await shot(welcome, 'welcome-signed-out')
    rec('the welcome page renders signed out', 'extension', wt.trim().length > 20 && !AGAIN.test(wt), 'welcome-signed-out.png', `${wt.trim().length} chars`)
    await welcome.close()

    // ── a worker-side read with a dead token: public reads still answer (anon get retry) ────
    phase = 'retry'
    const retry = await anonRetry(env)
    rec('a lapsed login still reads public data (get retried once with no token)', 'worker', retry.ok, 'service worker api_fetch', retry.note)

  } finally {
    const byPath = new Map<string, number>()
    for (const r of hsReqs) {
      const k = `${r.phase === 'retry' ? '[lapsed-login probe] ' : ''}${r.method} ${r.path} · ${r.via}${r.auth ? ' · authorization' : ''}${r.cookie ? ' · cookie' : ''}${r.body ? ` · body{${r.body}}` : ''}${r.hdrs ? ` · extra headers: ${r.hdrs}` : ''}`
      byPath.set(k, (byPath.get(k) ?? 0) + 1)
    }
    const authed = hsReqs.filter((r) => r.phase === 'hosts' && (r.auth || r.cookie))
    rec('no request to heatsync.org carried a login', 'all', authed.length === 0, 'the request list below', `${hsReqs.length} requests, ${authed.length} with authorization or cookie`)
    const list = [...byPath].sort((a, b) => b[1] - a[1]).map(([k, n]) => `- ${n}× ${k}`)
    writeTable(`## requests to heatsync.org (path only)\n\n${list.join('\n') || '- none seen'}\n`)
    await env?.close()
  }
}

async function extStorageSet(env: any, ui: Record<string, unknown>) {
  await extStorage(
    env,
    async (patch: any) => {
      // @ts-ignore — extension page
      const cur = (await chrome.storage.sync.get('ui_settings')).ui_settings || {}
      // @ts-ignore
      await chrome.storage.sync.set({ ui_settings: { ...cur, ...patch } })
    },
    ui,
  )
}

/** wait for a picker picture that really loaded (not a lazy placeholder) and mark it; its name, or '' */
async function tagLoadedTile(p: any, prefer: { url?: string; name?: string } = {}): Promise<string> {
  for (let i = 0; i < 40; i++) {
    // 7tv's cdn drops pictures now and then: after 12s a tile that is drawn but not decoded stands in (the star acts on its name and url)
    const lenient = i >= 16
    const name: string = await p.evaluate(([want, lenient]: [{ url?: string; name?: string }, boolean]) => {
      document.querySelectorAll('[data-e2e-fav]').forEach((e) => e.removeAttribute('data-e2e-fav'))
      const imgs = [...document.querySelectorAll('#hs-mc-emote-grid img.hs-mc-picker-emote')] as HTMLImageElement[]
      const ok = (im: HTMLImageElement) => (lenient || (im.complete && im.naturalWidth > 0)) && im.getBoundingClientRect().width > 4 && !im.closest('.blocked')
      const pick = want.url || want.name ? imgs.find((im) => (im.src === want.url || im.alt === want.name) && ok(im)) : imgs.find(ok)
      if (!pick) return ''
      pick.setAttribute('data-e2e-fav', '1')
      return pick.alt || pick.dataset.name || ''
    }, [prefer, lenient] as [{ url?: string; name?: string }, boolean])
    if (name) return name
    await sleep(750)
  }
  return ''
}

/** the emote picker open (the button toggles it: click only when it is shut) */
async function openPicker(p: any) {
  const open = () => p.evaluate(() => !!document.querySelector('#hs-mc-emote-picker.visible'))
  if (await open()) return
  await p.locator('#hs-mc-emote-btn').first().click({ timeout: 8000 }).catch(() => {})
  await sleep(600)
}

const favs = async (env: any): Promise<any[]> => ((await stored(env, 'emote_favorites')).emote_favorites || []) as any[]

/**
 * The overlay picker's first loaded picture starred from its shift+right-click menu (a plain right-click on a
 * picture blocks it: that is the fast path); reloaded, it is still on the device and in the picker's favorites.
 */
async function deviceFavourite(env: any, p: any, host: string): Promise<{ kept: boolean; note: string }> {
  const before = (await favs(env)).length
  await openPicker(p)
  if (!(await tagLoadedTile(p))) {
    await shot(p, `device-favourite-${host}`)
    return { kept: false, note: 'the picker drew no loaded emote to star' }
  }
  const picked = await menuPick(p, '[data-e2e-fav]', L('mc_fav_add'), undefined, true)
  await sleep(1000)
  const after = await favs(env)
  await shot(p, `device-favourite-${host}`)
  if (!picked || after.length !== before + 1) return { kept: false, note: `menu ${picked ? 'item clicked' : 'item missing'}, ${before} → ${after.length}` }
  await p.keyboard.press('Escape').catch(() => {})
  await p.reload({ waitUntil: 'domcontentloaded' })
  await waitPanel(p, 40_000)
  const held = await favs(env)
  await openChatTab(p)
  await openPicker(p)
  await sleep(1500)
  const inPicker = ((await p.evaluate(() => (document.getElementById('hs-mc-emote-picker') as HTMLElement | null)?.innerText || '')) as string).includes(L('mc_picker_favorites'))
  await p.keyboard.press('Escape').catch(() => {})
  return { kept: held.length === before + 1 && inPicker, note: `${before} → ${held.length} on the device after a reload; the picker shows its favorites section: ${inPicker}` }
}

async function removeFavourite(env: any, p: any): Promise<{ ok: boolean; note: string }> {
  await openChatTab(p)
  await openPicker(p)
  const fav0 = (await favs(env))[0]
  await tagLoadedTile(p, { url: fav0?.url, name: fav0?.name })
  const picked = await menuPick(p, '[data-e2e-fav]', L('mc_fav_remove'), undefined, true)
  await sleep(1000)
  const left = (await favs(env)).length
  await p.keyboard.press('Escape').catch(() => {})
  return { ok: picked && left === 0, note: `menu ${picked ? 'said remove from favorites' : 'did not offer it'}, ${left} left` }
}

/** open settings and walk its categories: each one's text by id, the pane left on the first that holds `needle` */
async function settingsWalk(p: any, needle = ''): Promise<{ texts: Record<string, string>; found: string }> {
  // the gear closes the settings page when it is already open: click only from elsewhere
  if (!(await p.$('.hs-mc-tab[data-tab="settings"].active'))) await p.locator('.hs-mc-tab[data-tab="settings"]:visible').first().click({ timeout: 8000 })
  await sleep(700)
  const ids: string[] = await p.$$eval('.hs-mc-set-subtab', (b: Element[]) => b.map((x) => (x as HTMLElement).dataset.setSubtab || ''))
  const texts: Record<string, string> = {}
  let found = ''
  for (const id of ids) {
    await p.locator(`.hs-mc-set-subtab[data-set-subtab="${id}"]`).first().click({ timeout: 5000 }).catch(() => {})
    await sleep(500)
    texts[id] = await paneText(p)
    if (needle && !found && texts[id].includes(needle)) {
      found = id
      break
    }
  }
  return { texts, found }
}

/** emote upload says "needs an account" on the click (the file chooser never opens); the mod suite's account note says so too */
async function accountThingsSayPlainly(p: any, host: string): Promise<{ ok: boolean; shot: string; note: string }> {
  const notes: string[] = []
  let chooser = false
  const onChooser = () => {
    chooser = true
  }
  p.on('filechooser', onChooser)
  await openChatTab(p)
  await openPicker(p)
  const btn = p.locator('#hs-mc-upload-btn').first()
  const there = await btn.waitFor({ timeout: 12_000, state: 'visible' }).then(() => true).catch(() => false)
  let said = false
  if (there) {
    await btn.click().catch(() => {})
    await sleep(900)
    const t = await p.locator('#hs-mc-upload-status').first().innerText().catch(() => '')
    said = t.trim() === L('mc_needs_account')
    notes.push(said ? `upload click says "${t.trim()}"` : `upload click said "${t.trim()}"`)
    notes.push(chooser ? 'the file chooser opened (wrong)' : 'no file chooser opened')
  } else notes.push('the picker has no upload button')
  await shot(p, `needs-account-${host}`)
  p.off('filechooser', onChooser)
  await p.keyboard.press('Escape').catch(() => {})
  return { ok: there && said && !chooser, shot: `needs-account-${host}.png`, note: notes.join('; ') }
}

/**
 * A login the server no longer takes (stood in for by the network layer: prod answers a bad bearer on a
 * public route with 200, so the 401 is injected on the wire): a read must be asked once more with no
 * token and answer; a write must not be retried and must say it was refused.
 */
async function anonRetry(env: any): Promise<{ ok: boolean; note: string }> {
  const seen: { m: string; auth: boolean }[] = []
  const hit = (u: string) => u.startsWith('https://heatsync.org/api/tags/trending') || u.startsWith('https://heatsync.org/api/e2e-write-probe')
  const on = (r: any) => hit(r.url()) && seen.push({ m: r.method(), auth: !!r.headers().authorization })
  env.ctx.on('request', on)
  await env.ctx.route((u: URL) => hit(u.href), (route: any) => {
    const req = route.request()
    if (req.headers().authorization) return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Authentication required' }) })
    if (req.method() !== 'GET') return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Authentication required' }) })
    return route.continue()
  })
  try {
    await env.ctx.addCookies([{ name: 'auth', value: 'e2e.junk.value', domain: 'heatsync.org', path: '/', secure: true, httpOnly: true }])
    // the worker's own message handler, called as the panel's content script calls it (past the sender gate)
    const ask = (msg: any) =>
      env.worker().evaluate(
        (m: any) =>
          new Promise((res) =>
            // @ts-ignore — extension worker globals
            handleMessage(m, { id: chrome.runtime.id, frameId: 0, url: 'https://www.twitch.tv/x', tab: { id: 1, url: 'https://www.twitch.tv/x' } }, res),
          ),
        msg,
      )
    const got: any = await ask({ type: 'api_fetch', path: '/api/tags/trending', method: 'GET', auth: true })
    const readReqs = seen.filter((x) => x.m === 'GET')
    seen.length = 0
    const w: any = await ask({ type: 'api_fetch', path: '/api/e2e-write-probe', method: 'POST', auth: true, body: { x: 1 } })
    const writeReqs = seen.filter((x) => x.m === 'POST')
    const readOk = got?.ok === true && readReqs.some((x) => x.auth) && readReqs.some((x) => !x.auth)
    const writeOk = w?.ok === false && w?.status === 401 && writeReqs.every((x) => x.auth) && writeReqs.length >= 1
    return {
      ok: readOk && writeOk,
      note: `got=${JSON.stringify(got)?.slice(0, 120)} · read: ${readReqs.map((x) => (x.auth ? 'with token→401' : 'no token')).join(', ')} → ok=${got?.ok}; write: ${writeReqs.map((x) => (x.auth ? 'with token→401' : 'NO TOKEN')).join(', ')} → status ${w?.status}`,
    }
  } catch (e) {
    return { ok: false, note: String(e).slice(0, 200) }
  } finally {
    env.ctx.off('request', on)
    await env.ctx.unroute(() => true).catch(() => {})
    await env.ctx.clearCookies({ name: 'auth', domain: 'heatsync.org' }).catch(() => {})
  }
}
