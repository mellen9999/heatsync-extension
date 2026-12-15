/**
 * Paint authoring — the SAVE-TIME half of the paint spec: validation, the
 * legibility floor, effect-combination rules, the legacy shadow a fill stores
 * for old extension builds, and the builder's small arithmetic helpers.
 *
 * ── why this is not in paint-spec.js ──────────────────────────────────────
 * paint-spec.js is pinned into the `core` chunk by vite.config.js, because the
 * render path reaches it on every route: message-element and message-renderer
 * compile a paint for names that are on screen at first paint. Everything in
 * THIS file runs only when someone SAVES a paint — the builder, and the
 * server's PUT /api/user/paint gate. None of it has ever been reachable from a
 * rendered name, but while it lived in the same module it rode into the boot
 * closure anyway: a chunk is pinned as a whole, and rollup cannot split one.
 *
 * Measured 2026-09-23, the build that took the closure 15,909B over budget:
 * the fill series had grown paint-spec.js by 63KB of source, and 668 lines of
 * what was already there were save-time only. Moving them takes those bytes
 * off the high-priority preload of every route and into `settings`, which is
 * where the only client that calls them already lives.
 *
 * So the rule this file exists to keep: if a function is only ever called
 * before a paint is stored, it belongs here. If a rendered name can reach it,
 * it belongs in paint-spec.js. The import arrow points ONE way — authoring
 * imports from paint-spec, never the reverse, or the split does nothing.
 *
 * Pure data, like paint-spec: no DOM, no fetch, server-importable.
 */

import {
  HEX_RE, MIN_SPEED, MAX_SPEED, PAINT_BG, PAINT_MIN_CONTRAST, CONTRAST_EPS,
  UNDERLAY_NAME_FLOOR_GREY, paintHexLuminance,
  isPlainObject, isIntInRange, isNumInRange, safeSpeed,
} from './paint-core.js'
import { validateSceneSpec } from './scene-spec.js'
import { STV_PAINT_IMG } from '../chat/stv-paint-css.js'
import {
  MAX_EFFECTS, EFFECTS, EFFECT_IDS,
  BASE_TYPES, GLOW_STRENGTHS, MIN_STOPS, MAX_STOPS,
  MIN_TILE_WIDTH, MAX_TILE_WIDTH, PAN_MIN_SCALE, PAN_MAX_SCALE,
  MIN_FILL_LAYERS, MAX_FILL_LAYERS, MIN_FILL_STOPS, MAX_FILL_STOPS, MAX_FILL_TOTAL_STOPS,
  MIN_FILL_TILE_NAME, MAX_FILL_TILE_NAME, MIN_FILL_TILE_PX, MAX_FILL_TILE_PX,
  MIN_OUTLINE_WIDTH, MAX_OUTLINE_WIDTH, OUTLINE_WIDTH_STEP,
  MIN_SHADOWS, MAX_SHADOWS, SHADOW_POS_LIMIT, SHADOW_POS_STEP, MAX_SHADOW_BLUR, SHADOW_BLUR_STEP,
  filterHostile, compositedFillPlan, MAX_MOVING_SHADOWS,
  FILL_LAYER_KINDS, FILL_TILE_UNITS, FILL_MOTION_TYPES,
  isFillColor, repairStopCollisions, upgradeSpec, motionGroupKey,
  safeAngle, upgradePan, baseAsFillLayer, isLegacyFillLayer,
  MIN_FILL_STEPS, MAX_FILL_STEPS, MAX_FILL_JUMPS_PER_SECOND, fillMotionJumps, fillMotionBasePeriod,
} from './paint-spec.js'

// ── plus tier caps (single source — server save gate + builder UI) ────────
// Free = a single solid color (base.type 'solid', no glow, ZERO effect
// layers); plus = gradients + glow + up to MAX_EFFECTS animated layers.
// Gradient paints are a paid perk elsewhere (7tv sells them) — heatsync
// competes paid-vs-paid, never free-trumps. Rendering is never gated
// anywhere — these caps only apply to SAVING.
export const FREE_MAX_EFFECTS = 0
export const PLUS_MAX_EFFECTS = MAX_EFFECTS
// (WCAG luminance-period guard lives in paint-core.js — MIN_LUMINANCE_PERIOD_S.
//  That one bounds how fast a paint may CHANGE luminance, for photosensitivity.
//  The floor below is the other axis: whether it can be READ while static.)

// ── legibility floor ──────────────────────────────────────────────────────
// A paint is read at 13px, on near-black, beside twenty other names, in a feed
// that is moving. The binding constraint was never how much colour freedom to
// hand out — it is that an unreadable name degrades the room for EVERYONE, not
// just its owner, and a name nobody can read is not self-expression.
//
// So this is a save-time rule, not a hint: the builder dims sub-floor swatches
// and the server refuses a sub-floor spec. Rendering is never gated (same
// posture as the tier caps above), so paints saved before this existed keep
// working — the floor applies the next time someone saves one.
//
// 3.0 rather than WCAG's 4.5 for body copy: names render bold, and this is a
// nickname, not prose. It is still a floor, not a suggestion.
export { PAINT_BG, PAINT_MIN_CONTRAST }

// THE DARKEST NAME COLOUR AN UNDERLAY CAN SHOW. `underlay:'name'` lets a fill's
// transparent areas show the chatter's own colour, which the fill's author does
// not control, so the floor has to be scored against the worst one. What the
// name-colour pipeline guarantees on its own is nothing useful: fixDarkColors
// leaves any colour with a channel over 50 alone (#000033 is legal, 1.0:1), the
// readableNames lift is a setting, and the ext has its own copy of it. So the
// bound is made at the one place a painted name's colour is kept for the
// underlay, `--hs-name-c` (color-utils underlayNameColour, the ext's
// hsNameColourDecl): it lifts anything below PAINT_MIN_CONTRAST against
// PAINT_BG, and white is the fallback when it cannot. paint-core derives that
// luminance and the neutral grey standing in for the whole set from those two
// constants; nothing here is a second hand-picked number.
export const PAINT_NAME_FLOOR_GREY = UNDERLAY_NAME_FLOOR_GREY

/** WCAG contrast ratio between two #rrggbb strings. Order-independent. */
export function contrastRatio(hexA, hexB) {
  const a = paintHexLuminance(hexA)
  const b = paintHexLuminance(hexB)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/** True when a single colour clears the floor against the chat background. */
export function isLegiblePaintColor(hex, bg = PAINT_BG) {
  return HEX_RE.test(hex) && contrastRatio(hex, bg) >= PAINT_MIN_CONTRAST - CONTRAST_EPS
}

/**
 * A gradient is only as readable as its DIMMEST stop, so the paint is scored by
 * the weakest one — averaging would let a bright stop launder a black one.
 * Returns null when there is nothing valid to score.
 */
export function paintContrast(stops, bg = PAINT_BG) {
  if (!Array.isArray(stops)) return null
  const ratios = stops
    .filter(s => isPlainObject(s) && typeof s.color === 'string' && HEX_RE.test(s.color))
    .map(s => contrastRatio(s.color, bg))
  return ratios.length ? Math.min(...ratios) : null
}

/** #rrggbb(aa) -> {r,g,b,a}, channels 0-255, alpha 0-1. Assumes a value
 * already passed isFillColor — callers that can't guarantee that go through
 * safeFillColor first (paint-spec's compiler-side "never trust the input"
 * contract). */
function parseFillColor(hex) {
  const h = hex.slice(1)
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
    a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
  }
}

/** src-over: `fg` (with alpha) painted onto an opaque `bg`. */
function compositeOver(fg, bg) {
  return {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
  }
}

