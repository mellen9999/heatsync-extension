import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * VT320 doctrine: eight colours and nothing else.
 *
 *   #000000 #ff0000 #00ff00 #ffff00 #8888ff #ff00ff #00ffff #ffffff
 *
 * Emphasis is bold / underline / reverse video / blink — never a grey, a shade,
 * a partial alpha or a glow. Mirrors heatsync.org (css/core/variables.css,
 * client/config/colors.js). #ff8700 survives ONLY as the [H] heatsync platform
 * tag — --hs-plat-hs in 00-palette.css and HS_PLAT_COLORS.heatsync in
 * lib/palette.js — so nothing else can borrow it.
 *
 * The eight are spelled as slot vars, var(--hs-bg) var(--hs-fg) var(--hs-red)..., so a theme can move them (see
 * the ratchet below and shared/theme.js); the hexes live in the token files only.
 *
 * Every colour literal in a shipped source file (hex 3/4/6/8, rgb/rgba/hsl/hsla,
 * and CSS named colours in stylesheets) must be one of the eight. What is NOT
 * ours to recolour is listed below, explicitly and with the reason: user
 * content, paid cosmetics, platform data. A new exemption is a new line here,
 * reviewed — not a silent drift.
 */

const ROOT = join(import.meta.dir, '..')
const STYLES = join(ROOT, 'src', 'multichat', 'styles')

const PALETTE = new Set(['000000', 'ff0000', '00ff00', 'ffff00', '8888ff', 'ff00ff', '00ffff', 'ffffff'])
const ORANGE = 'ff8700'
// twitch's light purple: the [T] platform colour. Like #ff8700 for [H], it is spelled in ONE
// place — lib/palette.js (HS_PLAT_COLORS) and the 00-palette.css token. Everything else
// (content scripts, the schema, the tooltip map) reads HS_PLAT_COLORS. 20-card.css is the
// single exception: a byte-synced site copy, covered by the site's own token.
const TWITCH = 'c8a8ff'
// Single-definition hexes. Moderator green is Twitch's real mod badge colour; dim gray is for exactly
// two roles (the reply-context line, and a fully-read chat tab) and nothing else. Each is spelled once
// per layer: the CSS token, and (mod green) the JS constant.
const SINGLE = new Map([
  ['00ad03', new Set(['src/multichat/styles/00-palette.css', 'src/lib/palette.js'])],
  // the popup is its own document and cannot read the panel's token: its disabled button is the same #808080 on #444444
  ['808080', new Set(['src/multichat/styles/00-palette.css', 'chrome/popup.html'])],
  ['bcbcbc', new Set(['src/multichat/styles/00-palette.css'])],
])
const TWITCH_FILES = new Set([
  'src/multichat/styles/00-palette.css',
  'src/lib/palette.js',
  'src/multichat/styles/20-card.css',
])

/** Whole files that are not ours to recolour. */
const EXEMPT_FILES = new Map([
  [
    'src/lib/platform-logos.js',
    "twitch's, kick's and youtube's own logos, drawn unmodified in their official colours (pinned to the brand files by platform-logos.test.js)",
  ],
  ['src/lib/paint-core.js', 'name-paint compiler, byte-synced from the site'],
  ['src/lib/scene-spec.js', 'name-paint compiler, byte-synced from the site'],
  ['src/lib/paint-spec.js', 'name-paint compiler, byte-synced from the site'],
  ['src/lib/paint-authoring.js', 'name-paint compiler, byte-synced from the site'],
  ['src/lib/animation-phase.js', 'name-paint compiler, byte-synced from the site'],
  ['src/lib/fill-layers.js', 'name-paint compiler, byte-synced from the site'],
  ['src/lib/glyph-mask.js', 'name-paint compiler, byte-synced from the site'],
  [
    'src/lib/brand-tokens.js',
    'the shared brand tokens, generated on the site from shared/brand/tokens.json — the site palette guard owns the values',
  ],
  [
    'src/multichat/styles/01-brand-tokens.css',
    'the shared brand tokens, generated on the site from shared/brand/tokens.json — the site palette guard owns the values',
  ],
  ['src/lib/plus-tenure.js', 'byte-synced from the site (sync-paint-compiler.sh)'],
  ['src/lib/stv-paint-css.js', '7TV paint colours — paid/user content, byte-synced from the site'],
  ['src/multichat/paints.js', 'HS_USERNAME_PALETTE — user name colours, byte-identical with the site'],
  ['src/multichat/cosmetics.js', '7TV/BTTV/FFZ cosmetics — paid/user content'],
  ['src/multichat/irc.js', 'platform default name colours — user-name content'],
  ['src/multichat/kick-native-tap.js', 'kick default name colour — user-name content'],
])

