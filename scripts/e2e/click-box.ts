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

export function watchClicks(
  proto: { click: (...a: any[]) => Promise<unknown> } & Record<symbol, unknown>,
  read: (frame: any) => Promise<PanelLook | null>,
  scenarioOf: () => string,
  now: () => number = Date.now,
) {
  if (proto[MARK]) return
  proto[MARK] = true
  const orig = proto.click
  proto.click = async function (this: any, ...args: any[]) {
    const before = await read(this)
    try {
      return await orig.apply(this, args)
    } catch (e) {
      if (/Timeout/.test(String((e as Error)?.message ?? e))) last = { scenario: scenarioOf(), at: now(), before, after: await read(this) }
      throw e
    }
  }
}