function rgbToHex({ r, g, b }) {
  const h = (n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0')
  return `#${h(r)}${h(g)}${h(b)}`
}

/** A single layer's colour at `pos` (0-100), linearly interpolating between
 * its bracketing stops (colour AND alpha) — flat before the first stop and
 * after the last, same as the gradient itself paints. Stops need not be
 * pre-sorted. */
function layerColorAt(stops, pos) {
  const sorted = [...stops]
    .filter(s => isPlainObject(s) && isFillColor(s?.color) && isNumInRange(s?.pos, 0, 100))
    .sort((a, b) => a.pos - b.pos)
  if (!sorted.length) return { r: 0, g: 0, b: 0, a: 0 }
  if (pos <= sorted[0].pos) return parseFillColor(sorted[0].color)
  const last = sorted[sorted.length - 1]
  if (pos >= last.pos) return parseFillColor(last.color)
  for (let i = 1; i < sorted.length; i++) {
    if (pos > sorted[i].pos) continue
    const a = sorted[i - 1], b = sorted[i]
    const t = b.pos === a.pos ? 0 : (pos - a.pos) / (b.pos - a.pos)
    const ca = parseFillColor(a.color), cb = parseFillColor(b.color)
    return { r: ca.r + (cb.r - ca.r) * t, g: ca.g + (cb.g - ca.g) * t, b: ca.b + (cb.b - ca.b) * t, a: ca.a + (cb.a - ca.a) * t }
  }
  return parseFillColor(last.color)
}

/**
 * Worst-case (dimmest) contrast of a flattened fill layer stack against
 * `bg`, alpha-composited bottom to top — NOT scored per stop, because a stop
 * is only ever seen through the layers on top of it. A shine layer whose own
 * stops go transparent -> white -> transparent must not fail the floor at
 * its transparent ends: composited there, it's simply whatever the base
 * layer already painted (which the base's own stops already had to clear).
 *
 * Sampled at every stop position across the stack (plus 0/100), which is
 * exactly where the composite can change — linear interpolation between
 * samples can't introduce a new local extreme a stop position didn't already
 * bracket. Returns null if there is nothing valid to score.
 */
export function fillContrast(layers, bg = PAINT_BG, under = bg) {
  if (!Array.isArray(layers) || !layers.length) return null
  // `under` is what the stack is composited onto, `bg` what the result is judged
  // against: they differ only for an underlay, where the layers sit on the
  // chatter's name colour and the name colour sits on the chat background.
  const bgRgb = parseFillColor(under)
  const positions = new Set([0, 100])
  for (const layer of layers) {
    if (!isPlainObject(layer) || !Array.isArray(layer.stops)) continue
    for (const s of layer.stops) {
      if (isPlainObject(s) && isNumInRange(s?.pos, 0, 100)) positions.add(Math.round(s.pos * 10) / 10)
    }
  }
  let worst = null
  for (const pos of positions) {
    let composite = { r: bgRgb.r, g: bgRgb.g, b: bgRgb.b }
    for (const layer of layers) {
      if (!isPlainObject(layer) || !Array.isArray(layer.stops) || !layer.stops.length) continue
      composite = compositeOver(layerColorAt(layer.stops, pos), composite)
    }
    const ratio = contrastRatio(rgbToHex(composite), bg)
    if (worst === null || ratio < worst) worst = ratio
  }
  return worst
}

/**
 * Why `id` cannot join `effects` — a string, or null when it can.
 *
 * Two motions that animate the same property on the same target clobber each
 * other outright (the later `animation-name` wins), so that pair is refused.
 * A paint effect that animates something other than the background (hue:
 * filter, pulse: opacity) is refused against any motion on that PROPERTY on
 * either target, because a paint effect follows the split: on a letter-split
 * name it lands on the spans, where a `letter:` motion already is.
 *
 * Shared by the validator (every save) and the builder (which dims the chips
 * that could not be saved) so the two never disagree about a combination.
 */
export function effectConflict(id, effects) {
  const meta = EFFECTS[id]
  if (!meta) return 'unknown effect'
  const others = (Array.isArray(effects) ? effects : []).filter(e => isPlainObject(e) && e.id !== id && EFFECTS[e.id])
  const prop = sig => sig.slice(sig.indexOf(':') + 1)
  for (const o of others) {
    const om = EFFECTS[o.id]
    if (meta.slot === 'paint' && om.slot === 'paint') return 'at most 1 paint-slot effect'
    if (!meta.sig || !om.sig) continue
    const bothMotion = meta.slot === 'motion' && om.slot === 'motion'
    if (bothMotion ? meta.sig === om.sig : prop(meta.sig) === prop(om.sig)) {
      return `"${id}" conflicts with "${o.id}" — both animate ${prop(meta.sig)}`
    }
  }
  return null
}

/**
 * Paints that read EVERY stop, not just the first — so a one-stop "solid"
 * base starves them. `pan` and `conic` force a gradient outright; `stripes`
 * bands whatever stops it finds. Picking one with a solid base used to
 * compile a gradient from a single colour (nothing to see) while the builder
 * hid both the angle and the "add stop" button behind that same solid base:
 * you picked movement and got a still name with no way to fix it.
 */
export function effectNeedsStops(id) {
  return id === 'pan' || id === 'conic' || id === 'stripes'
}

/**
 * Where a new stop should land: the midpoint of the largest gap between the
 * existing stops, sorted by position.
 *
 * The builder used to hardcode `pos:100` for every new stop, which collided
 * with the default gradient's own last stop (also at 100) — two stops at the
 * same position compile to a zero-width band, so the third colour a user
 * added was in the CSS and invisible. Fewer than 2 stops has no gap to split;
 * 50 is as good a first guess as any.
 */
export function midpointOfLargestGap(stops) {
  const sorted = [...(Array.isArray(stops) ? stops : [])].sort((a, b) => a.pos - b.pos)
  if (sorted.length < 2) return 50
  let bestGap = -1, bestMid = 50
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i].pos - sorted[i - 1].pos
    if (gap > bestGap) { bestGap = gap; bestMid = Math.round((sorted[i - 1].pos + sorted[i].pos) / 2) }
  }
  return bestMid
}

const FILL_SHAPES = new Set(['circle', 'ellipse'])

const FILL_LOOPS = new Set(['wrap', 'bounce'])


/** `v` is a multiple of `step` within [min, max] — fill's stepped ranges
 * (0.5° angles/tilts, 0.1% positions) are numbers, not integers, so
 * isIntInRange doesn't fit and a plain range check would accept any
 * fractional value the builder's dial never offers. */
function isStepInRange(v, min, max, step) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) return false
  const n = Math.round((v - min) / step)
  return Math.abs(min + n * step - v) < 1e-9
}

function validateFillCenter(center, path, errors) {
  if (!isPlainObject(center)) { errors.push(`${path}.center must be an object`); return }
  const allowed = new Set(['x', 'y'])
  for (const k of Object.keys(center)) if (!allowed.has(k)) errors.push(`${path}.center: unknown key "${k}"`)
  if (!isStepInRange(center.x, 0, 100, 0.1)) errors.push(`${path}.center.x must be a number 0-100 (0.1 step)`)
  if (!isStepInRange(center.y, 0, 100, 0.1)) errors.push(`${path}.center.y must be a number 0-100 (0.1 step)`)
}

