/**
 * s17 — a chatter muted and blocked from their name's right-click menu, with the same stream
 * open in a second tab. Mute and block live in the background and reach the other tab as a
 * message, not a reload; both tabs have to follow at once.
 *
 *   bun scripts/e2e/run.ts --only s17
 *
 * Two pages on one busy twitch channel. A chatter on screen in both:
 *   - muted from page 1: every row of theirs blanked on both pages, no one else's row touched
 *     (a reply to them included), the mute saved
 *   - unmuted from page 2: their rows readable again on both pages, the mute gone
 *   - blocked from page 1: their rows gone from both pages, the block saved
 *   - unblocked from page 2 by typing /block (no row of theirs is left to right-click): back
 *     on both pages, the block gone
 *   - chat kept flowing; nothing threw on the page, the console, or the add-on's error log
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bad, badAs, extStorage, info, launch, liveChannels, ok, panel, ringSince, ROOT, rowsFlow, scenario, shot, sleep, waitPanel, watchErrors } from './lib'

const EN = JSON.parse(readFileSync(join(ROOT, 'src', '_locales', 'en', 'messages.json'), 'utf8'))
const L = (k: string) => EN[k].message as string
// A mute or block is applied after a round trip to heatsync (the name is resolved to its linked
// accounts first), and reaches the other tab as a message after that: how long both take is the
// network's to say. A single read at a fixed 4s went red twice on a hosted runner over a build
// that passes here every time (2026-11-18). So a step is read until it holds, and has to still
// hold a moment later, or is reported as it stands at the deadline.
const FOLLOW_MAX_MS = 20_000
const HOLD_MS = 1000
const MENU_TRIES = 3

type Rows = { theirs: number; mutedTheirs: number; mutedOthers: string[]; replies: number; elsewhere: number; notices: number }

/**
 * The pane's rows, by author (never the reply bar's @name). With `plat`, only that platform's rows
 * are theirs: a block is scoped to the platform it was made on (user-key.js), so a kick chatter of the
 * same handle (a merged tab carries the stream's kick leg) is another person, counted in `elsewhere`.
 * A system line that names them ("<name> timed out for 600s") is no row of theirs: a block hides what
 * a person says, a mod's notice about them is the room's (nightly 12-12: 16 of them came back on a reload,
 * from the history, with the block in storage) — counted in `notices`.
 */
export function rows(p: any, who: string, plat?: string): Promise<Rows> {
  return p.evaluate(([who, plat]: [string, string | undefined]) => {
    const out = { theirs: 0, mutedTheirs: 0, mutedOthers: [] as string[], replies: 0, elsewhere: 0, notices: 0 }
    for (const r of document.querySelectorAll('#hs-mc-messages .hs-mc-msg')) {
      const a = r.querySelector('.hs-mc-user:not(.hs-mc-reply-user)') as HTMLElement | null
      if (!a) continue
      const u = (a.dataset.username || '').toLowerCase()
      const muted = r.classList.contains('hs-mc-muted')
      if (r.querySelector('.hs-mc-reply-user')) out.replies++
      if (r.classList.contains('hs-mc-system')) {
        if (u === who) out.notices++
        continue
      }
      if (u === who && plat && a.dataset.platform !== plat) out.elsewhere++
      else if (u === who) {
        out.theirs++
        if (muted) out.mutedTheirs++
      } else if (muted) out.mutedOthers.push(u)
    }
    return out
  }, [who, plat] as [string, string | undefined])
}

