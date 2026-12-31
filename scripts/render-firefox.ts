/**
 * The fixture-page render checks, in real Firefox (the MV2 add-on). The firefox twin of render-extension.ts's twitch,
 * kick and youtube legs, for the parts a person on Firefox touches first:
 *
 *   bun run test:render:firefox        (builds dist/firefox first)
 *   bun scripts/render-firefox.ts      (dist/firefox already built)
 *
 * Opt-in, like smoke-firefox.ts: it needs firefox, geckodriver, openssl and certutil, and is not in `bun test` or
 * the pre-push gate. Nothing leaves the box: lib/ff-web.ts answers every host the add-on talks to from one local
 * server (pages, the twitch irc socket, a stand-in heatsync.org that files emote tickets in memory).
 *
 * What it proves, per platform: the background page is alive and the panel docks on the fixture page with its
 * composer and its emote picker. On twitch, with rows streamed in over the irc socket: rows draw; hovering a row draws
 * copy then reply; copy puts the clean line on the clipboard; a badge hover shows a tooltip with text; a line that
 * arrives with an emote ticket draws the picked emote and copies without the ticket; and a send from a signed-out
 * heatsync (the profile has no login) files its pick, puts the ticket on the wire, and the echo draws the pick.
 * Add-on errors are counted at the end of each leg.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { OUT, sleep } from './e2e/lib'
import { KEY, type Session, startSession } from './e2e/s30-driver'
import { haveCertTools, startFixtureWeb } from './lib/ff-web'
import { assertFirefoxBuilt, FF_EXT_DIR } from './lib/firefox'
import { stacked, stripProblem, type Measure } from './render/send-strip-height'
import { encodeTicket, stripWireMarks, ticketId } from '../src/lib/emote-ticket.js'

const EL = 'element-6066-11e4-a52e-4f735466cecf'
const EN = JSON.parse(readFileSync(join(import.meta.dir, '..', 'src', '_locales', 'en', 'messages.json'), 'utf8'))
const CH = 'probechan'
const failures: string[] = []
const ok = (m: string) => console.log(`✓ ${m}`)
const bad = (m: string, detail?: unknown) => {
  failures.push(m)
  console.log(`✗ ${m}${detail === undefined ? '' : ` ${JSON.stringify(detail).slice(0, 300)}`}`)
}
const check = (cond: unknown, good: string, wrong: string, detail?: unknown) => (cond ? ok(good) : bad(wrong, detail))

async function until<T>(f: () => Promise<T> | T, ms = 20_000, every = 300): Promise<T | undefined> {
  const t0 = Date.now()
  for (;;) {
    const v = await Promise.resolve(f()).catch(() => undefined)
    if (v) return v
    if (Date.now() - t0 > ms) return undefined
    await sleep(every)
  }
}

if (!process.env.FF_EXT_DIR) assertFirefoxBuilt()
const EXT = process.env.FF_EXT_DIR || FF_EXT_DIR
if (!haveCertTools()) {
  console.log('! SKIPPED: openssl and certutil (nss-tools) are needed for the fixture web\'s certificate')
  process.exit(0)
}

const deadline = setTimeout(() => {
  console.error('✗ firefox render run exceeded 8 min: killed')
  process.exit(124)
}, 8 * 60_000)
deadline.unref()

/** the text of the system clipboard, read in firefox's own process */
const clipboard = (s: Session) =>
  s.ff.privileged<string>(`
    const t = Cc['@mozilla.org/widget/transferable;1'].createInstance(Ci.nsITransferable)
    t.init(null)
    t.addDataFlavor('text/plain')
    Services.clipboard.getData(t, Services.clipboard.kGlobalClipboard)
    const d = {}
    t.getTransferData('text/plain', d)
    return d.value.QueryInterface(Ci.nsISupportsString).data`)

const clearClipboard = (s: Session) => s.ff.privileged<void>('Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString("")')