function validateFillMotion(motion, path, errors) {
  if (!isPlainObject(motion)) { errors.push(`${path}.motion must be null or an object`); return }
  const allowed = new Set(['type', 'speed', 'reverse', 'loop', 'steps'])
  for (const k of Object.keys(motion)) if (!allowed.has(k)) errors.push(`${path}.motion: unknown key "${k}"`)
  if (!FILL_MOTION_TYPES.has(motion.type)) errors.push(`${path}.motion.type must be "flow" or "spin"`)
  if (!isNumInRange(motion.speed, MIN_SPEED, MAX_SPEED)) errors.push(`${path}.motion.speed must be a number ${MIN_SPEED}-${MAX_SPEED}`)
  if (motion.reverse !== undefined && typeof motion.reverse !== 'boolean') errors.push(`${path}.motion.reverse must be a boolean`)
  if (motion.loop !== undefined && !FILL_LOOPS.has(motion.loop)) errors.push(`${path}.motion.loop must be "wrap" or "bounce"`)
  if (motion.steps !== undefined && !isIntInRange(motion.steps, MIN_FILL_STEPS, MAX_FILL_STEPS)) errors.push(`${path}.motion.steps must be a whole number ${MIN_FILL_STEPS}-${MAX_FILL_STEPS}`)
}

// ── stepped motion: never more than MAX_FILL_JUMPS_PER_SECOND ───────────────
// A pass's length depends only on the layer's kind, tile and motion type, never
// on the angle, so these read the layer alone.

const passSeconds = (layer, speed) => Math.round(fillMotionBasePeriod(layer) / speed * 1000) / 1000

/** Jumps a second this layer's motion makes as saved; 0 when it glides. */
export function fillJumpsPerSecond(layer) {
  const jumps = fillMotionJumps(layer?.motion)
  return jumps ? jumps / passSeconds(layer, safeSpeed(layer.motion.speed)) : 0
}

/** The most jumps per pass this layer can take at its slowest speed. */
export function maxFillSteps(layer) {
  const per = layer?.motion?.loop === 'bounce' ? 2 : 1
  return Math.min(MAX_FILL_STEPS, Math.floor(passSeconds(layer, MIN_SPEED) * MAX_FILL_JUMPS_PER_SECOND / per + 1e-9))
}

/** The fastest speed (on the builder's 0.05 grid) that keeps `steps` jumps per
 *  pass under the cap. */
export function maxStepSpeed(layer, steps) {
  const jumps = steps * (layer?.motion?.loop === 'bounce' ? 2 : 1)
  let v = Math.max(MIN_SPEED, Math.min(MAX_SPEED, Math.floor(fillMotionBasePeriod(layer) * MAX_FILL_JUMPS_PER_SECOND / jumps * 20 + 1e-9) / 20))
  // the pass is rounded to the millisecond, which can land a hair under the
  // cap's own number: one grid step down settles it
  while (v > MIN_SPEED && jumps / passSeconds(layer, v) > MAX_FILL_JUMPS_PER_SECOND + 1e-9) v = Math.round(v * 20 - 1) / 20
  return v
}

function validateFillStop(s, layerPath, j, errors) {
  const path = `${layerPath}.stops[${j}]`
  if (!isPlainObject(s)) { errors.push(`${path} must be an object`); return }
  const allowed = new Set(['color', 'pos', 'hint'])
  for (const k of Object.keys(s)) if (!allowed.has(k)) errors.push(`${path}: unknown key "${k}"`)
  if (!isFillColor(s.color)) errors.push(`${path}.color must match #rrggbb or #rrggbbaa`)
  if (!isStepInRange(s.pos, 0, 100, 0.1)) errors.push(`${path}.pos must be a number 0-100 (0.1 step)`)
  // Duplicate positions are DELIBERATELY not checked here — a fill's own
  // hard edge (two stops at the same pos) is the user's, see module note in
  // the plan; repairStopCollisions/stopsWithWrap/repeatingBandsCss must
  // never touch fill.
  if (s.hint !== undefined && !isStepInRange(s.hint, 0, 100, 0.1)) errors.push(`${path}.hint must be a number 0-100 (0.1 step)`)
}

// An image layer is a 7TV paint picture with its fallback stops (1-4): the stops
// are what an old compiler draws for the unknown kind and what the contrast
// floor scores. Nothing else about a layer applies to a picture.
const IMAGE_LAYER_KEYS = new Set(['kind', 'src', 'anim', 'stops', 'motion'])
const IMAGE_MAX_STOPS = 4

function validateImageLayer(layer, path, errors) {
  for (const k of Object.keys(layer)) {
    if (IMAGE_LAYER_KEYS.has(k)) continue
    errors.push(['tilt', 'repeat', 'tile', 'shape', 'center'].includes(k) ? `${path}: an image layer takes no ${k}` : `${path}: unknown key "${k}"`)
  }
  if (typeof layer.src !== 'string' || !STV_PAINT_IMG.test(layer.src)) errors.push(`${path}.src must be a 7tv paint image (https://cdn.7tv.app/paint/...)`)
  if (typeof layer.anim !== 'boolean') errors.push(`${path}.anim must be a boolean`)
  if (layer.motion !== null && layer.motion !== undefined) errors.push(`${path}: an image layer cannot move`)
  if (!Array.isArray(layer.stops) || layer.stops.length < MIN_FILL_STOPS || layer.stops.length > IMAGE_MAX_STOPS) {
    errors.push(`${path}.stops must be an array of ${MIN_FILL_STOPS}-${IMAGE_MAX_STOPS} fallback stops`)
  } else {
    layer.stops.forEach((s, j) => validateFillStop(s, path, j, errors))
  }
}

function validateFillLayer(layer, i, errors) {
  const path = `fill.layers[${i}]`
  if (!isPlainObject(layer)) { errors.push(`${path} must be an object`); return }
  if (layer.kind === 'image') { validateImageLayer(layer, path, errors); return }
  const allowed = new Set(['kind', 'tilt', 'stops', 'repeat', 'tile', 'shape', 'center', 'motion'])
  for (const k of Object.keys(layer)) if (!allowed.has(k)) errors.push(`${path}: unknown key "${k}"`)
  if (!FILL_LAYER_KINDS.has(layer.kind)) errors.push(`${path}.kind must be one of linear|radial|conic|image`)
  if (layer.tilt !== undefined && !isStepInRange(layer.tilt, -180, 180, 0.5)) errors.push(`${path}.tilt must be a number -180..180 (0.5 step)`)

  if (!Array.isArray(layer.stops) || layer.stops.length < MIN_FILL_STOPS || layer.stops.length > MAX_FILL_STOPS) {
    errors.push(`${path}.stops must be an array of ${MIN_FILL_STOPS}-${MAX_FILL_STOPS} stops`)
  } else {
    layer.stops.forEach((s, j) => validateFillStop(s, path, j, errors))
  }

  if (layer.repeat !== undefined && typeof layer.repeat !== 'boolean') errors.push(`${path}.repeat must be a boolean`)
  if (layer.repeat === true) {
    if (!isPlainObject(layer.tile)) {
      errors.push(`${path}.tile is required when repeat is true`)
    } else {
      const allowedTile = new Set(['unit', 'size'])
      for (const k of Object.keys(layer.tile)) if (!allowedTile.has(k)) errors.push(`${path}.tile: unknown key "${k}"`)
      if (!FILL_TILE_UNITS.has(layer.tile.unit)) {
        errors.push(`${path}.tile.unit must be "name" or "px"`)
      } else if (layer.tile.unit === 'name') {
        if (!isNumInRange(layer.tile.size, MIN_FILL_TILE_NAME, MAX_FILL_TILE_NAME)) errors.push(`${path}.tile.size must be a number ${MIN_FILL_TILE_NAME}-${MAX_FILL_TILE_NAME} for unit "name"`)
      } else if (!isNumInRange(layer.tile.size, MIN_FILL_TILE_PX, MAX_FILL_TILE_PX)) {
        errors.push(`${path}.tile.size must be a number ${MIN_FILL_TILE_PX}-${MAX_FILL_TILE_PX} for unit "px"`)
      }
    }
  } else if (layer.tile !== undefined) {
    errors.push(`${path}.tile is only valid when repeat is true`)
  }

  if (layer.kind === 'radial') {
    if (layer.shape !== undefined && !FILL_SHAPES.has(layer.shape)) errors.push(`${path}.shape must be "circle" or "ellipse"`)
  } else if (layer.shape !== undefined) {
    errors.push(`${path}.shape is only valid for radial layers`)
  }

  if (layer.kind === 'radial' || layer.kind === 'conic') {
    if (layer.center !== undefined) validateFillCenter(layer.center, path, errors)
  } else if (layer.center !== undefined) {
    errors.push(`${path}.center is only valid for radial/conic layers`)
  }

  if (layer.motion !== null && layer.motion !== undefined) {
    const before = errors.length
    validateFillMotion(layer.motion, path, errors)
    if (errors.length === before && fillJumpsPerSecond(layer) > MAX_FILL_JUMPS_PER_SECOND + 1e-9) {
      errors.push(`${path}.motion jumps ${fillJumpsPerSecond(layer).toFixed(2)} times a second, at most ${MAX_FILL_JUMPS_PER_SECOND}: slow it down or use fewer jumps`)
    }
  }
}