/** Per-file hexes that are platform DATA, not our chrome. */
const EXEMPT_HEX = new Map([
  // the name-contrast lift measures against the stripe; pinned to --hs-zebra by tests/utils-extra.test.js
  ['src/lib/utils.js', new Set(['444444'])],
  ['chrome/popup.html', new Set(['444444'])], // its disabled button's border, the panel's --hs-zebra
  [
    'src/background/05-ws.js',
    new Set([
      '53fc18', // kick default name colour
    ]),
  ],
  [
    'src/background/07-handle-message.js',
    new Set([
      '53fc18', // kick default name colour
    ]),
  ],
  [
    'src/background/10-kick-yt.js',
    new Set([
      '53fc18', // kick default name colour
      'e62117',
      'e91e63',
      'ff6d00',
      'ffd600',
      '00c853',
      '00bfa5',
      '1565c0', // youtube super chat tiers (parity with server SC_TIERS)
    ]),
  ],
  [
    'src/multichat/input.js',
    new Set([
      // twitch's named default name colours + IRC tag fixtures for /sim
      '0000ff',
      '008000',
      'b22222',
      'ff7f50',
      '9acd32',
      'ff4500',
      '2e8b57',
      'daa520',
      'd2691e',
      '5f9ea0',
      '1e90ff',
      'ff69b4',
      '8a2be2',
      '00ff7f',
      '5f87ff',
      'ffd700',
    ]),
  ],
])

/** Built output and generated data — not source. */
const SKIP = (rel) =>
  /(^|\/)(_locales|node_modules|dist|fonts)\//.test(rel) ||
  /(^|\/)(multichat-core|multichat-twitch|emoji-data(\.iso|\.main)?)\.js$/.test(rel) ||
  /\.(png|webp|json)$/.test(rel)

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(js|css|html)$/.test(name)) out.push(p)
  }
  return out
}

const FILES = [...walk(join(ROOT, 'src')), ...walk(join(ROOT, 'chrome'))]
  .map((p) => ({ path: p, rel: relative(ROOT, p) }))
  .filter((f) => !SKIP(f.rel))