/** An author with a few plain rows on screen in both pages, newest first. */
export async function pickChatter(p: any, p2: any) {
  const counts = (pg: any) =>
    pg.evaluate(() => {
      const m: Record<string, number> = {}
      for (const r of document.querySelectorAll('#hs-mc-messages .hs-mc-msg:not(.hs-mc-muted):not(.hs-mc-system)')) {
        const a = r.querySelector('.hs-mc-user:not(.hs-mc-reply-user)') as HTMLElement | null
        const u = (a?.dataset.username || '').toLowerCase()
        if (u && u !== 'anonymous' && a?.dataset.platform === 'twitch') m[u] = (m[u] || 0) + 1
      }
      return m
    }) as Promise<Record<string, number>>
  const [a, b] = [await counts(p), await counts(p2)]
  return Object.keys(a)
    .filter((u) => b[u])
    .sort((x, y) => a[y] + b[y] - (a[x] + b[x]))[0]
}

export async function s17MuteBlock() {
  scenario('s17 mute and block from the right-click menu, two tabs')
  const [ch] = await liveChannels('twitch', 1)
  const env = await launch()
  const t0 = Date.now()
  const errs: string[] = []
  const cons: string[] = []
  // @ts-ignore — extension page
  const stored = async () => (await extStorage(env, async () => chrome.storage.local.get(['muted_users', 'blocked_users', 'hs_errors']))) as any
  const listen = (pg: any, label: string) => {
    watchErrors(pg, label, errs)
    pg.on('console', (m: any) => {
      const text = String(m.text())
      if (m.type() === 'error' && /heatsync|Error in event handler/i.test(text)) cons.push(`${label}: ${text.slice(0, 160)}`)
    })
  }

  try {
    const p = await env.ctx.newPage()
    const p2 = await env.ctx.newPage()
    listen(p, 'page 1')
    listen(p2, 'page 2')
    for (const pg of [p, p2]) await pg.goto(`https://www.twitch.tv/${ch}`, { waitUntil: 'domcontentloaded' })
    for (const [pg, n] of [[p, 1], [p2, 2]] as const)
      if (!(await waitPanel(pg)) || !(await rowsFlow(pg, 45_000))) return bad(`page ${n}: chat never flowed on ${ch}`, await panel(pg))
    await sleep(15_000) // a few rows from the same people on both pages

    const who = await pickChatter(p, p2)
    if (!who) return bad(`no chatter on screen in both pages of ${ch}`)
    info(`${ch}: acting on one chatter`)

    let errBase = ((await stored()).hs_errors || []).length
    const step = async (what: string, fn: () => Promise<string[]>) => {
      const pe = errs.length
      const ce = cons.length
      const why = await fn().catch((e) => [`threw: ${String(e?.message || e).slice(0, 200)}`])
      const nowErr = ((await stored()).hs_errors || []).length
      if (errs.length > pe) why.push(`page error: ${errs.at(-1)?.slice(0, 140)}`)
      if (cons.length > ce) why.push(`console: ${cons.slice(ce, ce + 2).join(' | ')}`)
      if (nowErr > errBase) why.push(`${nowErr - errBase} add-on error(s)`)
      errBase = nowErr
      // the chatter is picked live, so the check is named without them
      const named = what.split(who).join('the chatter')
      if (why.length) {
        badAs(named, why.join('; '), { p1: await panel(p), p2: await panel(p2) })
        await shot(p, `s17-${what.replace(/\W+/g, '-')}-p1`)
        await shot(p2, `s17-${what.replace(/\W+/g, '-')}-p2`)
      } else ok(what, named)
    }
    // their newest name on screen, right-clicked, then the menu's item by its label. A busy chat
    // moves the row under the pointer, and a row that never holds still for two frames times the
    // click out: the name is found again and tried again. Nothing is chosen until the last click
    // lands, so a retry cannot choose twice.
    const menu = async (pg: any, label: string) => {
      const esc = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      for (let n = 1; ; n++) {
        try {
          const name = pg.locator(`#hs-mc-messages .hs-mc-msg .hs-mc-user:not(.hs-mc-reply-user)[data-username="${who}"]`).last()
          await name.scrollIntoViewIfNeeded({ timeout: 5000 })
          await name.click({ button: 'right', timeout: 5000 })
          // the row can move between finding the name and pressing it, and the press lands on the
          // chatter above or below: their menu, their mute (nightly 11-18). The menu says whose it
          // is ("filter to <name>"); another's is shut and the press is tried again
          await sleep(150)
          const theirs = await pg.evaluate((w: string) => [...document.querySelectorAll('[role="menuitem"] .hs-mc-em-label')].some((e) => (e.textContent || '').toLowerCase() === `filter to ${w}`), who)
          if (!theirs) throw new Error("the menu that opened was another chatter's")
          await pg.locator('[role="menuitem"] .hs-mc-em-label', { hasText: new RegExp(`^${esc}$`) }).first().click({ timeout: 5000 })
          return
        } catch (e) {
          if (n >= MENU_TRIES) throw e
          info(`"${label}" on the chatter: try ${n} missed (${String((e as Error)?.message || e).split('\n')[0].slice(0, 80)})`)
          await pg.keyboard.press('Escape').catch(() => {})
        }
      }
    }
    const saved = async (key: 'muted_users' | 'blocked_users') => {
      const v = (await stored())[key] || []
      return (v as any[]).some((e) => String(e?.username ?? e).toLowerCase().replace(/^twitch:/, '') === who)
    }
    // both pages read until `check` (and `also`, what storage has to say) finds nothing wrong and
    // still finds nothing HOLD_MS later; at the deadline, whatever is still wrong is the answer
    const both = async (check: (r: Rows, n: number) => string[], also: () => Promise<string[]> = async () => []) => {
      const read = async () => {
        const why: string[] = []
        const seen: string[] = []
        for (const [pg, n] of [[p, 1], [p2, 2]] as const) {
          const r = await rows(pg, who, 'twitch')
          seen.push(`page ${n}: the chatter has ${r.theirs} rows (${r.mutedTheirs} blanked), ${r.mutedOthers.length} others blanked, ${r.replies} replies on screen`)
          why.push(...check(r, n))
        }
        why.push(...(await also()))
        return { why, seen }
      }
      const t0 = Date.now()
      for (;;) {
        let got = await read()
        if (!got.why.length) {
          await sleep(HOLD_MS)
          got = await read()
        }
        if (!got.why.length || Date.now() - t0 >= FOLLOW_MAX_MS) {
          for (const line of got.seen) info(line)
          info(`${got.why.length ? 'still wrong' : 'held'} after ${((Date.now() - t0) / 1000).toFixed(1)}s`)
          return got.why
        }
        await sleep(500)
      }
    }

    await step(`${who} muted on page 1: blanked on both pages, no one else`, async () => {
      await menu(p, L('mc_input_mute_24h'))
      return both(
        (r, n) => [
          ...(r.theirs && r.mutedTheirs < r.theirs ? [`page ${n}: ${r.theirs - r.mutedTheirs} of their rows still readable`] : []),
          ...(r.mutedOthers.length ? [`page ${n}: others blanked: ${[...new Set(r.mutedOthers)].slice(0, 4).join(', ')}`] : []),
        ],
        async () => ((await saved('muted_users')) ? [] : ['the mute was not saved']),
      )
    })
    await step(`${who} unmuted on page 2: readable on both pages`, async () => {
      await menu(p2, L('mc_settings_unmute'))
      return both(
        (r, n) => [
          ...(r.mutedTheirs ? [`page ${n}: ${r.mutedTheirs} of their rows still blank`] : []),
          ...(r.mutedOthers.length ? [`page ${n}: others blank: ${[...new Set(r.mutedOthers)].slice(0, 4).join(', ')}`] : []),
        ],
        async () => ((await saved('muted_users')) ? ['the mute is still saved'] : []),
      )
    })

    const before = { 1: (await rows(p, who, 'twitch')).theirs, 2: (await rows(p2, who, 'twitch')).theirs } as Record<number, number>
    // The row above their newest one. A busy chat pushes their rows out of the list while they are
    // blocked, and rows that are gone cannot come back (nightly 11-18): while this older neighbour
    // is still drawn, theirs would be too.
    const above = (pg: any): Promise<string | null> =>
      pg.evaluate((w: string) => {
        const mine = [...document.querySelectorAll(`#hs-mc-messages .hs-mc-msg .hs-mc-user:not(.hs-mc-reply-user)[data-username="${w}"]`)].at(-1)?.closest('.hs-mc-msg')
        let r = (mine?.previousElementSibling || null) as HTMLElement | null
        while (r && !r.dataset?.msgKey) r = r.previousElementSibling as HTMLElement | null
        return r?.dataset.msgKey || null
      }, who)
    const near = { 1: await above(p), 2: await above(p2) } as Record<number, string | null>
    const drawn = (pg: any, key: string | null): Promise<boolean> =>
      key ? pg.evaluate((k: string) => [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg')].some((r) => (r as HTMLElement).dataset.msgKey === k), key) : Promise.resolve(false)
    await step(`${who} blocked on page 1: gone from both pages`, async () => {
      await menu(p, L('content_card_block'))
      return both(
        (r, n) => (r.theirs ? [`page ${n}: ${r.theirs} of their rows still on screen`] : []),
        async () =>
          (await saved('blocked_users')) ? [] : ['the block was not saved (a heatsync account block lives on the server: see the info lines)'],
      )
    })
    // the rows a reload draws come from saved history, built from nothing: the block has to be asked there too
    await step(`${who} blocked: a reload of page 2 does not bring their rows back`, async () => {
      await p2.reload({ waitUntil: 'domcontentloaded' })
      if (!(await waitPanel(p2)) || !(await rowsFlow(p2, 45_000))) return ['chat never came back after the reload']
      await sleep(4000)
      const r = await rows(p2, who, 'twitch')
      if (r.elsewhere) info(`page 2: ${r.elsewhere} row(s) of another platform's chatter of the same name (not the blocked account)`)
      if (r.notices) info(`page 2: ${r.notices} system line(s) naming the chatter (a timeout or ban notice, not their chat)`)
      return r.theirs ? [`${r.theirs} of their rows are back on screen (the block is ${(await saved('blocked_users')) ? 'still' : 'no longer'} in storage)`] : []
    })
    // their rows are gone, so there is no name left to right-click: /block toggles it back
    await step(`${who} unblocked on page 2 with /block: back on both pages`, async () => {
      await p2.click('#hs-mc-input', { timeout: 5000 })
      await p2.keyboard.type(`/block ${who}`)
      await p2.keyboard.press('Enter')
      const why = await both(
        (r, n) => (before[n] && !r.theirs ? [`page ${n}: none of their ${before[n]} rows came back`] : []),
        async () => ((await saved('blocked_users')) ? ['the block is still saved'] : []),
      )
      const out: string[] = []
      for (const w of why) {
        const n = Number(w.match(/^page (\d): none of their/)?.[1] || 0)
        if (n && !(await drawn(n === 1 ? p : p2, near[n]))) info(`page ${n}: their ${before[n]} rows had left the list by the time the block was lifted: nothing to come back`)
        else out.push(w)
      }
      return out
    })

    if (!(await rowsFlow(p, 20_000)) || !(await rowsFlow(p2, 20_000))) bad(`${ch}: chat stopped after the mute and block`)
    else ok(`${ch}: chat flows after the mute and block`, `${ch}: chat stopped after the mute and block`)
    // rows blanked, dropped and put back in bulk: where a row index or the stripes would drift
    const ring = await ringSince(p, t0)
    if (ring.bad.length) bad(`${ch}: overlay watchdogs fired`, ring.bad.slice(0, 6))
    else ok(`${ch}: the watchdog ring stayed quiet`, `${ch}: overlay watchdogs fired`)
  } finally {
    await env.close()
  }
}