function validateFillModulator(mod, path, errors, hasDepth) {
  if (mod === null || mod === undefined) return
  if (!isPlainObject(mod)) { errors.push(`${path} must be null or an object`); return }
  const allowed = hasDepth ? new Set(['speed', 'depth']) : new Set(['speed'])
  for (const k of Object.keys(mod)) if (!allowed.has(k)) errors.push(`${path}: unknown key "${k}"`)
  if (!isNumInRange(mod.speed, MIN_SPEED, MAX_SPEED)) errors.push(`${path}.speed must be a number ${MIN_SPEED}-${MAX_SPEED}`)
  if (hasDepth && !isNumInRange(mod.depth, 0.1, 0.9)) errors.push(`${path}.depth must be a number 0.1-0.9`)
}

/**
 * Validate a `fill` block on its own — strict (unknown keys rejected at
 * every level), bounds per the plan's spec, no silent repair of stop
 * collisions (a fill's hard edges are user-placed). Contrast is scored on
 * the FLATTENED, alpha-composited layer stack (fillContrast), not per stop.
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateFill(fill, opts = {}) {
  const errors = []
  if (!isPlainObject(fill)) return { ok: false, errors: ['fill must be an object'] }

  const allowedTop = new Set(['angle', 'layers', 'hue', 'breathe'])
  for (const k of Object.keys(fill)) if (!allowedTop.has(k)) errors.push(`fill: unknown key "${k}"`)
  if (!isStepInRange(fill.angle, 0, 360, 0.5)) errors.push('fill.angle must be a number 0-360 (0.5 step)')

  let layersOk = false
  if (!Array.isArray(fill.layers) || fill.layers.length < MIN_FILL_LAYERS || fill.layers.length > MAX_FILL_LAYERS) {
    errors.push(`fill.layers must be an array of ${MIN_FILL_LAYERS}-${MAX_FILL_LAYERS} layers`)
  } else {
    const before = errors.length
    fill.layers.forEach((layer, i) => validateFillLayer(layer, i, errors))
    if (fill.layers.filter(l => l?.kind === 'image').length > 1) errors.push('fill has more than one image layer, at most 1')
    const total = fill.layers.reduce((n, l) => n + (Array.isArray(l?.stops) ? l.stops.length : 0), 0)
    if (total > MAX_FILL_TOTAL_STOPS) errors.push(`fill has ${total} stops across its layers, at most ${MAX_FILL_TOTAL_STOPS}`)
    layersOk = errors.length === before
    // The floor scores an image by its fallback stops only; its own pixels can
    // be clear anywhere, and without the underlay those are holes in the name.
    // After layersOk, so the floor still reports alongside it.
    if (!opts.underlay && fill.layers.some(l => l?.kind === 'image')) errors.push('an image layer needs underlay: name (clear pixels in the picture would leave holes in the name)')
  }

  validateFillModulator(fill.hue, 'fill.hue', errors, false)
  validateFillModulator(fill.breathe, 'fill.breathe', errors, true)

  // Legibility floor — only once the layers are structurally sound, so a
  // malformed fill reports its real problem instead of also being called
  // unreadable off garbage stops.
  if (layersOk) {
    const weakest = opts.underlay ? fillContrast(fill.layers, PAINT_BG, PAINT_NAME_FLOOR_GREY) : fillContrast(fill.layers)
    if (weakest !== null && weakest < PAINT_MIN_CONTRAST - CONTRAST_EPS) {
      errors.push(
        `fill contrast ${weakest.toFixed(1)}:1 is below the ${PAINT_MIN_CONTRAST}:1 legibility floor against chat background — the darkest composited point is unreadable at name size`
      )
    }
  }

  return { ok: errors.length === 0, errors }
}

/**
 * Effect-budget cost of a fill block: one per DISTINCT motion group across
 * its layers, plus one each for `hue`/`breathe` — mirrors how a v1/v2 paint-
 * slot effect always cost exactly one animation. A free-tier fill (maxEffects
 * 0) therefore has to leave every layer's `motion` null and both modulators
 * null: static fill only, same free/plus line `base` already drew.
 */
export function fillEffectCount(fill) {
  if (!isPlainObject(fill)) return 0
  const groups = new Set()
  if (Array.isArray(fill.layers)) {
    for (const layer of fill.layers) {
      const key = isPlainObject(layer) ? motionGroupKey(layer.motion) : null
      if (key) groups.add(key)
    }
  }
  return groups.size + (isPlainObject(fill.hue) ? 1 : 0) + (isPlainObject(fill.breathe) ? 1 : 0)
}

// ── validation ───────────────────────────────────────────────────────────

function validateOutline(outline, errors) {
  if (!isPlainObject(outline)) { errors.push('outline must be an object'); return }
  for (const k of Object.keys(outline)) if (k !== 'width' && k !== 'color') errors.push(`outline: unknown key "${k}"`)
  if (!isStepInRange(outline.width, MIN_OUTLINE_WIDTH, MAX_OUTLINE_WIDTH, OUTLINE_WIDTH_STEP)) {
    errors.push(`outline.width must be ${MIN_OUTLINE_WIDTH}-${MAX_OUTLINE_WIDTH} in ${OUTLINE_WIDTH_STEP} steps`)
  }
  if (!isFillColor(outline.color)) errors.push('outline.color must match #rrggbb or #rrggbbaa')
}

/** Every stop of every layer is fully opaque, every layer covers the whole name
 *  (a tile that does not repeat leaves the rest bare), and nothing modulates
 *  the fill's opacity: no glyph pixel is ever seen through the fill. A moving
 *  fill's shadows are a text-shadow on the host, which paints IN FRONT of a
 *  clip-text layer left on the host, so one see-through layer anywhere would
 *  let the shadow show over the fill instead of under it. */
function fillIsOpaque(fill) {
  if (fill.breathe) return false
  // an image can be transparent anywhere, whatever its fallback stops say
  return fill.layers.every(l => l?.kind !== 'image' && Array.isArray(l?.stops) && !(l.tile && !l.repeat) && l.stops.every(s => {
    const c = typeof s?.color === 'string' ? s.color.toLowerCase() : ''
    return c.length === 7 || (c.length === 9 && c.endsWith('ff'))
  }))
}

