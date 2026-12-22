import { execFileSync } from 'node:child_process'
import kickSkeleton from '../../tests/fixtures/host/kick.skeleton.json'
import type { Skeleton } from '../canary/landmarks'
import { skeletonBody } from './skeleton-html'
import { inShard, parseShard } from './shard'

/**
 * Fixtures, one per platform.
 *
 * Each URL is chosen so main.js takes a BODY-MOUNT path and no React tree has
 * to be faked:
 *  - twitch: a non-channel url (no `.channel-root`).
 *  - kick:   a channel path (`/renderkick`). kick mounts only on channel routes
 *            (isKickChannelRoute, an allowlist since bdae2917) — a reserved path
 *            like `/browse` correctly never mounts.
 *  - youtube: a /watch url with a fake `ytd-live-chat-frame#chat` + a
 *    non-replay iframe src — checkYtLive() (main-storage.js) reads exactly that DOM
 *    shape to decide "this page has its own live stream", which is what
 *    ungates the panel (`hs-offline` off). The panel is intentionally OFFLINE
 *    (display:none, #hs-mc-container gated by `:not(.hs-offline)`) on any
 *    other YouTube page by default — showing an empty 340px panel on every
 *    yt page including home/VODs/directory was the audit-1.7.75 bug; a
 *    genuinely non-live fixture here would (correctly) never mount and this
 *    whole check would be worthless.
 *
 * The twitch fixture also carries `.right-column.right-column--beside`, because
 * ensureUIElements starts a MutationObserver on that element whose callback
 * re-enters ensureUIElements. That re-entry is the only path that re-runs it
 * without first nulling resizeObserver.
 */
export const PLATFORMS = [
  {
    name: 'twitch',
    url: 'https://www.twitch.tv/directory',
    glob: 'https://www.twitch.tv/**',
    body: '<div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div>',
    rerender: true,
  },
  {
    name: 'kick',
    url: 'https://kick.com/renderkick',
    glob: 'https://kick.com/**',
    // the page is kick's own shape, rebuilt from the committed skeleton of the real page
    // (tests/fixtures/host/kick.skeleton.json: the bar, the blur layer over it, the sidebar, the main
    // column, the player, the chatroom the panel mounts into): a panel that comes up 0px tall, off the
    // window, or under the bar is a failure here, not only on the live page (12-17)
    body: `${skeletonBody(kickSkeleton as unknown as Skeleton)}<div id="host-content" style="position:absolute;left:260px;top:86px;width:1000px;height:563px;pointer-events:none">host page</div>`,
    // what the panel must be on this page: on the window, at least this big (platformsGeometry)
    panelMin: [300, 300] as [number, number],
    // the bar the panel starts under, by tag (the skeleton's header)
    panelBar: 'header',
    rerender: false,
  },
  {
    name: 'youtube',
    url: 'https://www.youtube.com/watch?v=RENDERLIVEXX',
    glob: 'https://www.youtube.com/**',
    body:
      '<div id="host-content" style="height:100vh">host page</div>' +
      '<ytd-live-chat-frame id="chat"><iframe src="https://www.youtube.com/live_chat?is_popout=1&v=RENDERLIVEXX"></iframe></ytd-live-chat-frame>',
    rerender: false,
  },
]

export const fixtureHtml = (body: string) =>
  `<!doctype html><html><head><title>fixture</title></head><body style="margin:0">${body}</body></html>`


export const errors: string[] = []
export const checks: string[] = []

export function ok(msg: string) {
  checks.push(msg)
  console.log(`✓ ${msg}`)
}
export function fail(msg: string): never {
  throw new Error(msg)
}

/** The section the run is in right now, so a stuck wait can say whose it is. */
export let current = 'startup'

/**
 * Reject if \`work\` has not settled in \`ms\`, naming \`what\` and the section. Playwright's own timeouts cover
 * click / waitForSelector, but not evaluate or keyboard.press on a page whose main thread is stuck, and an
 * await with no bound is how this suite sat in CI for five hours with nothing to read.
 */
export async function within<T>(what: string, work: Promise<T>, ms = 15_000): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, rej) => {
        t = setTimeout(() => rej(new Error(`${what} did not settle in ${ms / 1000}s (section: ${current})`)), ms)
      }),
    ])
  } finally {
    clearTimeout(t)
  }
}

/**
 * Run one check with a ceiling. On expiry the run fails and says which section was in flight. The ceiling is
 * generous against the measured time of a section (see ci.yml) — it exists so a stuck one is a red line, not a hang.
 */
const shard = parseShard(process.env.RENDER_SHARD)
// the shard unit a call belongs to: a call with no `group` is a unit of its own, calls that follow each other
// with the same `group` are one (they share state, so they cannot be split across jobs)
let unit = -1
let lastGroup: string | undefined
/** how many sections this run was handed, and how many the whole suite has: a shard that ran none passed nothing */
export const sectionCount = { ran: 0, all: 0 }

