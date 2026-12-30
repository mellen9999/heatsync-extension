/**
 * The panel is drawn as the desktop app draws chat (heatsync-chat src/ui): the system monospace face, tab
 * labels bold when unread or active and the idle gray when read, rows edge to edge (a 2px edge, 4px padding),
 * a flat input box. Each rule is read from the shipped css / source, not restated.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SETTINGS } from '../src/lib/settings-schema.js'
import { mainSource } from './main-src.js'

const STYLES = join(import.meta.dir, '..', 'src', 'multichat', 'styles')
const css = (f) => readFileSync(join(STYLES, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const TABS = css('02-tab-bar.css')
// the declarations of the rule whose selector is exactly `selector` (comments already stripped)
const decls = (src, selector) => {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp(`(?:^|\\n)\\s*${esc}\\s*\\{([^}]*)\\}`).exec(src)
  if (!m) throw new Error(`no rule for ${selector}`)
  return m[1]
}

// ── font ────────────────────────────────────────────────────────────────────
test('the panel draws the system monospace unless a pick says otherwise; a saved pick wins', () => {
  const def = SETTINGS.find((d) => d.key === 'fontFamily')
  expect(def.options.map((o) => o.value)).toEqual(['monospace', 'twitch', 'custom'])
  const src = mainSource()
  const start = src.indexOf('function resolveFontStack(')
  const resolve = new Function(
    'location',
    `${src.slice(start, src.indexOf('\n}\n', start) + 2)}; return resolveFontStack`,
  )({ hostname: 'www.twitch.tv' })
  expect(resolve('monospace', '')).toBe('monospace')
  expect(resolve(undefined, '')).toBe('monospace')
  expect(resolve('twitch', '')).toContain('Inter')
  expect(resolve('custom', 'My Face')).toBe("'My Face', monospace")
  expect(resolve('custom', '')).toBe('monospace')
})

// ── tabs ────────────────────────────────────────────────────────────────────
// bold is a 0.6px stroke on the same glyphs, never font-weight: a bolder face (or the browser's made-up bold on a
// face with none) is wider, and the tab moved when a state changed (scripts/render-tab-box.ts measures the box)
test('tab labels: unread and active are bold, a read tab keeps the idle gray at normal weight, the box never moves', () => {
  expect(decls(TABS, '.hs-mc-tab')).toMatch(/font-weight:\s*400\s*!important/)
  expect(decls(TABS, '.hs-mc-tab')).toMatch(/color:\s*var\(--hs-dim\)/)
  for (const sel of [
    '.hs-mc-tab.has-new',
    '.hs-mc-tab.has-mentions',
    '.hs-mc-tab.has-whispers',
    '.hs-mc-tab.has-stream-event',
    '.hs-mc-tab.active',
  ]) {
    expect(decls(TABS, sel)).toMatch(/-webkit-text-stroke:\s*0\.6px\s*!important/)
    expect(decls(TABS, sel)).not.toMatch(/font-weight/)
  }
  // mentions / whispers carry has-new with nothing unread: they read as read
  const quiet = TABS.slice(TABS.indexOf('.hs-mc-tab[data-tab="mentions"].has-new:not(.has-mentions)'))
  expect(quiet.slice(0, quiet.indexOf('}'))).toMatch(/-webkit-text-stroke:\s*0\s*!important/)
  expect(quiet.slice(0, quiet.indexOf('}'))).not.toMatch(/font-weight/)
  // the selected live tab is bold as well
  expect(TABS).toMatch(/\[data-tab="live"\]\.active \{ -webkit-text-stroke: 0\.6px !important; \}/)
  expect(decls(TABS, '.hs-mc-tab')).not.toMatch(/font-weight:\s*[5-9]00/)
})

test('white background and black text stay the hover and active look', () => {
  expect(decls(TABS, '.hs-mc-tab.active')).toMatch(/background:\s*var\(--hs-fg\)/)
  expect(decls(TABS, '.hs-mc-tab.active')).toMatch(/color:\s*var\(--hs-bg\)/)
})

test('a long channel name still ends in an ellipsis inside its cap', () => {
  const base = decls(TABS, '.hs-mc-tab')
  expect(base).toMatch(/max-width:\s*200px/)
  expect(base).toMatch(/overflow:\s*hidden/)
  expect(base).toMatch(/text-overflow:\s*ellipsis/)
})

// ── card ────────────────────────────────────────────────────────────────────
test('the card draws its labels and meta in the palette dim gray, its values and buttons in white', () => {
  const slots = css('21-site-slots.css')
  const m = /\n\s*:is\(([^)]*)\)\s*\{\s*color:\s*var\(--hs-dim\)/.exec(slots)
  expect(m).not.toBeNull()
  const picked = m[1].split(',').map((x) => x.trim())
  expect(picked).toContain('.hs-card-sheet-row dt')
  // a value, a button or a link is not in the list; every name in it is a rule of the copied card sheet
  expect(picked.join(' ')).not.toMatch(/\bdd\b|action|btn|link/)
  const sheet = css('20-card.css')
  for (const sel of picked) {
    for (const cls of sel.match(/\.hs-card-[a-z-]+/g)) expect(sheet).toContain(cls)
  }
  // the slot the sheet's buttons read stays white (the dim gray is only for what the list names)
  expect(slots).toMatch(/--hs-card-dim:\s*var\(--hs-fg\)/)
  expect(css('01-brand-tokens.css')).toMatch(/--brand-dim:\s*#808080/)
})

// ── rows ────────────────────────────────────────────────────────────────────
test('rows run edge to edge: 6px at the left (2px edge + 4px), 4px at the right', () => {
  const slots = css('21-site-slots.css')
  expect(slots).toMatch(
    /#hs-mc-container \.hs-mc-msg,\s*#hs-mc-container \.hs-filled,[^{]*\{\s*padding-inline:\s*6px 4px/,
  )
  // the yellow session-first bar is gone: no rule draws it
  expect(css('21-brand-rows.css')).not.toContain('hs-row-seen')
})

// ── input ───────────────────────────────────────────────────────────────────
test('the input box is flat: no visible frame at rest, in focus or when locked', () => {
  const input = css('11-input-composer.css')
  expect(decls(input, '#hs-mc-input')).toMatch(/border:\s*0\b/)
  expect(input).not.toMatch(/#hs-mc-input:focus\s*\{[^}]*border/)
  expect(input).not.toMatch(/#hs-mc-input\.hs-mc-lock-(out|rule)\s*\{\s*border-color/)
  // a lock is still said, in the hint's colour, as the desktop says it
  expect(input).toMatch(/lock-out::placeholder \{ color: var\(--hs-red\)/)
  expect(input).toMatch(/lock-rule::placeholder \{ color: var\(--hs-yellow\)/)
  // the over-limit overlay mirrors the box glyph for glyph
  expect(decls(input, '#hs-mc-input')).toMatch(/padding:\s*0 0 0 4px/)
  expect(decls(input, '#hs-mc-input-highlight')).toMatch(/padding:\s*0 0 0 4px/)
})

test("the box is the desktop app's size: 20px lines no shorter than an emote's, 15px, buttons a square of the box's height, flush", () => {
  const input = css('11-input-composer.css')
  const box = decls(input, '#hs-mc-input')
  expect(box).toMatch(/min-height:\s*var\(--hs-box-row\)/)
  expect(box).toMatch(/max-height:\s*max\(80px,/)
  // a modified chip is held whole: the four-line cap is for text
  expect(css('11-input-composer.css')).toMatch(/#hs-mc-input:has\(img\[data-hs-mods\]\) \{ max-height: none/)
  expect(box).toMatch(/line-height:\s*20px/)
  expect(box).toMatch(/font-size:\s*var\(--hs-mc-base-size,\s*15px\)/)
  const buttons = decls(input, '#hs-mc-attach-btn, #hs-mc-emote-btn')
  expect(buttons).toMatch(/width:\s*var\(--hs-box-row\)/)
  expect(buttons).toMatch(/height:\s*var\(--hs-box-row\)/)
  const bar = css('04-native-chat-shell.css')
  const barRule = decls(bar, '#hs-mc-inputbar')
  expect(barRule).toMatch(/padding:\s*0;/)
  expect(barRule).toMatch(/gap:\s*0/)
  expect(barRule).not.toMatch(/border-top/)
  // the counter and the chips are 15px too, and a chip that is off is the dim gray
  expect(input).toMatch(/#hs-mc-charcount \{[^}]*font-size: var\(--hs-mc-base-size, 15px\)/)
  expect(input).toMatch(/\.hs-mc-send-chip \{[^}]*color: var\(--hs-dim\)/)
})

test('the placeholder is the desktop words in every language', () => {
  const dir = join(import.meta.dir, '..', 'src', '_locales')
  const { readdirSync } = require('node:fs')
  const desk = (loc) => {
    try {
      return JSON.parse(
        readFileSync(join(process.env.HOME, 'projects/heatsync-chat/src/i18n/locales', `${loc}.json`), 'utf8'),
      )
    } catch {
      return null
    }
  }
  const en = JSON.parse(readFileSync(join(dir, 'en', 'messages.json'), 'utf8'))
  expect(en.mc_input_send_message.message).toBe('type to chat')
  expect(en.mc_input_send_channel).toBeUndefined()
  for (const loc of readdirSync(dir)) {
    const m = JSON.parse(readFileSync(join(dir, loc, 'messages.json'), 'utf8'))
    expect(m.mc_input_send_message.message).not.toMatch(/\.\.\./)
    const d = desk(loc)
    if (d?.['app.input.lead']) expect(m.mc_input_send_message.message).toBe(d['app.input.lead'])
  }
})

// the empty box's words, one set for the desktop app, the terminal app, the site and here: the desktop app's
// (src/i18n/locales/*.json) is the source and its own test pins the english. $X$ here is {x} there.
const BOX_WORDS = {
  mc_input_send_message: ['app.input.lead', 'type to chat'],
  mc_ph_chat_as: ['app.input.lead_as', '$LEAD$ as $NAME$'],
  mc_ph_mentions: ['app.input.mentions', 'enter or click opens its channel'],
  mc_whisper_hint: ['app.input.whisper', '/w user msg · /dm user msg'],
  mc_input_post_heatsync: ['app.feed.hint_post', 'post to heatsync...'],
  mc_lock_banned: ['chat1.lock.banned', 'you are banned from this channel'],
  mc_lock_timed_out: ['chat1.lock.timeout_left', 'you are timed out · $TIME$ left'],
  mc_lock_followers: ['chat1.lock.followers', 'followers-only mode — follow the channel to chat'],
  mc_lock_subs: ['chat1.lock.subs', 'subscribers-only — sub to chat here'],
  mc_lock_emote: ['chat1.lock.emote', 'emote-only mode — message must be all emotes'],
  mc_ph_send_to: ['app.input.send_to', 'send to $TO$'],
  mc_ph_send_to_many: ['app.input.send_to_many', 'send to $COUNT$: $NAMES$'],
  mc_ph_reply_in: ['app.input.reply_in', 'reply to @$USER$ in $CHANNEL$'],
}

test('the empty box says the words every app says, in every language', () => {
  const dir = join(import.meta.dir, '..', 'src', '_locales')
  const { readdirSync } = require('node:fs')
  const en = JSON.parse(readFileSync(join(dir, 'en', 'messages.json'), 'utf8'))
  for (const [k, [, words]] of Object.entries(BOX_WORDS)) expect(en[k].message).toBe(words)
  expect(en.mc_ph_log_in.message).toBe('log in') // the desktop app's "ctrl-l log in" without its key
  const home = join(process.env.HOME, 'projects/heatsync-chat/src/i18n/locales')
  for (const loc of readdirSync(dir)) {
    let d
    try {
      d = JSON.parse(readFileSync(join(home, `${loc}.json`), 'utf8'))
    } catch {
      continue // no desktop checkout here: the english pins above still hold
    }
    const m = JSON.parse(readFileSync(join(dir, loc, 'messages.json'), 'utf8'))
    // the holes are named by position in a call here and by name there; `left` there is $TIME$ here
    const here = (k) => m[k].message.replace(/\$([A-Z]+)\$/g, (_, n) => `{${n.toLowerCase()}}`)
    for (const [k, [dk]] of Object.entries(BOX_WORDS)) {
      if (!d[dk] || k.startsWith('mc_ph_send_to') || k === 'mc_ph_reply_in') continue // pinned in english only
      expect(here(k)).toBe(d[dk].replace('{left}', '{time}'))
    }
    expect(m.mc_ph_log_in.message).toBe(d['app.hint.login'].replace(/^ctrl-l /, ''))
  }
})

test('a reply is an inline dim prefix on the box, not a strip, and Escape still cancels it', () => {
  const src = mainSource()
  const input = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
  const fn = (name) =>
    input.slice(input.indexOf(`function ${name}(`), input.indexOf('\n}\n', input.indexOf(`function ${name}(`)) + 2)
  const el = {
    dataset: {},
    attrs: {},
    setAttribute(k, v) {
      this.attrs[k] = v
    },
    removeAttribute(k) {
      delete this.attrs[k]
    },
    focus() {},
  }
  const run = new Function(
    'document',
    'quoteState',
    'clearQuoteState',
    'showInputBar',
    't',
    'updateInputPlaceholder',
    'sendStripTab',
    `let replyState = null\n${fn('setReplyState')}\n${fn('clearReplyState')}\nreturn { setReplyState, clearReplyState, get: () => replyState }`,
  )(
    { getElementById: (id) => (id === 'hs-mc-input' || id === 'hs-mc-inputbar' ? el : null) },
    null,
    () => {},
    () => {},
    (k, a) => `${k}:${a}`,
    () => {},
    () => false,
  )
  run.setReplyState({ user: '@Alice' })
  expect(el.dataset.reply).toBe('\u21aa\ufe0e@Alice ')
  expect(el.attrs['aria-description']).toBeTruthy()
  run.clearReplyState()
  expect(el.dataset.reply).toBeUndefined()
  expect(src).not.toContain("createElement('div')\n  indicator.id = 'hs-mc-reply-indicator'")
  expect(input).not.toContain("indicator.id = 'hs-mc-reply-indicator'")
  const css1 = readFileSync(join(STYLES, '11-input-composer.css'), 'utf8')
  expect(css1).toMatch(/content: attr\(data-reply\)/)
  expect(css1).toMatch(/color: var\(--hs-dim\)/)
  // Escape on a reply clears it (handleInputKeydownInner)
  const esc = input.slice(
    input.indexOf('// Escape - cancel reply/quote state'),
    input.indexOf('// Escape - cancel reply/quote state') + 500,
  )
  expect(esc).toContain('replyState')
})