function validateShadows(spec, errors) {
  const list = spec.shadows
  if (!Array.isArray(list) || list.length < MIN_SHADOWS || list.length > MAX_SHADOWS) {
    errors.push(`shadows must be an array of ${MIN_SHADOWS}-${MAX_SHADOWS} shadows`)
    return
  }
  list.forEach((h, i) => {
    const at = `shadows[${i}]`
    if (!isPlainObject(h)) { errors.push(`${at} must be an object`); return }
    for (const k of Object.keys(h)) if (!['x', 'y', 'blur', 'color'].includes(k)) errors.push(`${at}: unknown key "${k}"`)
    for (const k of ['x', 'y']) {
      if (!isStepInRange(h[k], -SHADOW_POS_LIMIT, SHADOW_POS_LIMIT, SHADOW_POS_STEP)) {
        errors.push(`${at}.${k} must be ${-SHADOW_POS_LIMIT}..${SHADOW_POS_LIMIT} in ${SHADOW_POS_STEP} steps`)
      }
    }
    if (!isStepInRange(h.blur, 0, MAX_SHADOW_BLUR, SHADOW_BLUR_STEP)) errors.push(`${at}.blur must be 0-${MAX_SHADOW_BLUR} in ${SHADOW_BLUR_STEP} steps`)
    if (!isFillColor(h.color)) errors.push(`${at}.color must match #rrggbb or #rrggbbaa`)
  })
  if (!isPlainObject(spec.fill)) { errors.push('shadows require fill'); return }
  // A moving fill expands the chain into 2^n - 1 text-shadow terms (chainedTextShadows).
  if (list.length > MAX_MOVING_SHADOWS && compositedFillPlan(spec)) errors.push(`a moving fill takes at most ${MAX_MOVING_SHADOWS} shadows`)
  if (filterHostile(spec.effects)) errors.push('shadows cannot be combined with ripple or tumble (they need the name\'s filter)')
  // Under a moving fill the shadows are a text-shadow on the host glyphs, which
  // shows through any transparent part of the fill (a filter would not).
  if (spec.underlay !== 'name' && !fillIsOpaque(spec.fill)) {
    errors.push('shadows over a transparent fill need underlay: name, or make every stop opaque')
  }
  // With an outline the mounted fill sits behind the host text (see
  // buildFillLayersCss), where a text-shadow would land on top of it.
  if (isPlainObject(spec.outline) && compositedFillPlan(spec)) errors.push('shadows with an outline need a fill that does not move')
}

/**
 * Validate a paint spec against v1 schema + safety rules.
 * @param {*} spec
 * @param {{ maxEffects?: number }} [opts] — optional tier cap on effect-layer
 *   count (defaults to the structural MAX_EFFECTS). Threaded from the server
 *   save gate (0 free / 3 plus) and the builder so both share one cap check.
 * @returns {{ ok: boolean, errors: string[] }}
 */
/** `spec` minus its legacy fallback layer; a legacy layer that is not exactly
 *  the one withLegacyFallback derives (or that sits anywhere but the bottom,
 *  twice, or without the underlay it exists for) is an error pushed on `errors`. */
function withoutLegacyLayer(spec, errors) {
  if (!isPlainObject(spec.fill) || !Array.isArray(spec.fill.layers) || !spec.fill.layers.some(isLegacyFillLayer)) return spec
  const { layers } = spec.fill
  if (layers.filter(isLegacyFillLayer).length > 1 || !isLegacyFillLayer(layers[0]) || JSON.stringify(layers[0]) !== JSON.stringify(legacyFillLayer())) {
    errors.push('fill: the legacy fallback layer must be the one derived layer at the bottom')
  } else if (spec.underlay !== 'name') {
    errors.push('fill: a legacy fallback layer needs underlay: name')
  }
  return { ...spec, fill: { ...spec.fill, layers: layers.filter(l => !isLegacyFillLayer(l)) } }
}