/** Drop inline `hs-exempt-start … hs-exempt-end` regions (user-chosen colour pickers), then comments. */
function code(text, rel) {
  // the zebra stripe and the mention fill are the allowed off-palette values, and only as these tokens
  let t = text.replace(/hs-exempt-start[\s\S]*?hs-exempt-end/g, '')
  t = t.replace(/\/\*[\s\S]*?\*\//g, '')
  if (!rel.endsWith('.css')) t = t.replace(/(^|[^:'"`(\\])\/\/[^\n]*/g, '$1')
  if (rel.endsWith('.html')) t = t.replace(/<!--[\s\S]*?-->/g, '')
  return t
}

const HEX = /(?<![&\w])#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])/g
const FUNC = /\b(rgba?|hsla?)\(([^)]*)\)/g

const expand = (h) => {
  const s = h.toLowerCase()
  if (s.length <= 4) return [...s].map((c) => c + c).join('')
  return s
}

/** [{ lit, hex }] for every colour literal in the text, normalised to 6 digits (alpha folded to a flag). */
function literals(t) {
  const out = []
  for (const m of t.matchAll(HEX)) {
    const h = expand(m[1])
    const alpha = h.length === 8 ? h.slice(6) : 'ff'
    if (alpha === '00') continue // fully transparent is "no colour", not a shade
    out.push({ lit: m[0], hex: h.slice(0, 6), partial: alpha !== 'ff' })
  }
  for (const m of t.matchAll(FUNC)) {
    if (m[2].includes('$')) continue // painted from data (paints, cosmetics) — see EXEMPT_FILES
    const nums = m[2].match(/[\d.]+%?/g) || []
    if (m[1].startsWith('hsl')) {
      out.push({ lit: m[0], hex: 'hsl', partial: true })
      continue
    }
    const [r, g, b] = nums.slice(0, 3).map(Number)
    const a = nums[3] === undefined ? 1 : nums[3].endsWith('%') ? Number.parseFloat(nums[3]) / 100 : Number(nums[3])
    if (a === 0) continue // transparent
    const hex = [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
    out.push({ lit: m[0], hex, partial: a < 1 })
  }
  return out
}

const NAMED = [
  'aliceblue',
  'antiquewhite',
  'aqua',
  'aquamarine',
  'azure',
  'beige',
  'bisque',
  'blanchedalmond',
  'blueviolet',
  'brown',
  'burlywood',
  'cadetblue',
  'chartreuse',
  'chocolate',
  'coral',
  'cornflowerblue',
  'cornsilk',
  'crimson',
  'darkblue',
  'darkcyan',
  'darkgoldenrod',
  'darkgray',
  'darkgreen',
  'darkgrey',
  'darkkhaki',
  'darkmagenta',
  'darkolivegreen',
  'darkorange',
  'darkorchid',
  'darkred',
  'darksalmon',
  'darkseagreen',
  'darkslateblue',
  'darkslategray',
  'darkturquoise',
  'darkviolet',
  'deeppink',
  'deepskyblue',
  'dimgray',
  'dimgrey',
  'dodgerblue',
  'firebrick',
  'floralwhite',
  'forestgreen',
  'gainsboro',
  'ghostwhite',
  'gold',
  'goldenrod',
  'gray',
  'grey',
  'green',
  'greenyellow',
  'honeydew',
  'hotpink',
  'indianred',
  'indigo',
  'ivory',
  'khaki',
  'lavender',
  'lavenderblush',
  'lawngreen',
  'lemonchiffon',
  'lightblue',
  'lightcoral',
  'lightcyan',
  'lightgoldenrodyellow',
  'lightgray',
  'lightgreen',
  'lightgrey',
  'lightpink',
  'lightsalmon',
  'lightseagreen',
  'lightskyblue',
  'lightslategray',
  'lightsteelblue',
  'lightyellow',
  'limegreen',
  'linen',
  'maroon',
  'mediumaquamarine',
  'mediumblue',
  'mediumorchid',
  'mediumpurple',
  'mediumseagreen',
  'mediumslateblue',
  'mediumspringgreen',
  'mediumturquoise',
  'mediumvioletred',
  'midnightblue',
  'mintcream',
  'mistyrose',
  'moccasin',
  'navajowhite',
  'oldlace',
  'olive',
  'olivedrab',
  'orange',
  'orangered',
  'orchid',
  'palegoldenrod',
  'palegreen',
  'paleturquoise',
  'palevioletred',
  'papayawhip',
  'peachpuff',
  'peru',
  'pink',
  'plum',
  'powderblue',
  'purple',
  'rebeccapurple',
  'rosybrown',
  'royalblue',
  'saddlebrown',
  'salmon',
  'sandybrown',
  'seagreen',
  'seashell',
  'sienna',
  'silver',
  'skyblue',
  'slateblue',
  'slategray',
  'snow',
  'springgreen',
  'steelblue',
  'tan',
  'teal',
  'thistle',
  'tomato',
  'turquoise',
  'violet',
  'wheat',
  'whitesmoke',
  'yellowgreen',
]
const NAMED_RE = new RegExp(
  `(?:^|[;{\\s])(?:color|background(?:-color)?|border(?:-[a-z]+)*|outline(?:-color)?|fill|stroke|caret-color)\\s*:[^;{}]*(?<![-\\w])(${NAMED.join('|')})(?![-\\w])`,
  'gi',
)

describe('colour doctrine — 8 colours', () => {
  test('reads the source tree at all', () => {
    expect(FILES.length).toBeGreaterThan(40)
    expect(FILES.some((f) => f.rel === 'src/multichat/styles/00-palette.css')).toBe(true)
    expect(FILES.some((f) => f.rel === 'src/content/content.js')).toBe(true)
  })

  test('the exempt list names real files', () => {
    for (const rel of EXEMPT_FILES.keys()) expect(statSync(join(ROOT, rel)).isFile(), rel).toBe(true)
    for (const rel of EXEMPT_HEX.keys()) expect(statSync(join(ROOT, rel)).isFile(), rel).toBe(true)
  })

  test('every colour literal in our chrome is one of the eight', () => {
    const offenders = []
    for (const { path, rel } of FILES) {
      if (EXEMPT_FILES.has(rel)) continue
      const allowed = EXEMPT_HEX.get(rel)
      const t = code(readFileSync(path, 'utf8'), rel)
      for (const { lit, hex, partial } of literals(t)) {
        if (hex === ORANGE) continue // judged by the [H]-only test below
        if (SINGLE.has(hex) && !partial) {
          if (!SINGLE.get(hex).has(rel)) offenders.push(`${rel}: ${lit} (single-definition colour outside its token)`)
          continue
        }
        if (hex === TWITCH && !partial) {
          if (!TWITCH_FILES.has(rel)) offenders.push(`${rel}: ${lit} (twitch purple outside its scopes)`)
          continue
        }
        if (allowed?.has(hex)) continue
        if (!PALETTE.has(hex) || partial) offenders.push(`${rel}: ${lit}`)
      }
    }
    expect(offenders, 'off-palette colour — use one of the eight (or add a reasoned exemption)').toEqual([])
  })

  // THE RATCHET. The eight are spelled as slot vars (var(--hs-bg), var(--hs-fg), var(--hs-red)...), never as a hex, so a
  // theme moves them: shared/theme.js derives every other colour from the same eight and sets the --brand-* tokens
  // these vars read. A raw palette hex outside the token files is a colour no theme can reach. The files below still
  // carry some, each for a reason; the count may only go DOWN (a lower count fails too: lower the number here).
  const SITE_OWNED = 'byte-synced from the site and not yet swept there; follows when the site mirrors its sweep'
  const USER_COLOUR =
    "a name colour's default or a picker value: user content, never themed (the lift reads the theme instead)"
  const PALETTE_LITERALS = new Map([
    ['src/multichat/styles/20-card.css', [45, SITE_OWNED]],
    ['src/multichat/styles/21-brand-rows.css', [6, SITE_OWNED]],
    ['src/lib/badge-catalogue.js', [3, 'the site badge catalogue, byte-synced: badge colours are data on both sides']],
    [
      'src/lib/palette.js',
      [4, 'HS_PLAT_COLORS: platform marks and the name-colour default, plain data read by JS colour code'],
    ],
    ['src/lib/utils.js', [1, USER_COLOUR]],
    ['src/content/content.js', [9, USER_COLOUR]],
    ['src/lib/card-model.js', [1, 'the site card model, byte-synced']],
    ['src/content/chat-injector.js', [3, USER_COLOUR]],
    ['src/content/youtube-content.js', [4, USER_COLOUR]],
    ['src/background/05-ws.js', [2, "chrome.action badge colours: the toolbar's own paint, no css"]],
    ['src/background/09-irc.js', [5, USER_COLOUR]],
    ['src/background/10-kick-yt.js', [1, USER_COLOUR]],
    ['src/multichat/twitch-api.js', [11, USER_COLOUR]],
    ['src/multichat/input.js', [10, USER_COLOUR]],
    ['src/multichat/main-messages.js', [6, USER_COLOUR]],
    ['src/multichat/main-state.js', [1, USER_COLOUR]],
    ['src/multichat/main-live.js', [1, USER_COLOUR]],
    ['src/multichat/main-tabs.js', [3, USER_COLOUR]],
    ['src/multichat/social.js', [3, USER_COLOUR]],
    ['src/multichat/paints.js', [3, USER_COLOUR]],
    ['src/multichat/mod-toolbar.js', [3, USER_COLOUR]],
    ['src/multichat/whispers.js', [2, USER_COLOUR]],
    ['src/multichat/tooltips.js', [2, USER_COLOUR]],
    ['src/multichat/share-callouts.js', [2, USER_COLOUR]],
    ['src/multichat/cosmetics.js', [2, USER_COLOUR]],
    [
      'src/multichat/filter-rules-ui.js',
      [4, 'the highlight colour a person picks for a filter rule: their choice, not ours'],
    ],
    ['src/multichat/filter-rules-legacy.js', [1, 'the same pick, the legacy default']],
    ['src/multichat/vod-replay.js', [1, USER_COLOUR]],
    ['src/multichat/send-mark.js', [1, USER_COLOUR]],
    ['src/multichat/pin-bar.js', [1, USER_COLOUR]],
    ['src/multichat/native-tap.js', [1, USER_COLOUR]],
    ['src/multichat/mentions.js', [1, USER_COLOUR]],
    ['src/lib/paint-authoring.js', [2, 'name-paint compiler data, byte-synced from the site']],
  ])
  test('the ratchet: no palette hex outside the token files, and the leftovers only go down', () => {
    const over = []
    const seen = new Set()
    for (const { path, rel } of FILES) {
      if (EXEMPT_FILES.has(rel)) continue
      const t = code(readFileSync(path, 'utf8'), rel)
      const n = literals(t).filter((l) => l.lit.startsWith('#') && PALETTE.has(l.hex) && !l.partial).length
      const allowed = PALETTE_LITERALS.get(rel)?.[0] ?? 0
      if (PALETTE_LITERALS.has(rel)) seen.add(rel)
      if (n !== allowed)
        over.push(
          `${rel}: ${n} palette hex, budget ${allowed}${n > allowed ? ' — use var(--hs-bg|fg|red|green|yellow|blue|magenta|cyan)' : ' — lower the budget'}`,
        )
    }
    for (const rel of PALETTE_LITERALS.keys())
      if (!seen.has(rel) && !EXEMPT_FILES.has(rel)) over.push(`${rel}: budgeted but not a source file`)
    expect(over).toEqual([])
  })

  test('no CSS named colour outside the eight', () => {
    const offenders = []
    for (const { path, rel } of FILES) {
      if (EXEMPT_FILES.has(rel) || !(rel.endsWith('.css') || rel.endsWith('.html'))) continue
      const t = code(readFileSync(path, 'utf8'), rel)
      for (const m of t.matchAll(NAMED_RE)) offenders.push(`${rel}: ${m[1]}`)
    }
    expect(offenders).toEqual([])
  })

  test('#ff8700 is the [H] platform tag and nothing else', () => {
    const where = []
    for (const { path, rel } of FILES) {
      if (EXEMPT_FILES.has(rel)) continue
      const t = code(readFileSync(path, 'utf8'), rel)
      for (const line of t.split('\n')) {
        if (/#ff8700\b/i.test(line) || /rgba?\(\s*255\s*,\s*135\s*,\s*0/i.test(line))
          where.push(`${rel}: ${line.trim()}`)
      }
    }
    const allowed = [
      ['src/multichat/styles/00-palette.css', '--hs-plat-hs'],
      ['src/lib/palette.js', 'heatsync:'],
    ]
    const stray = where.filter((w) => !allowed.some(([f, needle]) => w.startsWith(`${f}:`) && w.includes(needle)))
    expect(stray, 'orange is only ever the [H] tag').toEqual([])
    expect(where.length, 'both [H] definitions must exist').toBe(allowed.length)
  })

  test('the palette tokens are the eight (+ the [H] orange)', () => {
    const css = readFileSync(join(STYLES, '00-palette.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const bad = []
    for (const m of css.matchAll(/(--hs-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/g)) {
      const h = expand(m[2].slice(1))
      const ONE = {
        '--hs-plat-twitch': TWITCH,
        '--hs-plat-hs': ORANGE,
        '--hs-mod': '00ad03',
      }
      if (m[1] in ONE ? h !== ONE[m[1]] : !PALETTE.has(h)) bad.push(`${m[1]}: ${m[2]}`)
    }
    expect(bad).toEqual([])
  })

  test('platform tags: [T] twitch purple, [K] green, [Y] plain white (youtube red is its trade dress), [H] orange', () => {
    const css = readFileSync(join(STYLES, '00-palette.css'), 'utf8')
    const tok = (n) => css.match(new RegExp(`${n}:\\s*(#[0-9a-fA-F]+)`))?.[1].toLowerCase()
    const slot = (n) => css.match(new RegExp(`${n}:\\s*(var\\(--hs-[a-z]+\\))`))?.[1]
    expect(tok('--hs-plat-twitch')).toBe('#c8a8ff')
    expect(slot('--hs-plat-kick')).toBe('var(--hs-green)') // kick and youtube are plain palette colours: the slot, so a theme moves them
    expect(slot('--hs-plat-youtube')).toBe('var(--hs-fg)')
    expect(tok('--hs-plat-hs')).toBe('#ff8700')
    const js = readFileSync(join(ROOT, 'src', 'lib', 'palette.js'), 'utf8')
    for (const [k, v] of [
      ['twitch', '#c8a8ff'],
      ['kick', '#00ff00'],
      ['youtube', '#ffffff'],
      ['heatsync', '#ff8700'],
    ])
      expect(js).toMatch(new RegExp(`${k}:\\s*'${v}'`))
  })

  test('the palette is actually used', () => {
    let uses = 0
    for (const f of readdirSync(STYLES).filter((x) => x.endsWith('.css'))) {
      uses += (readFileSync(join(STYLES, f), 'utf8').match(/var\(--hs-/g) || []).length
    }
    expect(uses).toBeGreaterThan(600)
  })
})

describe('single-definition colours', () => {
  test('mod green and dim gray are each spelled exactly once per layer', () => {
    const css = readFileSync(join(STYLES, '00-palette.css'), 'utf8')
    expect(css.match(/#00ad03/gi)).toHaveLength(1)
    expect(readFileSync(join(STYLES, '01-brand-tokens.css'), 'utf8').match(/#808080/gi)).toHaveLength(1) // dim gray: spelled once, in the shared brand tokens
    expect(readFileSync(join(STYLES, '01-brand-tokens.css'), 'utf8').match(/#bcbcbc/gi)).toHaveLength(1)
    const js = readFileSync(join(ROOT, 'src', 'lib', 'palette.js'), 'utf8')
    expect(js).toMatch(/HS_MOD_GREEN = '#00ad03'/)
  })

  test("dim gray is used for exactly these roles: reply-context, the reply prefix in the message box, a send chip that is off, fully-read tabs, the settings panel (inactive buttons, scrollbar track), a log line's #channel tag, a mod-cleared row's text, a mod-action line's text, a chat line's time, a tab card's counts and times, a blocked emote's dashed box in an expanded stack, the dot between a went-live / switched row and its title (as the terminal draws it), in a message menu a name inside a row, and a user card's labels and meta", () => {
    const users = []
    for (const f of readdirSync(STYLES).filter((x) => x.endsWith('.css'))) {
      const css = readFileSync(join(STYLES, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      for (const m of css.matchAll(/([^{}]+)\{([^{}]*var\(--hs-dim\)[^{}]*)\}/g))
        users.push(m[1].trim().replace(/\s+/g, ' '))
    }
    // readdirSync order is filesystem-defined (tmpfs ≠ btrfs) — compare as a set
    // settings panel: inactive buttons + scrollbar track, active/hover go white
    const expected = [
      // the reply prefix `↪@nick ` at the start of the message box (the desktop app's dim)
      '#hs-mc-input[contenteditable][data-reply]:not([data-reply-hint])::before, #hs-mc-input[contenteditable][data-reply][data-reply-hint]:not(:empty):not(:has(br:only-child))::before',
      // a send chip that is off: dim, the weight never changes
      '.hs-mc-send-chip',
      '.hs-mc-send-chip.is-off',
      '.hs-cl-ch',
      // the message menu's colour map (shared/menu-actions.vectors.json): the name a row carries
      '.hs-mc-ctx .hs-mc-em-extra',
      // disabled settings controls: the dim ink of the one law (the roles of the grey plates are gone)
      '.hs-mc-settings-btn:disabled, .hs-mc-defaults-btn:disabled, .hs-mc-set-scope-btn:disabled, .hs-mc-pagedefaults-btn:disabled, .hs-mc-set-subtab:disabled, .hs-mc-size-btn:disabled, .hs-mc-set-subtab-body :is(button, select):disabled, .hs-mc-locale-select:disabled, .hs-mc-chform :is(button, select):disabled',
      '.hs-mc-emote-stack.expanded .hs-mc-emote-wrapper.hs-state-blocked::before',
      '.hs-mc-msg.hs-mc-msg-cleared .hs-mc-text, .hs-mc-msg.hs-mc-msg-cleared .hs-mc-text *',
      '.hs-mc-msg:is(.hs-mc-notice-ban, .hs-mc-notice-timeout, .hs-mc-notice-unban, .hs-mc-notice-untimeout, .hs-mc-notice-mod-add, .hs-mc-notice-mod-remove, .hs-mc-notice-vip-add, .hs-mc-notice-vip-remove, .hs-mc-notice-delete, .hs-mc-notice-mode) .hs-mc-system-text',
      '.hs-mc-reply-ctx',
      // a user card's labels and meta (21-site-slots.css): its values, buttons and links keep the card's white
      ':is(.hs-card-sheet-row dt, .hs-card-plat, .hs-card-meta, .hs-card-pronouns, .hs-card-socials span, .hs-card-mutual-n, .hs-card-recent-head, .hs-card-log-ts, .hs-card-mod-ch)',
      '.hs-mc-set-range',
      '.hs-mc-set-range::-moz-range-track',
      '.hs-mc-set-subtab-body, .hs-mc-set-subtabs',
      '.hs-mc-set-subtab-body::-webkit-scrollbar-track, .hs-mc-set-subtabs::-webkit-scrollbar-track',
      '.hs-mc-stream-event.hs-evt-look .hs-evt-sep',
      // a chat line's time on a plain row (the desktop app's stamp); a zebra stripe and a filled row have their own
      '.hs-mc-ts',
      // the tab card's counts and times (viewers, uptime) and its offline line: meta the title reads first
      '.hs-tabcard-dim',
      '.hs-mc-tab',
      '.hs-mc-tab[data-tab="mentions"].has-new:not(.has-mentions):not(.active):not(:where(#hs-mc-container:not(.hs-hover-off)) :hover), .hs-mc-tab[data-tab="whispers"].has-new:not(.has-whispers):not(.active):not(:where(#hs-mc-container:not(.hs-hover-off)) :hover)',
    ]
    expect(users.sort()).toEqual(expected.sort())
    expect(readFileSync(join(STYLES, '08-message-rows.css'), 'utf8')).toMatch(
      /\.hs-mc-zebra \.hs-mc-reply-ctx[^{]*\{\s*color: var\(--hs-dim-stripe\)/,
    )
  })
})
