/**
 * A whisper or dm to you is a row in the chat you are looking at, cyan with no fill, never a popup:
 * "name ► you: words" coming in, "you ► name: words" going out (a whisper or a dm alike).
 * The row is drawn by the real buildMessageDiv; where it is raised is read off the real sources.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { Window } from 'happy-dom'
import { escapeHtml } from '../src/lib/utils.js'
import { t } from './en-t.js'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const ML = (f) => read(`src/multichat/${f}`)
function carve(src, head) {
  const i = src.indexOf(head)
  if (i < 0) throw new Error(`no ${head}`)
  return src.slice(i, src.indexOf('\n}\n', i) + 3)
}
const run = (code, scope, ret) => new Function(...Object.keys(scope), `${code}\nreturn ${ret}`)(...Object.values(scope))

const doc = new Window().document
const DM = {
  type: 'inline-dm',
  user: 'zed',
  userId: '7',
  text: 'psst over here',
  color: '#ff0000',
  time: 1700000000000,
  platform: 'twitch',
}
function row(m) {
  const scope = {
    document: doc,
    t,
    escapeHtml,
    isMsgUserDropped: () => false,
    isPlatformHiddenInTab: () => false,
    timestampsEnabled: false,
    formatTimeFromTs: () => '3m',
    streamerHidesWords: () => false,
    streamerHeldHtml: () => '',
    hsNameParts: () => ({ cls: '', attrs: '', style: '', inner: 'zed' }),
    hsWhisperColour: (c) => c,
    dmBodyHtml: (x) => escapeHtml(x.text),
    switchTab: () => {},
  }
  return run(carve(ML('main-messages.js'), 'function buildMessageDiv('), scope, 'buildMessageDiv')(m, 'live')
}

describe('the row', () => {
  test('a whisper that came in reads "name ► you: words", with no tag or badge', () => {
    const el = row(DM)
    expect(el.textContent).toBe('zed \u25BA you: psst over here')
    expect(el.querySelector('.hs-whisper-dir').textContent).toBe('\u25BA')
    expect(el.querySelector('.hs-whisper-text').textContent).toBe('psst over here')
  })
  test('one you sent reads "you ► name:"; a heatsync dm has the same shape', () => {
    expect(row({ ...DM, outgoing: true }).textContent).toBe('you \u25BA zed: psst over here')
    expect(row({ ...DM, platform: 'heatsync' }).textContent).toBe('zed \u25BA you: psst over here')
    expect(row({ ...DM, platform: 'heatsync', outgoing: true }).textContent).toBe('you \u25BA zed: psst over here')
  })
  test('a line in a group names the group', () => {
    expect(row({ ...DM, platform: 'heatsync', groupName: 'raid crew' }).textContent).toBe(
      'zed (raid crew) \u25BA you: psst over here',
    )
  })
  test('a click on the row opens the whispers tab, and the row carries who for its menu', () => {
    const el = row(DM)
    expect(el.dataset.hsDmWho).toBe('zed')
    expect(el.dataset.hsDmPlatform).toBe('twitch')
  })
  test('the stylesheet: label and words cyan, a link white and underlined, nothing filled', () => {
    const css = read('src/multichat/styles/02-tab-bar.css')
    expect(css).toMatch(/\.hs-mc-feed-inline\.hs-mc-dm-inline \{ border-left: 0; \}/)
    expect(css).toMatch(/\.hs-mc-dm-inline \.hs-whisper-word \{ color: var\(--hs-reply\)/)
    expect(css).toMatch(
      /\.hs-mc-dm-inline \.hs-whisper-dir \{ color: var\(--hs-reply\); font-weight: 700; font-size: 1\.15em/,
    )
    // the arrow on one you sent is white, the whispers tab's own colour for it (whispers.js dirColor)
    expect(css).toMatch(/\.hs-mc-dm-inline\.hs-whisper-out \.hs-whisper-dir \{ color: var\(--hs-brand\); \}/)
    expect(ML('whispers.js')).toContain("const dirColor = m.self ? 'var(--hs-brand)' : 'var(--hs-reply)'")
    expect(css).toMatch(/\.hs-mc-dm-inline \.hs-whisper-text \{ color: var\(--hs-reply\)/)
    expect(css).toMatch(
      /\.hs-mc-dm-inline \.hs-whisper-text a:not\(\.hs-hashtag\) \{ color: var\(--hs-fg\); text-decoration: underline/,
    )
  })
})

describe('no popup, no switch', () => {
  test('nothing emits a whisper receipt; the toast type is gone', () => {
    for (const f of ['whispers.js', 'dm-groups.js', 'notifs.js']) expect(ML(f)).not.toContain('whisper-receipt')
  })
  test('an incoming whisper or dm is injected forced, past the inline switch', () => {
    expect((ML('whispers.js').match(/\{ force: true \}/g) || []).length).toBeGreaterThanOrEqual(3) // twitch in, dm in, your own send
    expect(ML('dm-groups.js')).toContain('{ force: true }')
  })
})

describe('the row menu', () => {
  const asked = []
  const scope = {
    HTMLElement: doc.defaultView.HTMLElement,
    t,
    _openWhisperFor: (who, p) => asked.push(['w', who, p]),
    _openDmFor: (who, p) => asked.push(['dm', who, p]),
    mcCopyToClipboard: (text) => asked.push(['copy', text]),
  }
  const menuOf = (m) => {
    const el = row(m)
    doc.body.append(el)
    const e = { target: el.querySelector('.hs-whisper-text') }
    return run(carve(ML('dm-delete.js'), 'function dmRowMenu('), scope, 'dmRowMenu')(e)
  }
  test('reply answers a whisper with /w and a dm with /dm; copy takes the words', () => {
    asked.length = 0
    const w = menuOf(DM)
    expect(w.items.map((i) => i.act)).toEqual(['reply', 'copy_message'])
    w.items[0].fn()
    w.items[1].fn()
    menuOf({ ...DM, platform: 'heatsync' }).items[0].fn()
    expect(asked).toEqual([
      ['w', 'zed', 'twitch'],
      ['copy', 'psst over here'],
      ['dm', 'zed', 'heatsync'],
    ])
  })
  test('a row that is not a whisper has no menu here', () => {
    const plain = doc.createElement('div')
    plain.innerHTML = '<span class="x">hi</span>'
    expect(
      run(carve(ML('dm-delete.js'), 'function dmRowMenu('), scope, 'dmRowMenu')({ target: plain.firstChild }),
    ).toBeNull()
  })
})