export function validatePaintSpec(spec, opts = {}) {
  const errors = []
  const maxEffects = Number.isInteger(opts.maxEffects) && opts.maxEffects >= 0
    ? Math.min(opts.maxEffects, MAX_EFFECTS)
    : MAX_EFFECTS

  if (!isPlainObject(spec)) {
    return { ok: false, errors: ['spec must be an object'] }
  }
  if (spec.v !== 1 && spec.v !== 2) {
    errors.push('v must be 1 or 2')
  }
  // The stored spec carries a derived fallback layer (withLegacyFallback); it is
  // checked against the one shape the save derives and then judged without it,
  // so it never counts against the layer / stop limits or the contrast floor.
  spec = withoutLegacyLayer(spec, errors)

  // ── scene (v2 diorama block — see scene-spec.js) ──
  if (spec.scene !== null && spec.scene !== undefined) {
    if (spec.v !== 2) {
      errors.push('scene requires v: 2')
    } else {
      validateSceneSpec(spec.scene, errors)
    }
  }

  // ── base ──
  if (!isPlainObject(spec.base)) {
    errors.push('base must be an object')
  } else {
    const { type, angle, stops, tileWidth } = spec.base
    if (!BASE_TYPES.has(type)) {
      errors.push(`base.type must be one of solid|linear|conic|repeating-linear, got ${JSON.stringify(type)}`)
    }
    if (!isIntInRange(angle, 0, 360)) {
      errors.push('base.angle must be an integer 0-360')
    }
    // Only meaningful for the banded fill (matrix/holo/lava's replacement —
    // see repeatingBandsCss), but checked whenever it's PRESENT so a spec
    // can't carry a garbage value that only surfaces once someone switches
    // fill types onto it later.
    if (tileWidth !== undefined && !isIntInRange(tileWidth, MIN_TILE_WIDTH, MAX_TILE_WIDTH)) {
      errors.push(`base.tileWidth must be an integer ${MIN_TILE_WIDTH}-${MAX_TILE_WIDTH}`)
    }
    if (type === 'repeating-linear' && tileWidth === undefined) {
      errors.push('base.tileWidth is required when base.type is repeating-linear')
    }
    if (!Array.isArray(stops) || stops.length < MIN_STOPS || stops.length > MAX_STOPS) {
      errors.push(`base.stops must be an array of ${MIN_STOPS}-${MAX_STOPS} stops`)
    } else {
      stops.forEach((s, i) => {
        if (!isPlainObject(s) || typeof s.color !== 'string' || !HEX_RE.test(s.color)) {
          errors.push(`base.stops[${i}].color must match #rrggbb`)
        }
        if (!isIntInRange(s.pos, 0, 100)) {
          errors.push(`base.stops[${i}].pos must be an integer 0-100`)
        }
      })
      if (type === 'solid' && stops.length !== 1) {
        errors.push('base.type solid requires exactly 1 stop')
      }
      // Two stops at the same position compile to a zero-width band — no
      // visible run between them, and (for pan/conic, which append a wrap
      // duplicate of their own) a hard edge at the seam. Checked on the
      // rounded ints the compiler actually emits, not the raw input, so a
      // spec that only collides after rounding is still caught.
      const posCounts = new Map()
      stops.forEach(s => {
        if (isIntInRange(s.pos, 0, 100)) posCounts.set(s.pos, (posCounts.get(s.pos) || 0) + 1)
      })
      for (const [pos, count] of posCounts) {
        if (count > 1) errors.push(`base.stops has ${count} stops at pos ${pos} — two stops at the same position compile to a zero-width band`)
      }
      // Legibility floor — scored on the DIMMEST stop, because that is the
      // part of the name that disappears. Only runs once the stops are
      // structurally sound, so a malformed spec reports its real problem
      // instead of also being called unreadable.
      // Skipped under a fill: there `base` is the derived legacy shadow, and
      // the floor that matters is the fill's own, scored on its composited
      // stack (validateFill) — a dark stop beneath an opaque upper layer is
      // legible there and would be refused here for a picture nobody sees.
      const weakest = isPlainObject(spec.fill) ? null : paintContrast(stops)
      if (weakest !== null && weakest < PAINT_MIN_CONTRAST - CONTRAST_EPS) {
        errors.push(
          `base.stops contrast ${weakest.toFixed(1)}:1 is below the ${PAINT_MIN_CONTRAST}:1 legibility floor against chat background — the darkest stop is unreadable at name size`
        )
      }
    }
  }

  // ── effects (fill's own motion/hue/breathe joins this SAME budget — see
  // fillEffectCount — since fill is the paint-slot effects' replacement, not
  // a second allowance alongside them) ──
  const hasFill = isPlainObject(spec.fill)
  const fillCount = hasFill ? fillEffectCount(spec.fill) : 0
  // With a fill, the paint-slot effect in `effects` is its legacy SHADOW (see
  // withLegacyShadow) — the compiler never runs it here, only an old extension
  // does. So it spends no budget and clashes with nothing: the fill's own
  // motion/hue/breathe already paid for what it stands in for.
  const isShadow = e => hasFill && isPlainObject(e) && EFFECTS[e.id]?.slot === 'paint'
  const liveEffectCount = Array.isArray(spec.effects) ? spec.effects.filter(e => !isShadow(e)).length : 0
  if (!Array.isArray(spec.effects)) {
    errors.push('effects must be an array')
  } else if (liveEffectCount + fillCount > maxEffects) {
    errors.push(maxEffects === 0
      ? 'effects require plus — free paints are static (0 effect layers)'
      : `effects must have at most ${maxEffects} ${maxEffects === 1 ? 'entry' : 'entries'}${fillCount ? ' (incl. fill motion/hue/breathe)' : ''}`)
  } else {
    const seenIds = new Set()
    let paintCount = 0
    let motionCount = 0
    let structurallyValid = true

    spec.effects.forEach((e, i) => {
      if (!isPlainObject(e)) {
        errors.push(`effects[${i}] must be an object`)
        structurallyValid = false
        return
      }
      if (!EFFECT_IDS.has(e.id)) {
        errors.push(`effects[${i}].id unknown: ${JSON.stringify(e.id)}`)
        structurallyValid = false
        return
      }
      if (!isNumInRange(e.speed, MIN_SPEED, MAX_SPEED)) {
        errors.push(`effects[${i}].speed must be a number ${MIN_SPEED}-${MAX_SPEED}`)
        structurallyValid = false
      }
      if (seenIds.has(e.id)) {
        errors.push(`duplicate effect id: ${e.id}`)
      }
      seenIds.add(e.id)

      // pan's three optional knobs — scale/loop/skew. Every other effect
      // ignores these keys if present (no other effect reads them), so they
      // are only checked on pan itself, and only when present: a bare
      // {id:'pan',speed} is still the whole valid spec it always was.
      if (e.id === 'pan') {
        if (e.scale !== undefined && !isIntInRange(e.scale, PAN_MIN_SCALE, PAN_MAX_SCALE)) {
          errors.push(`effects[${i}].scale must be an integer ${PAN_MIN_SCALE}-${PAN_MAX_SCALE}`)
        }
        if (e.loop !== undefined && e.loop !== 'wrap' && e.loop !== 'bounce') {
          errors.push(`effects[${i}].loop must be "wrap" or "bounce"`)
        }
        if (e.skew !== undefined && typeof e.skew !== 'boolean') {
          errors.push(`effects[${i}].skew must be a boolean`)
        }
      }

      const meta = EFFECTS[e.id]
      if (meta.slot === 'paint') paintCount++
      else motionCount++
      const clash = isShadow(e) ? null : effectConflict(e.id, spec.effects.slice(0, i).filter(o => !isShadow(o)))
      if (clash && !clash.startsWith('at most')) {
        errors.push(`effects: ${clash} — pick effects with different motion targets`)
      }
    })

    if (structurallyValid) {
      if (paintCount > 1) errors.push('at most 1 paint-slot effect allowed (paint effects are mutually exclusive)')
      if (motionCount > 2) errors.push('at most 2 motion-slot effects allowed')
    }
  }

  // ── fill (additive v1/v2 block) ──
  if (spec.fill !== null && spec.fill !== undefined) {
    const fillResult = validateFill(spec.fill, { underlay: spec.underlay === 'name' })
    errors.push(...fillResult.errors)
  }

  // ── underlay + outline (additive, both optional; an old compiler ignores
  // them and the paint looks as it did) ──
  if (spec.underlay !== null && spec.underlay !== undefined) {
    if (spec.underlay !== 'name') errors.push('underlay must be "name"')
    else if (!isPlainObject(spec.fill)) errors.push('underlay requires fill')
  }
  if (spec.outline !== null && spec.outline !== undefined) validateOutline(spec.outline, errors)
  if (spec.shadows !== null && spec.shadows !== undefined) validateShadows(spec, errors)

  // ── glow ──
  if (spec.glow !== null && spec.glow !== undefined) {
    if (!isPlainObject(spec.glow)) {
      errors.push('glow must be null or an object')
    } else {
      if (typeof spec.glow.color !== 'string' || !HEX_RE.test(spec.glow.color)) {
        errors.push('glow.color must match #rrggbb')
      }
      if (!GLOW_STRENGTHS.has(spec.glow.strength)) {
        errors.push('glow.strength must be 1 or 2')
      }
    }
  }

  return { ok: errors.length === 0, errors }
}

/** #rrggbbaa -> #rrggbb. Legacy stops (base/scene) never carry alpha. */
function stripFillAlpha(hex) {
  return typeof hex === 'string' && hex.length === 9 ? hex.slice(0, 7) : hex
}

/**
 * A v1/v2-valid base+effects APPROXIMATION of a fill block, so an old
 * extension build (which has never heard of `fill`) still renders something
 * sane instead of nothing: first layer's stops -> base linear/conic, its
 * motion -> pan/conic, hue/breathe -> hue/pulse. Only ever ONE paint-slot
 * effect (a valid spec allows at most one), so when a fill has a motion AND
 * a modulator, the motion wins — a moving shadow beats a modulated static
 * one for "still recognisably this paint".
 *
 * Legacy stops are plain #rrggbb (alpha stripped) and MAY NOT collide on
 * position (unlike fill's own, deliberately unchecked, hard edges) —
 * repaired here, for the shadow only, exactly like an already-saved
 * colliding spec is repaired at compile time elsewhere.
 * @param {object} fill
 * @returns {{ base: object, effects: object[], glow: null }}
 */
