/**
 * A click that times out is not always the runner being slow: on 12-17 kick's panel was 0px tall,
 * a composer that is 0px tall takes no click, and known.ts (kick click timeouts, dated to 01-30)
 * said "the page is too busy" and did not count them. The forgiveness now needs evidence beside the
 * click: the panel's box on that page, read just before the click and again when it failed. A
 * known click timeout is forgiven only when that box was a usable panel (panel-shape.ts).
 *
 * `watchClicks` wraps the browser driver's one click (Frame.click: page.click, locator.click and
 * the rest end there) and remembers the last box. Pure apart from the prototype it is handed, so a
 * test runs it on a fake.
 */
import { type PanelLook, panelProblem } from './panel-shape'

export type ClickRecord = { scenario: string; at: number; before: PanelLook | null; after: PanelLook | null }
/** 'sane': a usable panel when it failed; 'not': it was not; 'unknown': no click was watched, or no box could be read */
export type PanelState = 'sane' | 'not' | 'unknown'

let last: ClickRecord | null = null
export const lastClick = (): ClickRecord | null => last
export const forgetClick = () => {
  last = null
}

/** how long after a failed click a finding about it may still lean on its box */
export const RECORD_MS = 120_000

export function panelState(rec: ClickRecord | null, scenario: string, now: number): PanelState {
  if (!rec || rec.scenario !== scenario || now - rec.at > RECORD_MS) return 'unknown'
  // the box when it failed; the one before the click when the page was too busy to answer a second read
  const look = rec.after ?? rec.before
  if (!look) return 'unknown'
  return panelProblem(look) === null ? 'sane' : 'not'
}

const MARK = Symbol.for('hs.clickBoxWatched')

/**
 * Kick's dialogs since 12-17 are ark-ui (data-scope="dialog"), its login among them: a full-window
 * backdrop at z-index 601 that takes every click meant for the panel under it. One that a step opened
 * by chance (a key the player binds, a signed-out control) and never closed turned each later panel
 * click into "click: Timeout" — s16, s18, s22 and s28 on 12-18 and 12-19, all on kick's login backdrop.
 */
export const HOST_DIALOG_OPEN =
  '[data-scope="dialog"][data-part="content"][data-state="open"], [data-scope="dialog"][data-part="backdrop"][data-state="open"], [data-slot="modal-backdrop"][data-state="open"], [class*="z-dialog"][data-state="open"], dialog[open]'
/**
 * Escape until `count` says no dialog or backdrop is left: each press is given `settleMs` to take
 * effect (a backdrop fades out after its dialog is gone), at most `rounds` presses, so a dialog that
 * ignores Escape costs a bounded wait and is said out loud, never a hang. Pure: the page, the key
 * and the clock are handed in.
 */
export async function settleHostDialog(
  count: () => Promise<number>,
  escape: () => Promise<unknown>,
  wait: (ms: number) => Promise<unknown>,
  rounds = 3,
  settleMs = 1500,
  stepMs = 150,
): Promise<{ had: number; left: number; presses: number }> {
  const had = await count()
  let left = had
  let presses = 0
  while (left > 0 && presses < rounds) {
    presses++
    await escape()
    for (let waited = 0; waited <= settleMs; waited += stepMs) {
      left = await count()
      if (!left) break
      await wait(stepMs)
    }
  }
  return { had, left, presses }
}

/** a driver error as a finding's detail: the whole call log stays (the last lines say what took the click), only colour codes go */
export const errorDetail = (e: unknown): string => String((e as Error)?.message || e).replace(/\u001b\[\d+m/g, '')

/** the console line for a finding's detail: a driver call log in full, anything else cut at 600 */
export const shownDetail = (detail: unknown): string =>
  typeof detail === 'string' && detail.includes('Call log:') ? detail.split('\n').join('\n      ') : JSON.stringify(detail).slice(0, 600)

/** a click meant for the panel (its ids and classes all start hs-) */
export const isPanelTarget = (selector: unknown): boolean => typeof selector === 'string' && /[#.]hs-/.test(selector)

export function watchClicks(
  proto: { click: (...a: any[]) => Promise<unknown> } & Record<symbol, unknown>,
  read: (frame: any) => Promise<PanelLook | null>,
  scenarioOf: () => string,
  now: () => number = Date.now,
  // runs first, handed the frame and the click's selector: lib.ts closes a host dialog that would take the click
  clear?: (frame: any, selector: unknown) => Promise<unknown>,
) {
  if (proto[MARK]) return
  proto[MARK] = true
  const orig = proto.click
  proto.click = async function (this: any, ...args: any[]) {
    if (clear) await clear(this, args[0]).catch(() => {})
    const before = await read(this)
    try {
      return await orig.apply(this, args)
    } catch (e) {
      if (/Timeout/.test(String((e as Error)?.message ?? e))) last = { scenario: scenarioOf(), at: now(), before, after: await read(this) }
      throw e
    }
  }
}
