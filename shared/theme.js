// The colour theme engine: ONE pure module every client mirrors (the extension byte-copies this file,
// the rust clients port it and run shared/themes.vectors.json against it). No imports, no DOM, no clock.
//
// A theme is a terminal colour scheme over the house's eight slots: bg, fg, red, green, yellow, blue,
// magenta, cyan. Meanings never move (red = error, green = ok/live, yellow = warn); only the RGB does.
// Everything else the UI paints is DERIVED from the eight, never stored: the zebra stripe, the dim greys,
// the event fills, the mention fill, the hover pair, the heat ramp, the name-lift ratio.
//
// DARK ONLY. clampTheme() keeps any eight colours dark and readable instead of refusing them:
//   bg  luminance <= BG_MAX_LUM (0.0375): white text lands ~12:1 and red text stays >= 3:1
//   fg  >= 7:1 on bg
//   each accent >= 4.5:1 on bg
// and deriveTheme holds the rest: text on the zebra stripe stays >= 4.5:1 (the stripe stops short of the text
// before it would pass it), the dim greys keep heatsync's own contrast on their grounds.
// It lowers the bg's brightness (hue and saturation kept) and lifts HSL lightness of text colours (hue kept).
//
// The default theme "heatsync" is today's ANSI palette: every derived value equals shared/brand/tokens.json
// and public/css/core/variables.css byte for byte (tests/unit/theme.test.ts proves it).
//
// Brand marks (#ff8700 [H], twitch #c8a8ff, mod badge #00ad03) and user content (name colours, paints,
// emotes) are never themed and are not in here.

/** @typedef {'bg'|'fg'|'red'|'green'|'yellow'|'blue'|'magenta'|'cyan'} Slot */
/** @typedef {Exclude<Slot, 'bg'|'fg'>} Accent */