export function legacyShadowOf(fill) {
  const fallback = { base: { type: 'solid', angle: 0, stops: [{ color: '#e4e4e4', pos: 0 }] }, effects: [], glow: null }
  if (!isPlainObject(fill) || !Array.isArray(fill.layers) || !fill.layers.length) return fallback

  const first = fill.layers.find(isPlainObject) || null
  if (!first) return fallback

  const angle = safeAngle(Number(fill.angle) + Number(first.tilt || 0))
  const rawStops = Array.isArray(first.stops) ? first.stops.slice(0, MAX_STOPS) : []
  const repaired = repairStopCollisions(
    rawStops
      .filter(s => isPlainObject(s) && isFillColor(s?.color) && isNumInRange(s?.pos, 0, 100))
      .map(s => ({ color: stripFillAlpha(s.color), pos: Math.round(s.pos) }))
  )
  const legacyStops = repaired.length ? repaired : [{ color: '#e4e4e4', pos: 0 }]

  const kind = first.kind === 'conic' ? 'conic' : 'linear'
  const base = { type: kind, angle, stops: legacyStops }

  const effects = []
  if (isPlainObject(first.motion)) {
    effects.push(first.motion.type === 'spin'
      ? { id: 'conic', speed: safeSpeed(first.motion.speed) }
      : { id: 'pan', speed: safeSpeed(first.motion.speed), loop: first.motion.loop === 'bounce' ? 'bounce' : 'wrap' })
  } else if (isPlainObject(fill.hue)) {
    effects.push({ id: 'hue', speed: safeSpeed(fill.hue.speed) })
  } else if (isPlainObject(fill.breathe)) {
    effects.push({ id: 'pulse', speed: safeSpeed(fill.breathe.speed) })
  }

  return { base, effects, glow: null }
}

// ── stops beyond the edges ─────────────────────────────────────────────────
// 7tv gradients routinely carry stops before 0 or after 100 (the part of the
// ramp the name never shows). Authoring accepts them; what is STORED is the
// equivalent list clipped to [0,100], so every compiler, old or new, draws the
// same paint and the validator's 0..100 rule stays the one rule.

const CLIP_HINT_SAMPLES = 4

const fillHex2 = n => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0')

/** Colour between two fill colours at t, the way a css gradient mixes them:
 * premultiplied by alpha, so a fade to transparent does not drag through grey. */
export function mixFillColors(c1, c2, t) {
  const p = parseFillColor(c1)
  const q = parseFillColor(c2)
  const a = p.a * (1 - t) + q.a * t
  const ch = (u, v) => (a > 0 ? (u * p.a * (1 - t) + v * q.a * t) / a : 0)
  const alpha = Math.round(a * 255)
  const rgb = `#${fillHex2(ch(p.r, q.r))}${fillHex2(ch(p.g, q.g))}${fillHex2(ch(p.b, q.b))}`
  return alpha === 255 ? rgb : `${rgb}${fillHex2(alpha)}`
}

/** t after css's colour hint (h = 0..1 of the gap; 0.5 is the plain blend). */
function hintCurve(t, h) {
  if (h <= 0) return t >= 1 ? 1 : 0
  if (h >= 1) return t <= 0 ? 0 : 1
  return t ** (Math.log(0.5) / Math.log(h))
}

/** The colour of the gap a -> b at absolute position `at`. */
function colorInGap(a, b, at) {
  const gap = b.pos - a.pos
  if (gap <= 0) return b.color
  let t = (at - a.pos) / gap
  if (a.hint !== undefined && a.hint !== 50) t = hintCurve(t, a.hint / 100)
  return mixFillColors(a.color, b.color, t)
}

const r1p = n => Math.round(n * 10) / 10

/** Exact samples of the gap a -> b between positions lo..hi, strictly inside
 * it. A hint bends the gap into a power curve; clipped, the rest is no longer
 * one, so it is rebuilt from a few points of the original instead. */
function sampleGap(a, b, lo, hi) {
  const out = []
  for (let k = 1; k <= CLIP_HINT_SAMPLES; k++) {
    const at = r1p(lo + (hi - lo) * k / (CLIP_HINT_SAMPLES + 1))
    if (at > lo && at < hi && (!out.length || at > out.at(-1).pos)) out.push({ color: colorInGap(a, b, at), pos: at })
  }
  return out
}

const hinted = s => s.hint !== undefined && s.hint !== 50

/** Everything left of 0 folded into one stop at 0. */
function clipLeft(stops) {
  const k = stops.findIndex(s => s.pos >= 0)
  if (k === -1) return [{ color: stops.at(-1).color, pos: 0 }]
  if (k === 0 || stops[k].pos === 0) return stops.slice(k)
  const a = stops[k - 1]
  const b = stops[k]
  const edge = { color: colorInGap(a, b, 0), pos: 0 }
  return [edge, ...(hinted(a) ? sampleGap(a, b, 0, b.pos) : []), ...stops.slice(k)]
}

/** Everything right of 100 folded into one stop at 100. */
function clipRight(stops) {
  const k = stops.findLastIndex(s => s.pos <= 100)
  if (k === -1) return [{ color: stops[0].color, pos: 100 }]
  const kept = stops.slice(0, k + 1)
  if (k === stops.length - 1) return kept
  const a = stops[k]
  const b = stops[k + 1]
  if (a.pos === 100) {
    delete kept[k].hint
    return kept
  }
  const edge = { color: colorInGap(a, b, 100), pos: 100 }
  if (!hinted(a)) return [...kept, edge]
  const { hint, ...plain } = a
  return [...kept.slice(0, k), plain, ...sampleGap(a, b, a.pos, 100), edge]
}

/**
 * A non-repeating layer's stops with everything outside 0..100 folded away.
 * Colours at 0 and 100 are the css-interpolated ones (premultiplied alpha,
 * hints honoured), hard stops (equal positions) survive, and a list already
 * inside 0..100 comes back as the same array, untouched. Positions are first
 * clamped to the running maximum, which is what css does to an out-of-order
 * list; the compiler's sort-by-pos is only the same thing for sorted input.
 * @param {object[]} stops [{color, pos, hint?}]
 * @returns {object[]}
 */
export function canonicalFillStops(stops) {
  if (!Array.isArray(stops) || !stops.length) return stops
  if (!stops.every(s => isPlainObject(s) && isFillColor(s.color) && Number.isFinite(s.pos))) return stops
  if (stops.every(s => s.pos >= 0 && s.pos <= 100)) return stops
  let top = -Infinity
  const list = stops.map(s => {
    top = Math.max(top, s.pos)
    return { ...s, color: s.color.toLowerCase(), pos: top }
  })
  return clipRight(clipLeft(list))
}

/** spec with every non-repeating fill layer's stops canonicalised; as-is when
 * nothing needed it. */
export function canonicalFillSpec(spec) {
  if (!isPlainObject(spec) || !isPlainObject(spec.fill) || !Array.isArray(spec.fill.layers)) return spec
  let changed = false
  const layers = spec.fill.layers.map(l => {
    if (!isPlainObject(l) || l.repeat === true) return l
    const stops = canonicalFillStops(l.stops)
    if (stops === l.stops) return l
    changed = true
    return { ...l, stops }
  })
  return changed ? { ...spec, fill: { ...spec.fill, layers } } : spec
}

/**
 * A fill spec with its legacy `base` + paint-slot effect derived from the fill
 * (legacyShadowOf) — what gets STORED, so an old extension that has never heard
 * of `fill` still paints something recognisable. Motion-slot effects are the
 * user's and pass through untouched; any paint-slot effect already present is
 * replaced, never kept — it would be a stale shadow of a fill since edited.
 * Shared by the builder (what it validates and sends) and the save route
 * (which re-derives, so a client can never store a shadow that lies).
 * A spec with no fill comes back as-is.
 */
export function withLegacyShadow(spec) {
  if (!isPlainObject(spec) || !isPlainObject(spec.fill)) return spec
  const shadow = legacyShadowOf(spec.fill)
  const effects = (Array.isArray(spec.effects) ? spec.effects : []).filter(e => !(isPlainObject(e) && EFFECTS[e.id]?.slot === 'paint'))
  return { ...spec, base: shadow.base, effects: [...effects, ...shadow.effects] }
}