/** move the pointer over the element (after scrolling it into view), the way a person hovers */
async function hover(s: Session, css: string, o: { text?: string; last?: boolean } = {}) {
  const id = await s.main.el(css, o)
  const at = await s.ff.page<{ x: number; y: number }>(
    `arguments[0].scrollIntoView({ block: 'center' })
     const r = arguments[0].getBoundingClientRect()
     return { x: Math.round(r.left + Math.min(r.width / 2, 120)), y: Math.round(r.top + r.height / 2) }`,
    [{ [EL]: id }],
  )
  const mouse = (actions: unknown[]) =>
    s.ff.wd('POST', '/actions', { actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions }] })
  // away first, so the move is an entry, not a no-op
  await mouse([{ type: 'pointerMove', origin: 'viewport', x: 2, y: 2 }])
  await mouse([{ type: 'pointerMove', origin: 'viewport', x: at.x - 4, y: at.y }])
  await mouse([{ type: 'pointerMove', origin: 'viewport', x: at.x, y: at.y }])
  await s.ff.wd('DELETE', '/actions')
}

const hasTicketMarks = (t: string) => [...t].some((c) => (c.codePointAt(0) ?? 0) >= 0xe0000 && (c.codePointAt(0) ?? 0) < 0xe0200)

/** the panel's docked box and what is in it, as a person sees it */
const dock = (s: Session) =>
  s.main.evaluate(() => {
    const c = document.getElementById('hs-mc-container')
    const r = c?.getBoundingClientRect()
    return {
      box: r ? [Math.round(r.width), Math.round(r.height)] : null,
      shown: !!c && getComputedStyle(c).display !== 'none' && !!r && r.width > 100 && r.height > 100,
      input: !!document.getElementById('hs-mc-input'),
      pickerBtn: !!document.getElementById('hs-mc-emote-btn'),
    }
  })

async function pickerOpens(s: Session, label: string) {
  // the composer bar starts hidden until someone types: a click on the input reveals it
  await s.main.click('#hs-mc-input').catch(() => {})
  await s.main.evaluate(() => document.getElementById('hs-mc-emote-btn')?.click())
  const open = await until(() => s.main.evaluate(() => !!document.getElementById('hs-mc-emote-picker')?.classList.contains('visible')), 10_000)
  check(open, `${label}: the emote picker opens`, `${label}: the emote picker never opened`)
  await s.main.evaluate(() => document.getElementById('hs-mc-emote-btn')?.click())
}

async function leg(name: string, url: string, run: (s: Session, web: ReturnType<typeof startFixtureWeb>) => Promise<void>, seed: Record<string, unknown>, webOpts: Parameters<typeof startFixtureWeb>[0] = {}) {
  console.log(`\n── firefox ${name} ──`)
  const web = startFixtureWeb(webOpts)
  // a catalog emote no room holds: Tab finds it through heatsync's catalog search, and a send of it is a pick
  web.ffz.push({ id: 991, name: 'SENDPICK' })
  const t0 = Date.now()
  const s = await startSession(EXT, { profile: web.profile, prefs: web.prefs })
  try {
    const bg = await s.ext<boolean>("const w = await browser.runtime.getBackgroundPage(); return !!w && !!w.document")
    check(bg, `${name}: the background page is loaded`, `${name}: no background page`)
    await s.store(seed)
    if (name === 'twitch') await s.main.goto('https://www.twitch.tv/__prime')
    await s.main.goto(url)
    const up = await until(() => s.main.evaluate(() => !!document.getElementById('hs-mc-input')), 60_000, 500)
    if (!up) {
      bad(`${name}: the panel never mounted`, await dock(s))
      await s.main.shot(`ff-render-${name}-nopanel`).catch(() => {})
      return
    }
    const d = await dock(s)
    check(d.shown && d.input, `${name}: the panel docks (${d.box?.join('x')}) with its composer`, `${name}: the panel is not docked`, d)
    await run(s, web)
    const errs = await s.ff.addonErrors()
    check(!errs.length, `${name}: the add-on logged no errors`, `${name}: the add-on logged errors`, errs.slice(0, 3))
  } catch (e) {
    bad(`${name}: ${String(e).slice(0, 300)}`)
    await s.main.shot(`ff-render-${name}-fail`).catch(() => {})
  } finally {
    await s.close()
    web.stop()
    console.log(`  · ${name}: ${((Date.now() - t0) / 1000).toFixed(0)}s`)
  }
}