/** the eight slots, in code order @type {Slot[]} */
export const SLOTS = ['bg', 'fg', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan']
/** the six accent colours (everything but bg and fg) @type {Accent[]} */
export const ACCENTS = ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan']

/** the brightest background that still holds the text on it (white ~12:1, red >= 3:1) */
export const BG_MAX_LUM = 0.0375
/** body text on the background */
export const FG_MIN_RATIO = 7
/** each accent colour on the background */
export const ACCENT_MIN_RATIO = 4.5
/** the label colour of an event fill (yellow on olive...) on its fill — heatsync's own worst is 3.8 */
export const FILL_LABEL_MIN_RATIO = 3
/** body text on a fill or the mention row */
export const FILL_FG_MIN_RATIO = 4.5
/** body text on the zebra stripe: the stripe never rises past the point where the text drops under this */
export const FG_ON_ZEBRA_MIN_RATIO = 4.5
/** names clear this against the zebra stripe, the lighter of the two grounds they sit on */
export const NAME_MIN_RATIO = 3

/** the code format: `hs1:` + the eight slots as bare lowercase hex joined by `.` */
export const CODE_PREFIX = 'hs1:'
export const CODE_MAX_LEN = 80
export const DEFAULT_THEME_ID = 'heatsync'

// How much of the accent a fill carries over the bg: 128/255 is what ANSI "dim" is (#808000 from #ffff00).
const FILL_K = 128
// The mention row (needs you): xterm 52 and 88 over the bg, the dim twin of red.
const MENTION_K = 95
const MENTION_STRIPE_K = 135
// What the hand-picked heatsync greys have, kept as ratios so a tinted bg gets the same legibility.
const ZEBRA_ON_BLACK = '#444444'
const DIM_ON_BLACK = '#808080'
const DIM_STRIPE_ON_STRIPE = '#bcbcbc'

/**
 * Presets, all dark. Eight hexes each, upstream colours of the MIT-licensed schemes; where an upstream value
 * fell under a floor it is lifted (HSL lightness, hue kept) and the change is noted beside it.
 * @type {Record<string, {name: string, bg: string, fg: string, red: string, green: string, yellow: string, blue: string, magenta: string, cyan: string}>}
 */
export const PRESETS = {
  // today's house look: ANSI 0-7 (shared/brand/tokens.json palette)
  heatsync: { name: 'heatsync', bg: '#000000', fg: '#ffffff', red: '#ff0000', green: '#00ff00', yellow: '#ffff00', blue: '#8888ff', magenta: '#ff00ff', cyan: '#00ffff' },
  // the same hues softened: near-black ground, off-white text, pastel accents (ours)
  soft: { name: 'soft black', bg: '#121212', fg: '#e0e0e0', red: '#ff6666', green: '#66ff66', yellow: '#ffff66', blue: '#9999ff', magenta: '#ff66ff', cyan: '#66ffff' },
  // gruvbox dark, bright accents. https://github.com/morhetz/gruvbox (MIT). red lifted from #fb4934 (4.1:1)
  gruvbox: { name: 'gruvbox', bg: '#282828', fg: '#ebdbb2', red: '#fb5441', green: '#b8bb26', yellow: '#fabd2f', blue: '#83a598', magenta: '#d3869b', cyan: '#8ec07c' },
  // nord. https://github.com/nordtheme/nord (MIT). red lifted from #bf616a, magenta from #b48ead (both under 4.5:1)
  nord: { name: 'nord', bg: '#2e3440', fg: '#d8dee9', red: '#cf8990', green: '#a3be8c', yellow: '#ebcb8b', blue: '#81a1c1', magenta: '#b691af', cyan: '#88c0d0' },
  // dracula. https://github.com/dracula/dracula-theme (MIT)
  dracula: { name: 'dracula', bg: '#282a36', fg: '#f8f8f2', red: '#ff5555', green: '#50fa7b', yellow: '#f1fa8c', blue: '#bd93f9', magenta: '#ff79c6', cyan: '#8be9fd' },
  // solarized dark. https://github.com/altercation/solarized (MIT). lifted to the floors: text from base1 #93a1a1 (6.1:1),
  // red from #dc322f, blue from #268bd2, magenta from #d33682
  solarized: { name: 'solarized', bg: '#002b36', fg: '#a9b4b4', red: '#e56663', green: '#859900', yellow: '#b58900', blue: '#3094da', magenta: '#dd629d', cyan: '#2aa198' },
  // tokyo night (night). https://github.com/enkia/tokyo-night-vscode-theme (MIT)
  tokyonight: { name: 'tokyo night', bg: '#1a1b26', fg: '#c0caf5', red: '#f7768e', green: '#9ece6a', yellow: '#e0af68', blue: '#7aa2f7', magenta: '#bb9af7', cyan: '#7dcfff' },
  // catppuccin mocha. https://github.com/catppuccin/catppuccin (MIT)
  catppuccin: { name: 'catppuccin', bg: '#1e1e2e', fg: '#cdd6f4', red: '#f38ba8', green: '#a6e3a1', yellow: '#f9e2af', blue: '#89b4fa', magenta: '#f5c2e7', cyan: '#94e2d5' },
}
export const PRESET_IDS = Object.keys(PRESETS)

// ---------------------------------------------------------------- colour maths

const HEX6 = /^#[0-9a-f]{6}$/

/** @param {*} v @returns {string|null} '#rrggbb' lowercase for '#rgb' / '#rrggbb' (any case), else null */
export function normHex(v) {
  if (typeof v !== 'string') return null
  let s = v.trim().toLowerCase()
  if (/^#[0-9a-f]{3}$/.test(s)) s = `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`
  return HEX6.test(s) ? s : null
}

/** @param {string} hex @returns {number[]} [r,g,b] 0..255 */
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const byte = (n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0')
/** @returns {string} */
const toHex = (r, g, b) => `#${byte(r)}${byte(g)}${byte(b)}`

/**
 * WCAG relative luminance (same formula as client/utils/color-utils.js getLuminance).
 * @param {string} hex #rrggbb
 * @returns {number}
 */
export function luminance(hex) {
  const [r, g, b] = rgb(hex).map((c) => c / 255).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio of two #rrggbb colours @returns {number} */
export function contrast(a, b) {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** @returns {[number, number, number]} h 0..1, s 0..1, l 0..1 */
function toHsl(hex) {
  const [r, g, b] = rgb(hex).map((c) => c / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return [h / 6, s, l]
}

/** @returns {string} */
function fromHsl(h, s, l) {
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const f = (t) => {
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  return toHex(f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255)
}

/**
 * Hue (degrees 0..360) and saturation of a colour, for tests and the clamp's hue check.
 * @param {string} hex
 * @returns {{h: number, s: number, l: number}}
 */
export function hsl(hex) {
  const [h, s, l] = toHsl(hex)
  return { h: h * 360, s, l }
}

/**
 * Lift a colour's HSL lightness, in 0.5% steps, until it reaches `ratio` against `ground`. Hue and saturation
 * stay; white is the end of the road, so it always terminates. A colour that already clears is returned as is.
 * @param {string} hex #rrggbb
 * @param {string} ground #rrggbb
 * @param {number} ratio
 * @returns {string}
 */
export function liftToContrast(hex, ground, ratio) {
  if (contrast(hex, ground) >= ratio) return hex
  const [h, s, l] = toHsl(hex)
  for (let step = 1; step <= 200; step++) {
    const lt = l + step * 0.005
    if (lt >= 1) break
    const out = fromHsl(h, s, lt)
    if (contrast(out, ground) >= ratio) return out
  }
  return '#ffffff'
}

/**
 * Darken a background until its luminance is <= BG_MAX_LUM: RGB scaled by one factor, so hue and HSV
 * saturation stay and only brightness falls.
 * @param {string} hex #rrggbb
 * @returns {string}
 */
export function darkenBg(hex) {
  if (luminance(hex) <= BG_MAX_LUM) return hex
  const [r, g, b] = rgb(hex)
  const at = (k) => toHex(r * k, g * k, b * k)
  let lo = 0
  let hi = 1
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (luminance(at(mid)) <= BG_MAX_LUM) lo = mid
    else hi = mid
  }
  let out = at(lo)
  for (let k = lo; luminance(out) > BG_MAX_LUM && k > 0; k -= 0.002) out = at(k) // rounding landed over: step down
  return out
}

/** @returns {string} `a` moved `k/255` of the way to `b`, per channel */
function mix(a, b, k) {
  const [ar, ag, ab] = rgb(a)
  const [br, bg, bb] = rgb(b)
  const t = k / 255
  return toHex(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t)
}

/** the accent at ANSI strength: lightness above 0.5 comes down to 0.5 (hue and saturation kept), so #8888ff is #0000ff */
function pure(hex) {
  const [h, s, l] = toHsl(hex)
  return l > 0.5 ? fromHsl(h, s, 0.5) : hex
}

/**
 * The zebra stripe on a bg: as far above it, in luminance, as #444444 is above black, but never so far that the
 * text on it falls under FG_ON_ZEBRA_MIN_RATIO. Heatsync (white text) never reaches that cap, so its stripe stays
 * #444444 exactly; a dim-text theme gets a stripe that stops short of its text.
 */
function zebraOn(bg, fg) {
  const cap = (luminance(fg) + 0.05) / FG_ON_ZEBRA_MIN_RATIO - 0.05
  const full = luminance(bg) + luminance(ZEBRA_ON_BLACK)
  const want = Math.min(full, cap)
  const [r, g, b] = rgb(bg)
  const at = (f) => toHex(r + (255 - r) * f, g + (255 - g) * f, b + (255 - b) * f)
  let lo = 0
  let hi = 1
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (luminance(at(mid)) < want) lo = mid
    else hi = mid
  }
  let out = at(hi)
  // capped: the search lands on or just over the cap, and rounding to a byte can tip it under the ratio: step back down
  if (want < full) for (let f = hi; contrast(fg, out) < FG_ON_ZEBRA_MIN_RATIO && f > 0; f -= 0.001) out = at(f)
  return out
}

/** the smallest grey from `base` up that has `ratio` on `ground` (white if none) */
function greyOn(base, ground, ratio) {
  for (let v = parseInt(base.slice(1, 3), 16); v < 255; v++) {
    const c = toHex(v, v, v)
    if (contrast(c, ground) >= ratio) return c
  }
  return '#ffffff'
}

// ---------------------------------------------------------------- derive

/**
 * @typedef {{bg: string, fg: string, red: string, green: string, yellow: string, blue: string, magenta: string, cyan: string}} Base8
 * @typedef {Base8 & {
 *   id: string,
 *   zebra: string, dim: string, dimStripe: string, hoverBg: string, hoverFg: string,
 *   fills: {olive: string, stream: string, purple: string, navy: string, teal: string, maroon: string, green: string},
 *   mention: {bg: string, stripe: string},
 *   heat: {zero: string, cold: string, spark: string, warm: string, hot: string, erupting: string, mythic: string},
 *   nameRatio: number
 * }} Theme
 */

/** @param {Base8} b @returns {string} the preset id the eight slots are exactly, else 'custom' */
function idOf(b) {
  for (const id of PRESET_IDS) if (SLOTS.every((s) => PRESETS[id][s] === b[s])) return id
  return 'custom'
}

/**
 * The eight slots in, everything the UI paints out. Assumes the eight are valid #rrggbb: run clampTheme (or
 * decodeTheme) on anything a person typed. Derived values:
 *   zebra      bg + the luminance #444444 has over black, held under the point where fg stops reading on it (4.5:1)
 *   dim        smallest grey not under #808080 that keeps #808080's contrast on black (5.3) on bg
 *   dimStripe  likewise, from #bcbcbc, against the zebra stripe (5.13)
 *   hoverBg/Fg reverse video: fg on bg swapped
 *   fills      the dim twin of each accent, half way from bg to the accent at ANSI strength; backed off
 *              until its label reads (accent label >= 3:1, fg label >= 4.5:1)
 *              olive<-yellow purple<-magenta navy<-blue teal<-cyan maroon<-red green<-green; stream (went live /
 *              switched) is yellow at the mention red's strength, 95/255, the label being the text colour
 *   mention    the fill of a row that needs you: red at 95/255 (bg) and 135/255 (stripe) over bg
 *   heat       the temperature ramp: dim, fg, fg, yellow, yellow, red, red
 *   nameRatio  3:1 against the zebra stripe, as the black-relative ratio boostReadability takes as minRatio
 * @param {Base8} base
 * @returns {Theme}
 */
export function deriveTheme(base) {
  const { bg, fg, red, green, yellow, blue, magenta, cyan } = base
  const zebra = zebraOn(bg, fg)
  const dim = greyOn(DIM_ON_BLACK, bg, contrast(DIM_ON_BLACK, '#000000'))
  const dimStripe = greyOn(DIM_STRIPE_ON_STRIPE, zebra, contrast(DIM_STRIPE_ON_STRIPE, ZEBRA_ON_BLACK))
  /** a fill: `accent` toward the bg by k/255 of the way, backed off while `label` can't read on it */
  const fill = (accent, label, ratio, k0 = FILL_K) => {
    const a = pure(accent)
    for (let k = k0; k > 0; k--) {
      const out = mix(bg, a, k)
      if (contrast(label, out) >= ratio) return out
    }
    return bg
  }
  const fills = {
    olive: fill(yellow, yellow, FILL_LABEL_MIN_RATIO),
    stream: fill(yellow, fg, FILL_FG_MIN_RATIO, MENTION_K),
    purple: fill(magenta, fg, FILL_FG_MIN_RATIO),
    navy: fill(blue, blue, FILL_LABEL_MIN_RATIO),
    teal: fill(cyan, cyan, FILL_LABEL_MIN_RATIO),
    maroon: fill(red, fg, FILL_FG_MIN_RATIO),
    green: fill(green, fg, FILL_FG_MIN_RATIO),
  }
  const mention = { bg: fill(red, fg, FILL_FG_MIN_RATIO, MENTION_K), stripe: fill(red, fg, FILL_FG_MIN_RATIO, MENTION_STRIPE_K) }
  return {
    id: idOf(base),
    bg, fg, red, green, yellow, blue, magenta, cyan,
    zebra, dim, dimStripe,
    hoverBg: fg, hoverFg: bg,
    fills, mention,
    heat: { zero: dim, cold: fg, spark: fg, warm: yellow, hot: yellow, erupting: red, mythic: red },
    nameRatio: (NAME_MIN_RATIO * (luminance(zebra) + 0.05)) / 0.05,
  }
}

// ---------------------------------------------------------------- clamp

/** @typedef {{code: 'slot-bad'|'bg-darkened'|'fg-lightened'|'accent-lightened', slot?: Slot}} NoteCode */

/** @param {Base8} b @returns {Base8} just the eight slots */
const pick8 = (b) => Object.fromEntries(SLOTS.map((s) => [s, b[s]]))

/**
 * Make any eight colours a dark, readable theme: never refuses, says what it changed.
 *   a slot that is not a colour takes heatsync's
 *   bg is darkened (hue + saturation kept) to luminance <= BG_MAX_LUM
 *   fg is lifted (hue kept) to FG_MIN_RATIO on the bg, each accent to ACCENT_MIN_RATIO
 * Idempotent: clamping a clamped theme changes nothing and notes nothing.
 * Every note comes twice, index for index: `notes` the plain lowercase english line (the fallback, and what other
 * clients without a translation table show), and `noteCodes` the same note as data so a client can translate it:
 *   {code: 'slot-bad', slot}         the slot was not a colour, heatsync's is used
 *   {code: 'bg-darkened'}            the background was darkened
 *   {code: 'fg-lightened'}           the text was lightened
 *   {code: 'accent-lightened', slot} that accent was lightened
 * @param {Partial<Base8>|null|undefined} input
 * @returns {{theme: Theme, notes: string[], noteCodes: NoteCode[]}} notes are plain lowercase lines for the picker to show, in slot order
 */
export function clampTheme(input) {
  const src = input && typeof input === 'object' ? input : {}
  const notes = []
  /** @type {NoteCode[]} */
  const noteCodes = []
  /** @param {string} text @param {NoteCode} nc */
  const note = (text, nc) => { notes.push(text); noteCodes.push(nc) }
  /** @type {Record<string, string>} */
  const out = {}
  for (const s of SLOTS) {
    const h = normHex(src[s])
    if (h) out[s] = h
    else {
      out[s] = PRESETS.heatsync[s]
      note(`${LABELS[s]} was not a colour, so the default is used`, { code: 'slot-bad', slot: s })
    }
  }
  const bg = darkenBg(out.bg)
  if (bg !== out.bg) note('background darkened so text stays readable', { code: 'bg-darkened' })
  out.bg = bg
  const fg = liftToContrast(out.fg, bg, FG_MIN_RATIO)
  if (fg !== out.fg) note('text lightened so it reads on the background', { code: 'fg-lightened' })
  out.fg = fg
  for (const s of ACCENTS) {
    const c = liftToContrast(out[s], bg, ACCENT_MIN_RATIO)
    if (c !== out[s]) note(`${s} lightened so it reads on the background`, { code: 'accent-lightened', slot: s })
    out[s] = c
  }
  return { theme: deriveTheme(/** @type {Base8} */ (out)), notes, noteCodes }
}

const LABELS = { bg: 'background', fg: 'text', red: 'red', green: 'green', yellow: 'yellow', blue: 'blue', magenta: 'magenta', cyan: 'cyan' }

// ---------------------------------------------------------------- code

/** @returns {Theme} */
export function presetTheme(id) {
  return deriveTheme(/** @type {Base8} */ (pick8(PRESETS[id] || PRESETS.heatsync)))
}

/**
 * The string a theme is stored, synced and shared as: a preset's bare id (`gruvbox`) when the eight slots are
 * exactly that preset's, else `hs1:` + the eight as lowercase hex without `#`, joined by `.`. Invalid slots
 * encode as heatsync's, so it never throws and never writes a code decodeTheme would refuse.
 * @param {Partial<Base8>|Theme|null|undefined} theme
 * @returns {string}
 */
export function encodeTheme(theme) {
  const src = theme && typeof theme === 'object' ? theme : {}
  const b = Object.fromEntries(SLOTS.map((s) => [s, normHex(src[s]) || PRESETS.heatsync[s]]))
  const id = idOf(/** @type {Base8} */ (b))
  if (id !== 'custom') return id
  return CODE_PREFIX + SLOTS.map((s) => b[s].slice(1)).join('.')
}

/**
 * Is this a theme code decodeTheme would take as written: a preset id or a well-formed `hs1:` code?
 * (decodeTheme forgives anything else by falling back to heatsync; a paste box wants to say no instead.)
 * @param {*} code
 * @returns {boolean}
 */
export function isThemeCode(code) {
  if (typeof code !== 'string' || code.length > CODE_MAX_LEN) return false
  const s = code.trim().toLowerCase()
  if (Object.hasOwn(PRESETS, s)) return true
  const parts = s.startsWith(CODE_PREFIX) ? s.slice(CODE_PREFIX.length).split('.') : []
  return parts.length === SLOTS.length && parts.every((p) => /^[0-9a-f]{6}$/.test(p))
}

/**
 * A stored or pasted code as a theme. Case and surrounding space are forgiven. Anything that is not a preset id
 * or a well-formed `hs1:` code is heatsync; a well-formed code goes through clampTheme, so a shared or hand
 * edited code can never leave the chat unreadable. Never throws.
 * @param {*} code
 * @returns {Theme}
 */
export function decodeTheme(code) {
  if (typeof code !== 'string' || code.length > CODE_MAX_LEN) return presetTheme(DEFAULT_THEME_ID)
  const s = code.trim().toLowerCase()
  if (Object.hasOwn(PRESETS, s)) return presetTheme(s)
  if (!s.startsWith(CODE_PREFIX)) return presetTheme(DEFAULT_THEME_ID)
  const parts = s.slice(CODE_PREFIX.length).split('.')
  if (parts.length !== SLOTS.length || !parts.every((p) => /^[0-9a-f]{6}$/.test(p))) return presetTheme(DEFAULT_THEME_ID)
  return clampTheme(Object.fromEntries(SLOTS.map((k, i) => [k, `#${parts[i]}`]))).theme
}

// ---------------------------------------------------------------- css

/**
 * The custom properties a theme sets on <html>, by the names public/css/core/variables.css and
 * public/css/brand-tokens.css already use, so a rule written against them follows the theme. Only vars
 * whose value is a colour literal there are listed; an alias (`--zebra-bg: var(--brand-zebra)`,
 * `--color-success: var(--color-green)`, `--danger`...) follows by itself. The three aliases a theme moves
 * most (`--zebra-bg`, `--dim-gray`, `--dim-gray-stripe`) are set too, so a surface that loads only the
 * tokens still gets them.
 *
 *   bg      --bg --bg-elev --bg-row --hit-bg --color-black --brand-black --color-gray-100/200/300
 *           --color-input-bg --color-hover --hover-fg --sel-fg --sel-dim
 *   fg      --text --text-dim --text-muted --border --border-mid --border-strong --color-white
 *           --brand-white --color-gray-900 --brand --cta-primary --cta-secondary --link --nav-active
 *           --focus-ring --hover-bg
 *   red     --color-red --color-red-dim --brand-red
 *   green   --color-green --color-green-dim --brand-green
 *   yellow  --color-yellow --color-yellow-dim --brand-yellow --gold --mention --announce --warning --heat
 *           --admin --color-heat
 *   blue    --color-blue --color-link --brand-blue
 *   magenta --color-magenta --color-magenta-dim --brand-magenta
 *   cyan    --color-cyan --color-cyan-dim --brand-cyan --sel-bg
 *   derived --brand-zebra --zebra-bg --brand-dim --dim-gray --brand-dim-stripe --dim-gray-stripe
 *           --brand-fill-olive/stream/purple/navy/teal/maroon/green --brand-fill-red --brand-fill-red-stripe
 *           --brand-label-olive/stream/purple/navy/teal/red/maroon/green
 *   heat    --heat-zero --heat-cold --heat-spark --heat-warm --heat-hot --heat-erupting --heat-mythic
 *           (new: HEAT_RAMP in client/config/colors.js points at these)
 *
 * Left alone on purpose, never themed: --plat-heatsync --color-twitch --color-kick --color-youtube
 * --plat-* (brand marks).
 * @param {Theme} t
 * @returns {Record<string, string>}
 */
export function themeVars(t) {
  /** @type {Record<string, string>} */
  const v = {}
  const set = (value, ...names) => { for (const n of names) v[`--${n}`] = value }
  set(t.bg, 'bg', 'bg-elev', 'bg-row', 'hit-bg', 'color-black', 'brand-black', 'color-gray-100', 'color-gray-200', 'color-gray-300', 'color-input-bg', 'color-hover', 'hover-fg', 'sel-fg', 'sel-dim')
  set(t.fg, 'text', 'text-dim', 'text-muted', 'border', 'border-mid', 'border-strong', 'color-white', 'brand-white', 'color-gray-900', 'brand', 'cta-primary', 'cta-secondary', 'link', 'nav-active', 'focus-ring', 'hover-bg')
  set(t.red, 'color-red', 'color-red-dim', 'brand-red')
  set(t.green, 'color-green', 'color-green-dim', 'brand-green')
  set(t.yellow, 'color-yellow', 'color-yellow-dim', 'brand-yellow', 'gold', 'mention', 'announce', 'warning', 'heat', 'admin', 'color-heat')
  set(t.blue, 'color-blue', 'color-link', 'brand-blue')
  set(t.magenta, 'color-magenta', 'color-magenta-dim', 'brand-magenta')
  set(t.cyan, 'color-cyan', 'color-cyan-dim', 'brand-cyan', 'sel-bg')
  set(t.zebra, 'brand-zebra', 'zebra-bg')
  set(t.dim, 'brand-dim', 'dim-gray')
  set(t.dimStripe, 'brand-dim-stripe', 'dim-gray-stripe')
  for (const n of Object.keys(t.fills)) set(t.fills[n], `brand-fill-${n}`)
  set(t.mention.bg, 'brand-fill-red')
  set(t.mention.stripe, 'brand-fill-red-stripe')
  // the label a fill wears (shared/brand/tokens.json labels): its accent for olive/navy/teal, the text colour for the rest
  set(t.yellow, 'brand-label-olive')
  set(t.blue, 'brand-label-navy')
  set(t.cyan, 'brand-label-teal')
  set(t.fg, 'brand-label-stream', 'brand-label-purple', 'brand-label-red', 'brand-label-maroon', 'brand-label-green')
  for (const n of Object.keys(t.heat)) set(t.heat[n], `heat-${n}`)
  return v
}