/**
 * Everything derived from a fill at save time, in order: stops folded into
 * 0..100 (canonicalFillSpec), then the legacy shadow. The builder validates and
 * sends this; the save route re-derives it, so a client can never store either
 * projection lying about its fill.
 */
export function withLegacyProjections(spec) {
  return withLegacyFallback(withLegacyGlow(withLegacyShadow(canonicalFillSpec(withoutStoredLegacyLayer(spec)))))
}

/** The bottom layer an old compiler draws in place of the underlay it has never
 *  heard of: opaque white, the default name colour, which clears the floor.
 *  Two stops, not one: a one-stop CSS gradient is not valid in every browser. */
function legacyFillLayer() {
  return { kind: 'linear', stops: [{ color: '#ffffff', pos: 0 }, { color: '#ffffff', pos: 100 }], legacy: true }
}

/** `spec` with any stored legacy fallback layer dropped: it is derived, so every
 *  save starts from the authored layers and re-derives, and it cannot pile up. */
function withoutStoredLegacyLayer(spec) {
  if (!isPlainObject(spec?.fill) || !Array.isArray(spec.fill.layers) || !spec.fill.layers.some(isLegacyFillLayer)) return spec
  return { ...spec, fill: { ...spec.fill, layers: spec.fill.layers.filter(l => !isLegacyFillLayer(l)) } }
}

/**
 * An extension that predates `underlay` compiles a fill straight to
 * clip-text with `color:transparent`, so a fill with any see-through stop
 * (every 7TV import with clear areas, every underlay fill) draws nothing there
 * and an invisible name where it is clear all over. When the underlay is what
 * makes such a fill legible, store an opaque white layer at index 0: the old
 * compiler paints layers bottom-first, in the first MAX_FILL_LAYERS, and
 * ignores keys it does not know, so it draws white beneath the fill. The
 * current compiler skips it (fillDrawLayers) since its underlay is already
 * there. Costs a 4-layer fill its top layer in the oldest builds, which is
 * still a visible name. Re-derived every save; a spec that needs none, or has
 * no usable fill, comes back as-is.
 */
export function withLegacyFallback(spec) {
  if (!isPlainObject(spec) || spec.underlay !== 'name' || !isPlainObject(spec.fill) || !Array.isArray(spec.fill.layers)) return spec
  if (!spec.fill.layers.length || fillIsOpaque(spec.fill)) return spec
  return { ...spec, fill: { ...spec.fill, layers: [legacyFillLayer(), ...spec.fill.layers] } }
}

/**
 * An old extension has never heard of `shadows`, so a spec that has them also
 * stores a `glow` in the first shadow's colour — the nearest thing it can draw.
 * The current compiler ignores `glow` whenever shadows exist, so this never
 * shows twice. Re-derived on every save, like the legacy shadow, so it cannot
 * go stale; a spec without usable shadows is returned untouched.
 */
export function withLegacyGlow(spec) {
  const first = Array.isArray(spec?.shadows) ? spec.shadows[0] : null
  if (!isPlainObject(spec) || !isPlainObject(first) || !isFillColor(first.color)) return spec
  return { ...spec, glow: { color: first.color.slice(0, 7).toLowerCase(), strength: Number(first.blur) > 4 ? 2 : 1 } }
}

/**
 * The spec the builder EDITS: always a fill. A saved fill is itself; a legacy
 * paint takes its upgradeSpec form; one with no fill form at all (a solid or
 * static gradient, `reveal`, a wobbling `pan`) becomes its base as one layer.
 * `dropped` names what saving will lose — `reveal` has no fill equivalent and
 * a pan's wobble has no fill knob — so the builder can say so rather than
 * quietly deleting it on the first save.
 * @returns {{ spec: object, dropped: string|null }}
 */
export function editableFillSpec(spec) {
  spec = withoutStoredLegacyLayer(spec)
  if (!isPlainObject(spec) || isPlainObject(spec.fill)) return { spec, dropped: null }
  const base = isPlainObject(spec.base) ? spec.base : { type: 'solid', angle: 0, stops: [{ color: '#e4e4e4', pos: 0 }] }
  const effects = Array.isArray(spec.effects) ? spec.effects : []
  const paint = effects.find(e => isPlainObject(e) && EFFECTS[e.id]?.slot === 'paint') || null
  const angle = isIntInRange(base.angle, 0, 360) ? base.angle : 0
  const rest = effects.filter(e => e !== paint)
  if (paint?.id === 'pan' && paint.skew) {
    const built = upgradePan(base, paint)
    return { spec: { ...spec, effects: rest, fill: { angle, layers: built.layers, hue: null, breathe: null } }, dropped: 'wobble' }
  }
  const up = upgradeSpec(spec)
  if (up !== spec && isPlainObject(up.fill)) return { spec: up, dropped: null }
  const fill = { angle, layers: [baseAsFillLayer(base)], hue: null, breathe: null }
  return { spec: { ...spec, effects: rest, fill }, dropped: paint ? paint.id : null }
}
// ── builder copy ───────────────────────────────────────────────────────────
// The effect names and one-line descriptions the builder's chips and rows
// print. Deliberately NOT fields on paint-spec's EFFECTS table: that table is
// read by the compiler on the render path, so every byte of UI prose in it
// shipped in the boot closure of every route to be read by nobody — the
// renderer has never looked at a label. Keyed by the same ids; every EFFECTS
// id must have a row and no row may name an unknown id, which
// tests/client/paint-spec.test.js pins.
export const EFFECT_COPY = {
  pan: { label: 'gradient pan', desc: 'slides the gradient across the name' },
  conic: { label: 'conic sweep', desc: 'spins the gradient around the name' },
  hue: { label: 'hue cycle', desc: 'cycles the whole name through the colour wheel' },
  glint: { label: 'shimmer glint', desc: 'a bright streak sweeps across once per cycle' },
  reveal: { label: 'mask reveal', desc: 'a soft mask wipes the name in and out' },
  stripes: { label: 'barber stripes', desc: 'diagonal bands of your colours, rolling' },
  stardust: { label: 'stardust', desc: 'sparkle dots drifting over your fill' },
  pulse: { label: 'pulse', desc: 'the whole name breathes brighter and dimmer' },
  wave: { label: 'letter wave', desc: 'letters ripple in a wave, one after another' },
  ripple: { label: 'rainbow ripple', desc: 'letters cycle through the rainbow, one after another' },
  coin: { label: 'coin spin', desc: 'the whole name spins like a coin' },
  heli: { label: 'spin', desc: 'the whole name spins flat' },
  float: { label: 'zero-g float', desc: 'drifts gently up and down' },
  heart: { label: 'heartbeat', desc: 'pulses to a heartbeat rhythm' },
  wobble: { label: 'wobble stretch', desc: 'stretches and squashes rhythmically' },
  swing: { label: 'pendulum', desc: 'swings side to side like a pendulum' },
  tumble: { label: 'letter tumble', desc: 'letters flip end over end, one after another' },
  neon: { label: 'neon breathe', desc: 'the glow breathes brighter and dimmer' },
  glitch: { label: 'glitch', desc: 'the shadow flickers and jumps' },
  jitter: { label: 'jitter', desc: 'shakes with a nervous jitter' },
  hop: { label: 'letter hop', desc: 'letters hop up and down, one after another' },
  twirl: { label: 'letter twirl', desc: 'letters spin in place, one after another' },
  type: { label: 'typewriter', desc: 'letters type in and out like a typewriter' },
  flicker: { label: 'flicker', desc: 'fades in and out like a failing bulb' },
}
