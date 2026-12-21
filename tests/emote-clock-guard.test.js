/**
 * THE ONE ROAD TO THE SHARED CLOCK — a source guard.
 *
 * Copies of an animated emote stay in step only when they all take the same road: the file the
 * picture is drawn from is one url (emote-rungs.js), and in the overlay every copy is handed to the
 * idle gate (emotes.js), which puts it on the wall-clock strip (emote-sprite.js). This has been
 * broken and fixed five times, and every break was a copy that took a different road:
 *
 *   96888410  your own copy carried no animated flag, so it was never stamped for the gate
 *   fdf2d099  an animated upload's flag never left the server
 *   5a9aa53f  a 1x record and a 2x record of one picture were two urls (native rows)
 *   7073e660  bttv sent no cors header and a network blip refused a strip for the session
 *   13cf29ef  rows that reached the pane without a scroll, and emotes rebuilt in place inside a
 *             row the gate already held, were never handed to the gate at all
 *   (this)    an emote no record and no pool vouched for (a 7tv emote in your inventory that the room
 *             does not hold: YeppersRapThis) was stamped like a still, so two copies played raw. Motion
 *             has three answers; "unknown" is asked of the file, never read as "still"
 *
 * The overlay's rows reach the pane from a dozen call sites, so the guard is not "every producer
 * calls a helper" (a producer added next month would simply not) but "the PANE is watched": whatever
 * puts an emote <img> in a row, the gate hears of it. These tests pin that, and pin the short list
 * of files allowed to write an emote wrapper at all, so a new road has to be looked at on purpose.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC_DIR = join(import.meta.dir, '..', 'src')
const read = (...p) => readFileSync(join(SRC_DIR, ...p), 'utf8')
const EMOTES = read('multichat', 'emotes.js')
const SPRITE = read('multichat', 'emote-sprite.js')
const OVERLAY = read('multichat', 'main-overlay.js')

/** Every .js file under src/, relative path -> text. */
function sources() {
  const out = new Map()
  const walk = (dir, rel = '') => {
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${d.name}` : d.name
      if (d.isDirectory()) walk(join(dir, d.name), r)
      else if (d.name.endsWith('.js')) out.set(r, readFileSync(join(dir, d.name), 'utf8'))
    }
  }
  walk(SRC_DIR)
  return out
}
const ALL = sources()

const fn = (name, text = EMOTES) => {
  const at = text.indexOf(`function ${name}(`)
  expect(at, `${name} is gone`).toBeGreaterThan(-1)
  // to the next top-level declaration
  const rest = text.slice(at + 1)
  const next = rest.search(/\n(?:function|const|let|class|export|\/\/ ──|\/\*\*)/)
  return text.slice(at, next < 0 ? undefined : at + 1 + next)
}

describe('the pane is what the gate listens to', () => {
  test('main-overlay arms the watcher on the pane it just built, beside the other pane watchers', () => {
    const at = OVERLAY.indexOf('watchFillTouch(msgsEl)')
    expect(at).toBeGreaterThan(-1)
    expect(OVERLAY.slice(at - 200, at + 200)).toContain('watchHsEmoteRows(msgsEl)')
  })

  test('the watcher sees rows added anywhere under the pane, not just direct children', () => {
    const body = fn('watchHsEmoteRows', SPRITE)
    expect(body).toMatch(/childList:\s*true/)
    expect(body).toMatch(/subtree:\s*true/)
  })

  test('the strip layer it mounts itself is not a reason to wake the gate (no feedback loop)', () => {
    expect(fn('noteHsEmoteRowsAdded', SPRITE)).toContain("'hs-sprite'")
  })

  test('the sweep is asked for by something other than a scroll', () => {
    // the definition and the scroll listener are emotes.js's; the watcher's call is what no scroll is needed for
    expect(EMOTES).toContain("document.addEventListener('scroll', () => scheduleHsEmoteIdleSweep(false)")
    expect(fn('noteHsEmoteRowsAdded', SPRITE)).toContain('scheduleHsEmoteIdleSweep(true)')
  })

  test('a row whose emotes were rebuilt in place is handed back to the observer, not skipped as known', () => {
    const body = fn('regateHsEmoteRows', SPRITE)
    expect(body).toMatch(/unobserve\(/)
    expect(body).toMatch(/observe\(/)
    // and the sweep is what runs it, after discovery
    expect(fn('sweepHsEmoteIdleRows')).toContain('regateHsEmoteRows(io)')
  })

  test('the gate stays out of every mode but always', () => {
    const body = fn('noteHsEmoteRowsAdded', SPRITE)
    expect(body).toContain("const always = emoteAnimationMode === 'always'")
    // a row added in any other mode is not news; a block still takes its strip off (a no-op when there is none)
    expect(body).toContain('if (!always) continue')
  })
})

describe('motion has three answers, and unknown is asked of the file', () => {
  test('both row writers stamp through the one helper: "1" moves, "?" unknown, nothing a still', () => {
    expect(fn('processEmotes')).toContain('hsMotionAttr(motion)')
    expect(fn('processEmotes')).toContain('hsMotionAttr(kickMotion)')
    // the stamp is written in one place: no row writer spells a bare "1" of its own
    expect(EMOTES.match(/data-animated="1"/g)).toHaveLength(1)
    expect(EMOTES).toContain(`data-animated="?"`)
  })

  test('a record with no flag and a picture no pool knows is unknown (null), not a still (false)', () => {
    const body = EMOTES.slice(EMOTES.indexOf('const emoteMotion'), EMOTES.indexOf('const hsMotionAttr'))
    expect(body).toContain('|| null')
    expect(body).toContain("typeof e?.animated === 'boolean'")
  })

  test('the gate takes an unknown stamp and asks the file once (a still is told no, nobody waits on it)', () => {
    const body = fn('hsSpriteWrapOf', SPRITE)
    expect(body).toContain("motion !== '1' && motion !== '?'")
    expect(fn('hsSpriteTry', SPRITE)).toContain('hsSpriteTexture.spriteFor(orig).then(')
  })

  test('an unknown never asks for a _static file: only a stamped "1" derives one', () => {
    expect(fn('hsSwapRowEmotesForIdle')).toContain("wrap.dataset.animated === '1'")
  })
})

describe('the short list of roads', () => {
  // A file that writes an emote WRAPPER with a live <img> in it. Each lands its rows in the pane
  // the watcher holds. A new entry means a new road: put its rows under #hs-mc-messages, or give
  // it the clock by hand, and say so here.
  const WRAPPER_WRITERS = ['multichat/emotes.js', 'multichat/social.js']

  test('only these files write an emote wrapper with an image in it', () => {
    const found = [...ALL]
      .filter(([, text]) => /class="hs-mc-emote-wrapper hs-state-[^"]*"[^`]*<img/.test(text))
      .map(([f]) => f)
      .sort()
    expect(found).toEqual(WRAPPER_WRITERS)
  })

  test('the overlay row writer stamps what the gate needs: the url it parks and restores, and the animated flag', () => {
    const at = EMOTES.indexOf('<span class="hs-mc-emote-wrapper hs-state-${state}${staleClass}${nsfwClass}"')
    expect(at).toBeGreaterThan(-1)
    const tpl = EMOTES.slice(at, at + 700)
    expect(tpl).toContain('data-emote-url="${imgSrc}"')
    expect(tpl).toContain('${animAttr}')
  })

  test('native rows (twitch, kick, youtube) draw the one file the overlay draws', () => {
    // they have no strip: the browser keeps two <img> of one url on one clock, and only of ONE url
    expect(read('content', 'content.js')).toContain('hsNativeRowUrl(emote)')
    expect(read('content', 'youtube-content.js')).toContain('img.src = hsNativeRowUrl(emote)')
  })

  test('hsNativeRowUrl and the overlay both ask the one rung rule', () => {
    const rungs = read('multichat', 'emote-rungs.js')
    expect(fn('hsNativeRowUrl', rungs)).toContain('hsEmoteFileUrl(')
    expect(fn('getChatResUrl')).toContain('hsEmoteFileUrl(')
  })
})
