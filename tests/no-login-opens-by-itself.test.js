// A login (a heatsync, twitch, kick or google page) opens only on the person's own click, and a kick-only or
// youtube-only person is never pushed to twitch. This reads every place the extension can open a page: a new one
// that is a login has to be added here by someone who has checked it is behind a click.
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '..', 'src')
const files = []
const walk = (d) => {
  for (const n of readdirSync(d)) {
    if (n === '_locales') continue
    const p = join(d, n)
    if (statSync(p).isDirectory()) walk(p)
    else if (p.endsWith('.js')) files.push(p)
  }
}
walk(SRC)
const read = (p) => readFileSync(p, 'utf8')
const rel = (p) => p.slice(SRC.length + 1)
const count = (re) => {
  const out = {}
  for (const f of files) {
    const n = (read(f).match(re) || []).length
    if (n) out[rel(f)] = n
  }
  return out
}

test('the pages that can open a login are the ones checked to sit behind a click', () => {
  // each: a button, a link or a notice action the person presses (msAllow, sendStatusLogin and the notices' actions
  // are only reached from one). pin-bar.js is not here: it used to open the mod relink itself after a failed pin.
  const login =
    /window\.open\([^)]*(api\/auth|\/login|RELINK|GRANT_URL|login\.url|site\.login|ServiceLogin|id\.twitch|accounts\.google)/g
  expect(count(login)).toEqual({
    'content/heatsync-button.js': 2, // the banner's login link, with and without its nonce
    'multichat/blocked-terms.js': 1,
    'multichat/chat-modes.js': 1,
    'multichat/mod-log-watch.js': 1,
    'multichat/mod-suite-calls.js': 1,
    'multichat/notifs.js': 3,
    'multichat/send-status.js': 1,
  })
})

test('a failed pin says so with a link and opens no page', () => {
  expect(read(join(SRC, 'multichat', 'pin-bar.js'))).not.toContain('window.open')
})

test('a tab is created only for a notification click, the first-install welcome page, the popup link and the api wrapper', () => {
  expect(count(/tabs\.create\(/g)).toEqual({
    'background/01-core.js': 1,
    'background/02-auth-live.js': 1,
    'content/popup.js': 1, // the setup link, a click handler
    'lib/browser-api.js': 1, // the wrapper around the call itself
  })
  const core = read(join(SRC, 'background', '01-core.js'))
  expect(core).toMatch(
    /details\.reason === 'install'\) \{\s*browser\.tabs\.create\(\{\s*url: browser\.runtime\.getURL\('welcome\.html'\)/,
  )
  const live = read(join(SRC, 'background', '02-auth-live.js'))
  expect(live.slice(live.indexOf('browser.notifications.onClicked'))).toContain('focusOrOpenTab(url)')
  expect(count(/launchWebAuthFlow|chrome\.identity|browser\.identity/g)).toEqual({})
})

test('the twitch ask starts only from the allow button, and the background never starts one itself', () => {
  expect(count(/device_login_start/g)).toEqual({ 'multichat/device-consent.js': 1, 'background/06-message-gate.js': 2 })
  const dc = read(join(SRC, 'multichat', 'device-consent.js'))
  const at = dc.indexOf("type: 'device_login_start'")
  expect(dc.slice(dc.lastIndexOf('\n', at - 200), at)).toContain("allow.addEventListener('click'")
  expect(count(/deviceLoginStart\(/g)).toEqual({
    'background/06-message-gate.js': 1,
    'background/06-twitch-device.js': 1,
  })
})

test('the relink notice opens only a heatsync.org page, and only on its action', () => {
  const n = read(join(SRC, 'multichat', 'notifs.js'))
  const at = n.indexOf("registerType('relink'")
  const block = n.slice(at, n.indexOf('registerType(', at + 10))
  expect(block).toContain("url.startsWith('https://heatsync.org/')")
  expect(block.match(/window\.open/g)).toHaveLength(1)
  expect(block.indexOf('window.open')).toBeGreaterThan(block.indexOf('onClick'))
})