const channels = { heatsync_multichat: { channels: [{ id: CH, twitch: CH, kick: '', youtube: '' }] }, user_info: { username: 'probeuser' } }

await leg(
  'twitch',
  `https://www.twitch.tv/${CH}`,
  async (s, web) => {
    check(await until(() => web.frames.some((f) => f.startsWith('PASS oauth:')) && web.frames.includes(`JOIN #${CH}`), 30_000), 'twitch: the irc socket handshakes and joins', 'twitch: the irc socket never joined', web.frames.slice(0, 6))
    const say = (user: string, uid: number, id: string, text: string) =>
      web.push(`@display-name=${user};color=#FFFF00;user-id=${uid};id=${id} :${user}!x@x.tmi.twitch.tv PRIVMSG #${CH} :${text}\r\n`)
    const rowOf = (txt: string) => `#hs-mc-messages .hs-mc-msg`
    const row = (txt: string) => s.main.el(rowOf(txt), { text: txt }, 20_000)

    // rows
    say('chatterbox', 900, 'm-1', 'hello from a viewer')
    check(await row('hello from a viewer').then(() => true, () => false), 'twitch: a streamed line draws a row', 'twitch: the streamed line never drew')

    // hover: copy then reply, nothing else
    await hover(s, rowOf(''), { text: 'hello from a viewer' })
    const btns = await until(async () => {
      const b = await s.main.evaluate(() => {
        const r = [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg')].find((x) => /hello from a viewer/.test(x.textContent || ''))
        return [...(r?.querySelectorAll('button') || [])].filter((b) => !b.closest('.hs-mod-toolbar') && getComputedStyle(b).display !== 'none').map((b) => b.className)
      })
      return b.length ? b : undefined
    }, 8000)
    check(btns?.join() === 'hs-mc-hover-copy,hs-mc-hover-reply', 'twitch: hover draws copy then reply', 'twitch: hover did not draw copy then reply', btns)

    // copy: the clean line lands on the clipboard
    await clearClipboard(s)
    await s.main.click('.hs-mc-hover-copy')
    const copied = await until(async () => (await clipboard(s)) || undefined, 8000)
    check(copied === 'hello from a viewer', 'twitch: copy puts exactly the line on the clipboard', 'twitch: copy put the wrong text on the clipboard', copied)

    // a reply whose first copy came without its reply tags (the second copy has them): the late context repairs the DRAWN
    // row, the bar, the cut @name and the red of a reply to you (nl_kripp 12-29)
    const replyTags = (to: string) => `;reply-parent-msg-id=m-1;reply-parent-user-id=900;reply-parent-user-login=${to};reply-parent-display-name=${to};reply-parent-msg-body=hello\\sfrom\\sa\\sviewer`
    const sayReply = (id: string, text: string, to = '') =>
      web.push(`@display-name=ennortix;color=#FFFF00;user-id=901;id=${id}${to ? replyTags(to) : ''} :ennortix!x@x.tmi.twitch.tv PRIVMSG #${CH} :${text}\r\n`)
    const replyRow = (id: string) =>
      s.main.evaluate(
        (id: string) => {
          const r = document.querySelector(`#hs-mc-messages > .hs-mc-msg[data-msg-id="${id}"]`) as HTMLElement | null
          return r ? { bar: !!r.querySelector('.hs-mc-reply-ctx'), words: ((r.querySelector(':scope > .hs-mc-text') as HTMLElement | null)?.innerText || '').trim(), cls: r.className } : null
        },
        id,
      )
    for (const [what, id, text, to, words, red] of [
      ['an emote-only reply to you', 'lr-1', 'Kappa', 'probeuser', 'Kappa', true],
      ['a reply to another chatter', 'lr-2', '@chatterbox he meant minecraft shaders', 'chatterbox', 'he meant minecraft shaders', false],
      ['a reply to you with the @name in its words', 'lr-3', '@probeuser breathe.', 'probeuser', 'breathe.', true],
    ] as Array<[string, string, string, string, string, boolean]>) {
      sayReply(id, text)
      const first = await until(() => replyRow(id).then((r) => r || undefined), 20_000)
      check(!!first && !first.bar, `twitch: ${what} has no bar before its reply tags arrive`, `twitch: ${what} drew a bar with no reply tags`, first)
      const late = await until(async () => {
        sayReply(id, text, to)
        const r = await replyRow(id)
        return r?.bar ? r : undefined
      }, 20_000)
      check(!!late && late.words === words && (!red || /hs-fill-red/.test(late.cls)), `twitch: ${what}: the late reply context drew the bar, cut the @name${red ? ', wore the red' : ''}`, `twitch: ${what}: the late reply context did not repair the row`, late)
    }

    // badges: user 77 carries a heatsync badge from the cosmetics batch (a mark after the name, its hover text on the
    // element); a twitch badge hovered shows the 4x tooltip with its name and a source chip
    for (let i = 0; i < 4; i++) {
      say('badged', 77, `b-${i}`, `badge line ${i}`)
      await sleep(300)
    }
    const mark = await until(
      () => s.main.evaluate(() => (document.querySelector('#hs-mc-messages .hs-mc-user + .hs-badge[data-badge="early_supporter"]') as HTMLElement | null)?.title || ''),
      15_000,
    )
    check(mark?.includes(' — '), `twitch: the heatsync badge draws after the name ("${mark}")`, 'twitch: no heatsync badge drew on a row from the cosmetics batch', web.requests.filter((r) => /paints|cosmetic/.test(r)))
    await s.main.evaluate(() => {
      const img = document.createElement('img')
      img.className = 'hs-mc-badge-img'
      img.id = 'ff-badge'
      img.src = 'https://static-cdn.jtvnw.net/badges/v1/g/1'
      img.alt = img.title = 'Verified'
      img.width = img.height = 18
      img.style.cssText = 'position:fixed;left:200px;top:300px;z-index:2147483000'
      document.body.appendChild(img)
    })
    await hover(s, '#ff-badge')
    const tip = await until(
      () => s.main.evaluate(() => {
        const t = document.getElementById('hs-badge-tooltip')
        return t?.classList.contains('visible') ? `${(t.querySelector('.tooltip-name')?.textContent || '').trim()} + ${(t.querySelector('.tooltip-source')?.textContent || '').trim()}` : ''
      }),
      6000,
    )
    check(tip === 'Verified + Twitch', `twitch: the badge tooltip reads "${tip}"`, 'twitch: the badge tooltip is not "Verified + Twitch"', tip)

    // a line that arrives carrying a ticket draws the picked emote, and copies clean
    const n = 5151
    web.tickets.set(ticketId(n), { PICKME: { p: 'hs', id: 'pm1', url: '/emote/pickme.png' } })
    say('chatterbox', 900, 'm-t', `look PICKME${encodeTicket(n)}`)
    const drew = await until(
      () => s.main.evaluate(() => {
        const r = [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg')].find((x) => /look/.test(x.textContent || ''))
        return [...(r?.querySelectorAll('img') || [])].some((i) => (i as HTMLImageElement).src.endsWith('/emote/pickme.png'))
      }),
      15_000,
    )
    check(drew, 'twitch: a ticketed line draws the picked emote', 'twitch: the ticketed line never drew its picked emote')
    const ticketText = await s.main.evaluate(() => [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg')].find((x) => /look/.test(x.textContent || ''))?.textContent || '')
    check(!hasTicketMarks(ticketText), 'twitch: the ticket marks are not in the row', 'twitch: the row still holds the ticket marks', ticketText)
    await clearClipboard(s)
    await hover(s, rowOf(''), { text: 'look' })
    await s.main.click('.hs-mc-hover-copy')
    const copied2 = await until(async () => (await clipboard(s)) || undefined, 8000)
    check(copied2 === 'look PICKME', 'twitch: a ticketed line copies clean', 'twitch: a ticketed line copied with the ticket on it', copied2)

    // a sender's pick told live: the server files what a line was sent with and tells the room over its socket
    // (chat:refs); the line on screen redraws with it, signed in or not
    say('chatterbox', 900, 'lp-1', 'yo LIVEPICK')
    await row('yo LIVEPICK')
    check(await until(() => web.hsSockets() > 0, 20_000), 'twitch: the add-on is connected to the heatsync socket', 'twitch: the add-on never connected to the heatsync socket')
    web.pushHeatsync({ type: 'chat:refs', platform: 'twitch', channel: CH, messageId: 'lp-1', refs: { LIVEPICK: { p: 'hs', id: 'lp1', url: '/emote/livepick.png' } } })
    const live = await until(
      () => s.main.evaluate(() => {
        const r = [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg')].find((x) => /yo/.test(x.textContent || ''))
        return [...(r?.querySelectorAll('img') || [])].some((i) => (i as HTMLImageElement).src.endsWith('/emote/livepick.png'))
      }),
      10_000,
    )
    check(live, 'twitch: a live pick (chat:refs) redraws the line with the picked emote', 'twitch: the live pick never reached the line on screen')

    // a send from a signed-out heatsync: the pick is filed, the ticket rides the line, the echo draws it
    await s.main.click('#hs-mc-input')
    await s.main.type('hi SENDP')
    await s.main.keys('#hs-mc-input', KEY.tab)
    await sleep(400)
    const chip = await s.main.evaluate(() => !!document.querySelector('#hs-mc-input img.hs-input-emote'))
    check(chip, 'twitch: Tab completes a catalog emote into a chip', 'twitch: Tab drew no emote chip in the composer')
    await s.main.keys('#hs-mc-input', KEY.enter)
    const sent = await until(() => web.frames.find((f) => f.startsWith('PRIVMSG') && f.includes('hi ')), 15_000)
    check(!!sent, 'twitch: Enter puts the line on the wire', 'twitch: Enter sent nothing', web.frames.slice(-4))
    if (sent) {
      const wire = sent.replace(/^PRIVMSG #\S+ :/, '')
      const { text, ticket } = stripWireMarks(wire)
      check(ticket !== null && web.tickets.has(ticketId(ticket)), `twitch: the line carries a ticket the server filed (${text.trim()})`, 'twitch: the line carries no filed ticket', { wire, ticket, filed: [...web.tickets.keys()] })
      const filed = web.posted.at(-1)?.body?.refs
      check(filed && Object.keys(filed).includes('SENDPICK'), 'twitch: the ticket holds the pick', 'twitch: the ticket does not hold the pick', web.posted.at(-1))
      const echoed = await until(
        () => s.main.evaluate(() => {
          const rows = [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg')].filter((x) => /probeuser/.test(x.textContent || ''))
          return rows.some((r) => [...r.querySelectorAll('img')].some((i) => (i as HTMLImageElement).src.includes('/emote/991/')))
        }),
        15_000,
      )
      check(echoed, 'twitch: your own echo draws the picked emote', 'twitch: your echo did not draw the picked emote')
    }
    await pickerOpens(s, 'twitch')

    // a tab's edit panel saved after a sync swapped the tab's object under it (another device saving its tabs):
    // the save goes through and says nothing about "already added" (it once found the tab itself as the duplicate)
    await s.main.click(`.hs-mc-tab[data-tab="${CH}"]`, { right: true })
    await s.main.click('#hs-mc-ctx-menu [role="menuitem"]', { text: `^${EN.mc_ctx_edit.message}$` })
    check(await s.main.has('#hs-mc-messages input.hs-mc-ch-input'), 'twitch: the tab menu opens the edit panel', 'twitch: the edit panel never opened')
    await s.store({ heatsync_multichat: { channels: [{ id: CH, twitch: CH, kick: '', youtube: '' }] } })
    await sleep(800)
    await s.main.click('#hs-mc-messages button', { text: '^save$' })
    await sleep(1200)
    const err = await s.main.evaluate(() => {
      const e = document.querySelector('#hs-mc-messages [role="alert"]') as HTMLElement | null
      return e && e.style.display !== 'none' ? e.textContent || '' : ''
    })
    check(!err, 'twitch: saving the edit panel after a sync is accepted', `twitch: saving the edit panel was refused: ${err}`)
  },
  channels,
)

for (const [name, url, host] of [
  ['kick', 'https://kick.com/renderkick', 'kick'],
  ['youtube', 'https://www.youtube.com/watch?v=RENDERLIVEXX', 'youtube'],
] as const) {
  const seedChan = host === 'kick' ? { id: 'renderkick', twitch: '', kick: 'renderkick', youtube: '' } : { id: 'renderlive', twitch: '', kick: '', youtube: 'RENDERLIVEXX' }
  await leg(name, url, async (s) => pickerOpens(s, name), { heatsync_multichat: { channels: [seedChan] }, user_info: { username: 'probeuser' } })
}

// the [T] [K] [Y] chips are level with the box they sit beside: one channel on three platforms is a tab with three
// legs, so the strip shows without a login. Measured as firefox lays it out, at the window's own width and at a
// phone's (firefox keeps a floor on a window's width, so the width read back is the one named in the line)
await leg(
  'send chips',
  `https://www.twitch.tv/${CH}`,
  async (s) => {
    const read = (): Promise<Measure | null> =>
      s.main.evaluate(() => {
        const r = (el: Element) => {
          const b = el.getBoundingClientRect()
          return { top: Math.round(b.top * 100) / 100, bottom: Math.round(b.bottom * 100) / 100, height: Math.round(b.height * 100) / 100, width: Math.round(b.width * 100) / 100 }
        }
        const strip = document.getElementById('hs-mc-send-strip')
        const input = document.getElementById('hs-mc-input')
        if (!strip || strip.hidden || !input) return null
        const sb = strip.getBoundingClientRect()
        const inner = { top: sb.top + strip.clientTop, bottom: sb.top + strip.clientTop + strip.clientHeight, height: strip.clientHeight }
        return { panelW: Math.round(document.getElementById('hs-mc-inputbar')!.getBoundingClientRect().width), strip: r(strip), inner, input: r(input), chips: [...strip.querySelectorAll('.hs-mc-send-chip')].map(r) }
      })
    const m0 = await until(async () => (await read()) || undefined, 30_000, 500)
    check(!!m0 && m0.chips.length === 3, 'send chips: a three-platform tab draws three chips', 'send chips: the strip never drew three chips', m0)
    for (const [name, w] of [['desktop', 1500], ['phone', 390]] as const) {
      await s.ff.wd('POST', '/window/rect', { width: w, height: 900 })
      await sleep(1200)
      const m = await read()
      const at = await s.main.evaluate(() => `${innerWidth}px window`)
      if (!m) {
        bad(`send chips (${name}): the strip is gone`)
        continue
      }
      if (stacked(m)) {
        console.log(`  · send chips (${name}, ${at}): the panel is ${m.panelW}px, too narrow for the chips beside the box (not compared)`)
        continue
      }
      const why = stripProblem(m)
      check(!why, `send chips (${name}, ${at}): chips top ${m.strip.top} bottom ${m.strip.bottom} h ${m.strip.height} = box top ${m.input.top} bottom ${m.input.bottom} h ${m.input.height}`, `send chips (${name}, ${at}): not the box's height: ${why}`, m)
    }
  },
  { heatsync_multichat: { channels: [{ id: CH, twitch: CH, kick: 'renderkick', youtube: 'RENDERLIVEXX' }] }, user_info: { username: 'probeuser' } },
)

// "follow on twitch" / "follow on kick" / "subscribe on youtube": a card shows a link only for a platform the person
// has, each a plain link to their own page; a followers-only refusal carries the room's twitch link
const FOLLOW_YT = `UC${'a'.repeat(22)}`
await leg(
  'follow links',
  `https://www.twitch.tv/${CH}`,
  async (s, web) => {
    check(await until(() => web.frames.includes(`JOIN #${CH}`), 30_000), 'follow links: the irc socket joins', 'follow links: the irc socket never joined', web.frames.slice(0, 6))
    const say = (user: string, uid: number, id: string) =>
      web.push(`@display-name=${user};color=#FFFF00;user-id=${uid};id=${id} :${user}!x@x.tmi.twitch.tv PRIVMSG #${CH} :hi from ${user}\r\n`)
    const linksOf = () =>
      s.main.evaluate(() =>
        [...document.querySelectorAll('#hs-mc-messages .hs-card .hs-card-actions a[data-hs-follow-link]')].map((a) => ({
          platform: (a as HTMLElement).dataset.hsFollowLink,
          href: a.getAttribute('href'),
          target: a.getAttribute('target'),
          rel: a.getAttribute('rel'),
          text: (a.textContent || '').trim(),
        })),
      )
    const openCard = async (user: string, uid: number, id: string) => {
      say(user, uid, id)
      await s.main.el(`#hs-mc-messages .hs-mc-user[data-username="${user}"]`, {}, 20_000)
      await s.main.click(`#hs-mc-messages .hs-mc-user[data-username="${user}"]`)
      await s.main.el('#hs-mc-messages .hs-card', {}, 15_000)
    }
    await openCard('streamer', 11, 'f1')
    const all = await until(async () => {
      const l = await linksOf()
      return l.length ? l : undefined
    }, 15_000)
    const want = [
      ['twitch', 'https://www.twitch.tv/streamer', 'follow on twitch'],
      ['kick', 'https://kick.com/streamer_k', 'follow on kick'],
      ['youtube', `https://www.youtube.com/channel/${FOLLOW_YT}`, 'subscribe on youtube'],
    ]
    check(JSON.stringify((all || []).map((l) => [l.platform, l.href, l.text])) === JSON.stringify(want), 'follow links: a streamer with all three shows all three, each to their own page', 'follow links: the card did not show exactly the three links', all)
    check((all || []).every((l) => l.target === '_blank' && /noopener/.test(l.rel || '')), 'follow links: each is a plain link to a new tab with rel noopener', 'follow links: a link is not a noopener new-tab link', all)
    await s.main.evaluate(() => document.querySelector('#hs-mc-messages .hs-card')?.remove())

    await openCard('kickonly', 12, 'f2')
    const one = await until(async () => {
      const l = await linksOf()
      return l.length ? l : undefined
    }, 15_000)
    check(one?.length === 1 && one[0].platform === 'kick' && one[0].href === 'https://kick.com/kick-only', 'follow links: a streamer with only kick shows only the kick link', 'follow links: a kick-only streamer did not show only the kick link', one)

    web.push(`@msg-id=msg_followersonly :tmi.twitch.tv NOTICE #${CH} :This room is in 10 minutes followers-only mode.\r\n`)
    const seen = await until(
      () => s.main.evaluate(() => {
        const a = document.querySelector('.hs-notif-follow-needed a[data-hs-follow-link]')
        return a ? { href: a.getAttribute('href'), rel: a.getAttribute('rel'), target: a.getAttribute('target') } : null
      }),
      15_000,
    )
    check(seen?.href === `https://www.twitch.tv/${CH}` && seen.target === '_blank' && /noopener/.test(seen.rel || ''), 'follow links: a followers-only refusal carries the room\'s twitch link', 'follow links: the followers-only refusal carried no twitch link', seen)
  },
  channels,
  {
    cards: {
      streamer: { id: 11, username: 'streamer', twitch_username: 'streamer', kick_username: 'streamer_k', youtube_channel_id: FOLLOW_YT, display_name: 'streamer' },
      kickonly: { id: 12, username: 'kickonly', kick_username: 'kick-only', display_name: 'kickonly' },
    },
  },
)

// ── firefox's own sidebar: the chat opened by the popup's button, as a person opens it ──
// The sidebar's page has no tab under it: its room, its rows and its listeners all come down its port from the
// background page. Read from another of the add-on's pages (same process, browser.extension.getViews).
{
  console.log('\n── firefox sidebar ──')
  const web = startFixtureWeb()
  const t0 = Date.now()
  const s = await startSession(EXT, { profile: web.profile, prefs: web.prefs })
  try {
    await s.store({ heatsync_multichat: { channels: [{ id: CH, twitch: CH, kick: '', youtube: '' }] } })
    // store left the add-on's popup page in front, in a tab: its button is pressed there
    const label = EN.popup_btn_sidebar.message
    const shown = await s.ff.page<boolean>("const b = document.getElementById('sidebar-btn'); return !!b && !b.hidden && b.textContent === arguments[0]", [label])
    check(shown, `sidebar: the popup shows "${label}"`, 'sidebar: the popup shows no sidebar button')
    const btn = await s.ff.page<Record<string, string>>("return document.getElementById('sidebar-btn')")
    await s.ff.wd('POST', `/element/${btn[EL]}/click`, {})
    const open = await until(() => s.ff.privileged<boolean>("return Services.wm.getMostRecentWindow('navigator:browser').SidebarController.isOpen"), 10_000)
    check(open, "sidebar: pressing it opens firefox's sidebar", 'sidebar: pressing it opened nothing')
    // the popup closed itself: come back to the first tab, then open one of the add-on's pages to read the sidebar from
    await s.main.front()
    const id = JSON.parse(readFileSync(join(EXT, 'manifest.json'), 'utf8')).browser_specific_settings.gecko.id
    const host = await s.ff.privileged<string>('return WebExtensionPolicy.getByID(arguments[0]).mozExtensionHostname', [id])
    await s.newTab()
    await s.ff.goto(`moz-extension://${host}/welcome.html`)
    const view = <T>(body: string) => s.ff.page<T>(`const v = browser.extension.getViews({ type: 'sidebar' })[0]; if (!v) return null; const d = v.document; ${body}`)
    const drawn = await until(() => view<boolean>("return !!d.getElementById('hs-mc-input')"), 30_000, 500)
    check(drawn, 'sidebar: the chat draws in it, composer and all', 'sidebar: the chat never drew in the sidebar')
    const joined = await until(() => web.frames.includes(`JOIN #${CH}`), 30_000)
    check(joined, 'sidebar: its room is joined through the background page, no twitch tab open', "sidebar: the sidebar's room was never joined", web.frames.slice(0, 6))
    web.push(`@display-name=Alice;color=#FF4500;user-id=5;id=sb1 :alice!x@x.tmi.twitch.tv PRIVMSG #${CH} :hello from the sidebar\r\n`)
    const row = await until(() => view<boolean>("return (d.getElementById('hs-mc-messages')?.textContent || '').includes('hello from the sidebar')"), 20_000)
    check(row, 'sidebar: a line said in the room reaches it', 'sidebar: a line said in the room never reached it')
    await view("[...d.querySelectorAll('button')].find((b) => /^skip/i.test(b.textContent.trim()))?.click(); return 1")
    await sleep(600)
    await s.ff.wd('POST', '/moz/context', { context: 'chrome' })
    const png = await s.ff.wd<string>('GET', '/screenshot').finally(() => s.ff.wd('POST', '/moz/context', { context: 'content' }))
    mkdirSync(OUT, { recursive: true })
    writeFileSync(join(OUT, 'ff-sidebar.png'), Buffer.from(png, 'base64'))
    const errs = await s.ff.addonErrors()
    check(!errs.length, 'sidebar: the add-on logged no errors', 'sidebar: the add-on logged errors', errs.slice(0, 3))
  } catch (e) {
    bad(`sidebar: ${String(e).slice(0, 300)}`)
  } finally {
    await s.close()
    web.stop()
    console.log(`  · sidebar: ${((Date.now() - t0) / 1000).toFixed(0)}s`)
  }
}

console.log(`\nartifacts: ${OUT}`)
if (failures.length) {
  console.error(`\n✗ ${failures.length} firefox render check${failures.length === 1 ? '' : 's'} FAILED:\n  ${failures.join('\n  ')}`)
  process.exit(1)
}
console.log('\n✓ firefox render checks passed')
process.exit(0)