export async function section(name: string, run: () => Promise<unknown>, ms = 600_000, group?: string) {
  if (group === undefined || group !== lastGroup) unit++
  lastGroup = group
  const mine = inShard(unit, shard)
  sectionCount.all++
  if (!mine) return
  sectionCount.ran++
  current = name
  const t0 = Date.now()
  try {
    await within(`section "${name}"`, run(), ms)
  } finally {
    // the measured time of each section: what the ceilings and the ci timeout are sized from
    console.log(`  · ${name}: ${((Date.now() - t0) / 1000).toFixed(0)}s`)
  }
}

/**
 * Whole-run watchdog. A section's ceiling cannot fire if the event loop is what is stuck, and nothing awaited
 * can end a process that will not exit; this exits it, non-zero, naming the section it was in. unref'd so a run
 * that finishes is never held up by it.
 */
export function watchdog(ms: number) {
  const t = setTimeout(() => {
    console.error(`\n✗ render run exceeded ${ms / 60_000} min in section "${current}" — killed by the watchdog`)
    process.exit(124)
  }, ms)
  t.unref()
}


/**
 * A 1x1 transparent png. Every seeded emote resolves to a real image, so the
 * input chip never drops into the broken-image recovery path and the thing
 * under test stays the completion itself.
 */
export const ONE_PX_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

/** Poll a predicate instead of sleeping. Returns false if it never held. */
export async function until(p: any, check: () => boolean | Promise<boolean>, ms = 20_000) {
  const step = 400
  for (let waited = 0; waited < ms; waited += step) {
    if (await within('until: the condition', Promise.resolve(check()), 30_000)) return true
    await p.waitForTimeout(step)
  }
  return false
}

/**
 * Wait until `sel` is on the page and has held the same box for `quietMs`: the
 * overlay finished mounting and nothing is still re-laying it out. This is what
 * a fixed "let it boot" sleep was standing in for. Returns false on timeout.
 */
export async function stable(p: any, sel: string, quietMs = 600, ms = 20_000) {
  return p
    .waitForFunction(
      ({ sel, quietMs }: { sel: string; quietMs: number }) => {
        const el = document.querySelector(sel)
        const r = el?.getBoundingClientRect()
        if (!r || !r.width || !r.height) return false
        const key = [r.x, r.y, r.width, r.height].map(Math.round).join(',')
        const w = window as any
        if (w.__hsStill?.sel !== sel || w.__hsStill.key !== key) {
          w.__hsStill = { sel, key, since: performance.now() }
          return false
        }
        return performance.now() - w.__hsStill.since >= quietMs
      },
      { sel, quietMs },
      { timeout: ms, polling: 100 },
    )
    .then(() => true)
    .catch(() => false)
}

/**
 * Do `act` (it must be safe to repeat) until `done()` holds. For a first action
 * the page may not be listening for yet: a content script that has not
 * registered its handler drops the message without a word, and a fixed sleep
 * only guessed how long that takes. Each try gets `every` ms to take effect.
 */
export async function retryUntil(
  p: any,
  act: () => Promise<unknown>,
  done: () => boolean | Promise<boolean>,
  { every = 1000, ms = 20_000 }: { every?: number; ms?: number } = {},
) {
  for (let waited = 0; waited < ms; waited += every) {
    await act()
    if (await until(p, done, every)) return true
  }
  return false
}

/**
 * A window in which something must NOT happen (a second click, a stray cue, a
 * list that should have stayed gone). There is no condition to wait for when
 * the expected outcome is nothing, so these stay as bounded, named waits.
 */
export async function observe(p: any, ms: number, why: string) {
  void why // read by the person who is about to shorten it
  await p.waitForTimeout(ms)
}

/**
 * Closing a persistent context that still holds a websocket to a local mock can
 * hang forever, and a harness that hangs is worse than one that fails: there is
 * nothing to read. Bounded, and it says so when it gives up.
 */
export async function closeContext(c: any, label: string, profile?: string) {
  const closed = await Promise.race([
    c
      .close()
      .then(() => true)
      .catch(() => true),
    new Promise((r) => setTimeout(() => r(false), 20_000)),
  ])
  if (closed) return
  // A chromium that will not close is not a cosmetic problem here: this script
  // launches nine of them in sequence, and every leaked one competes for the
  // machine with the checks that follow. That is what made the later checks
  // fail — a different platform each run, always the one that ran last — until
  // the leak itself was the thing fixed. Kill it by its profile directory,
  // which is unique per launch and cannot match anything else.
  if (profile) {
    try {
      execFileSync('pkill', ['-f', `user-data-dir=${profile}`], { stdio: 'ignore' })
      console.log(`  ! ${label}: the browser did not close in 20s — killed it by profile`)
      return
    } catch (_) {
      /* pkill exits non-zero when nothing matched, which is the good case */
      console.log(`  ! ${label}: the browser did not close in 20s — nothing left to kill`)
      return
    }
  }
  console.log(`  ! ${label}: the browser did not close in 20s — leaving it to the process exit`)
}
