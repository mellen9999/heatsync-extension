// What the extension puts on the host page outside its panel takes the host's font, focus ring, and button/input
// defaults unless a rule says otherwise (twitch, kick and youtube ship global button, input, a and *:focus-visible
// rules). 29-host-isolation.css is that rule, matched by name prefix; this fails when a new body-level element is
// added without a hs-/heatsync- name, so it cannot slip outside the list.
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '..', 'src')
const css = (() => {
  try {
    return readFileSync(join(SRC, 'multichat', 'styles', '29-host-isolation.css'), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    )
  } catch {
    return ''
  }
})()
const ROOTS = 'body > :is([id^="hs-"], [id^="heatsync"], [class^="hs-"], [class*=" hs-"], [class^="heatsync"])'

describe('the host-isolation rules', () => {
  test('roots take the panel font and size over a host element reset (0,0,1), under their own class and id rules', () => {
    // twitch ships `html, body, div, span … { font: inherit }`: a zero-specificity rule loses to it on every div root
    expect(css).toContain(`html > body > :where(${ROOTS.slice('body > '.length)}) {`)
    expect(css).toMatch(/font-family:\s*var\(--hs-mc-font, monospace\);\s*font-size:\s*var\(--hs-mc-base-size, 15px\)/)
  })
  test('a form control inside takes the root font and a square corner', () => {
    expect(css).toMatch(
      new RegExp(
        `${ROOTS.replace(/[()[\]|*^$.]/g, '\\$&')} :is\\(button, input, select, textarea\\) \\{\\s*font-family:\\s*inherit;\\s*border-radius:\\s*0;`,
      ),
    )
  })
  test('a focused one is a white ring and a square corner, not the host ring', () => {
    expect(css).toMatch(
      /:focus-visible\s*\{\s*outline:\s*1px solid var\(--hs-fg\);\s*outline-offset:\s*-2px;\s*border-radius:\s*0;/,
    )
  })
})

describe('a root does not opt out of the font by itself', () => {
  test('#hs-settings-tip has no font-family: inherit (it took the host font)', () => {
    const c = readFileSync(join(SRC, 'multichat', 'styles', '14-interactive-controls.css'), 'utf8')
    const b = /#hs-settings-tip\s*\{([^}]*)\}/.exec(c)?.[1] ?? ''
    expect(b).not.toMatch(/font-family/)
  })
})

// every body-level element a creator appends carries a name the rules match
const files = []
const walk = (d) => {
  for (const n of readdirSync(d)) {
    const p = join(d, n)
    if (statSync(p).isDirectory()) {
      if (n !== 'background' && n !== '_locales') walk(p)
    } else if (n.endsWith('.js')) files.push(p)
  }
}
walk(SRC)
// appended on purpose with no look of their own: a hidden file input, a download anchor, an off-screen textarea for
// copy, the panel/host containers themselves (their own stylesheet), the page-world bridge node
const NO_LOOK = new Set([
  'chat-logs.js:a',
  'settings-ui.js:a',
  'settings-ui.js:input',
  'sound-ui.js:input',
  'shared-utils.js:ta',
  'chat-position.js:c',
  'kick-host.js:c',
  'kick-host.js:container',
  'twitch-host.js:container',
  'main.js:container',
  'tooltips.js:node',
  'ctx-menu.js:menu',
  'content.js:el',
  'heatsync-button.js:menu',
  'autocomplete-hook.js:toast',
])
describe('every body-level creator names its element', () => {
  test('hs-/heatsync- id or class (or is a listed no-look node)', () => {
    const bad = []
    for (const f of files) {
      const L = readFileSync(f, 'utf8').split('\n')
      L.forEach((line, i) => {
        if (/^\s*\/\//.test(line)) return
        const m = /document\.body\.(?:appendChild|append)\((?:cleanup\.trackNode\()?(\w+)/.exec(line)
        if (!m) return
        const v = m[1]
        const win = L.slice(Math.max(0, i - 70), i).join('\n')
        const named =
          new RegExp(`\\b${v}\\.(?:id|className)\\s*=\\s*[\`'"]?(?:\\$\\{[^}]*\\})?(hs-|heatsync)`).test(win) ||
          new RegExp(`\\b${v}\\.(?:id|className)\\s*=\\s*[A-Z_]*ID\\b`).test(win)
        const key = `${f.split('/').pop()}:${v}`
        if (!named && !NO_LOOK.has(key)) bad.push(`${f.replace(SRC, 'src')}:${i + 1} ${v}`)
      })
    }
    expect(bad, 'name it hs-… so 29-host-isolation.css covers it, or list it with a reason').toEqual([])
  })
})

describe('the emote tooltip source chip stays inside the tooltip', () => {
  test('its width is the box plus the 8px side margins it pulls, so it is border-box (content-box ran 12px wide)', () => {
    const c = readFileSync(join(SRC, 'multichat', 'styles', '10-emotes.css'), 'utf8')
    const b = /#hs-emote-tooltip \.tooltip-source \{([^}]*)\}/.exec(c)?.[1] ?? ''
    expect(b).toMatch(/width:\s*calc\(100% \+ 16px\)/)
    expect(b).toMatch(/box-sizing:\s*border-box/)
  })
})

describe('what a host reset flattens inside the panel is said again', () => {
  test('b / strong are bold and em / i italic under the panel (twitch resets them to font: inherit)', () => {
    expect(css).toMatch(/#hs-mc-container :is\(b, strong\) \{\s*font-weight:\s*700;/)
    expect(css).toMatch(/#hs-mc-container :is\(em, i\) \{\s*font-style:\s*italic;/)
  })
})

describe('our own labels carry no colour emoji', () => {
  test('the highlighted-message label uses a text glyph, not U+2728 (it drew as a colour emoji)', () => {
    const m = readFileSync(join(SRC, 'multichat', 'main-messages.js'), 'utf8')
    const line = /hs-mc-highlight-label">([^<]*)</.exec(m)?.[1] ?? ''
    expect(line).not.toMatch(/\\u2728|✨/)
    expect(line).toMatch(/\\u2605/)
  })
})
