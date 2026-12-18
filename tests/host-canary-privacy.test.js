/**
 * What the canary prints and uploads comes from other people's pages. Words from a page never
 * start a log line, never break one in two, never carry markup; a picture of a page goes up only
 * once every chat list on it is hidden. (The skeleton's own test: host-skeleton-is-only-structure.)
 */
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { blankChat, CHAT, chatIsBlank } from '../scripts/canary/blank.ts'
import { describe as nodeWords } from '../scripts/canary/landmarks.ts'
import { plain } from '../scripts/canary/plain.ts'
import { sentence } from '../scripts/canary/verdict.ts'

const ROOT = join(import.meta.dir, '..')
const HOSTILE = 'x\n::error::pwned\r\n::set-output name=a::b\u2028::notice::z\u0000`<img src=x onerror=1>`'

describe('words from a page', () => {
  test('one line, no control characters, no markup, cut to a length', () => {
    const t = plain(HOSTILE, 500)
    expect(t).not.toMatch(/[\n\r\u0000\u2028<>`]/)
    expect(t).not.toContain('::')
    expect(plain('a'.repeat(400), 50).length).toBe(50)
    expect(plain(undefined)).toBe('')
  })

  test('a hostile class name stays inside its own line, after our own words', () => {
    const n = {
      tag: 'div',
      id: 'a\n::error::id',
      cls: [HOSTILE, 'ok'],
      parent: null,
      pos: '',
      pe: '',
      vis: '',
      box: [0, 0, 1, 1],
    }
    expect(nodeWords(n)).not.toMatch(/[\n\r]/)
    const line = sentence([
      {
        host: 'kick',
        status: 'fail',
        counted: [{ check: 'top bar', text: `top bar matched ${nodeWords(n)}, not a bar` }],
        ran: 2,
      },
    ])
    expect(line).not.toMatch(/[\n\r]/)
    expect(line.startsWith('kick: ')).toBe(true)
  })

  test('a multi-line error from a run reads as one sentence', () => {
    const line = sentence([
      { host: 'twitch', status: 'skipped', why: `no live page found (${HOSTILE})` },
      {
        host: 'kick',
        status: 'fail',
        counted: [{ check: 'run', text: `the look failed to run (${HOSTILE})` }],
        ran: 1,
      },
    ])
    expect(line.split('\n')).toHaveLength(1)
    expect(line).not.toContain('::error::\n')
  })

  test('the diff prints no line that a runner would read as a command, but its own', () => {
    const dir = mkdtempSync(join(tmpdir(), 'canary-priv-'))
    try {
      const committed = JSON.parse(readFileSync(join(ROOT, 'tests/fixtures/host/kick.skeleton.json'), 'utf8'))
      const live = JSON.parse(JSON.stringify(committed))
      const hit = live.nodes.find((n) => n.cls.length)
      hit.cls.push(HOSTILE)
      live.nodes.push({ ...live.nodes[0], tag: 'div', id: HOSTILE, cls: [HOSTILE] })
      writeFileSync(join(dir, 'live.json'), JSON.stringify(live))
      const out = Bun.spawnSync([
        'bun',
        join(ROOT, 'scripts/canary/diff.ts'),
        join(dir, 'live.json'),
        join(ROOT, 'tests/fixtures/host/kick.skeleton.json'),
      ]).stdout.toString()
      for (const line of out.split('\n')) {
        if (line.startsWith('::')) expect(line).toMatch(/^::warning::[^:]/)
        // our own command, once per line: no second one hides in the words
        expect(line.replace(/^::warning::/, '')).not.toContain('::')
        expect(line).not.toMatch(/<|`/)
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('a picture of a red page', () => {
  const page = () => {
    const w = new Window({ url: 'https://kick.com/x' })
    w.document.body.innerHTML =
      '<div id="channel-chatroom"><div id="chatroom-messages"><p class="m">someone: words</p></div></div>' +
      '<div id="hs-mc-messages"><div class="hs-mc-msg"><span style="visibility:visible">name: words</span></div></div>' +
      '<div class="stream-chat"><div class="chat-scrollable-area__message-container"><span>t</span></div></div>' +
      '<header>the bar</header>'
    // happy-dom's evaluate stand-in: the same function bodies the browser runs
    return {
      w,
      p: {
        evaluate: async (fn, arg) => {
          const g = globalThis
          const keep = { document: g.document, getComputedStyle: g.getComputedStyle }
          g.document = w.document
          g.getComputedStyle = (e) => w.getComputedStyle(e)
          try {
            return fn(arg)
          } finally {
            g.document = keep.document
            g.getComputedStyle = keep.getComputedStyle
          }
        },
      },
    }
  }

  test('not blank before, blank after, and a row that asks to be visible is hidden too', async () => {
    const { w, p } = page()
    expect(await chatIsBlank(p)).toBe(false)
    await blankChat(p)
    expect(await chatIsBlank(p)).toBe(true)
    for (const sel of [
      '#hs-mc-messages',
      '.hs-mc-msg',
      '.hs-mc-msg span',
      '#chatroom-messages p.m',
      '.chat-scrollable-area__message-container span',
    ]) {
      expect(w.getComputedStyle(w.document.querySelector(sel)).visibility).toBe('hidden')
    }
    // the layout is kept: nothing was removed and the bar is untouched
    expect(w.getComputedStyle(w.document.querySelector('header')).visibility).not.toBe('hidden')
    w.happyDOM.close()
  })

  test("the whole panel, its pinned line, event lines, toasts, reply marks and the stream's video are hidden; the panel's box stays outlined", async () => {
    const { w, p } = page()
    w.document.body.innerHTML +=
      '<div id="hs-mc-container"><div id="hs-mc-pinbar"><b>name</b> pinned words</div>' +
      '<div id="hs-mc-statusbar"><div id="hs-notif-layer-statusbar" class="hs-notif-layer"><span>sub line</span></div></div>' +
      '<div class="hs-mc-reply-ctx">replying to name</div><div id="hs-mc-composer">type here</div></div>' +
      '<div class="hs-notif-toast-text hs-notif-toast-info">toast words</div>' +
      '<div id="hs-mc-reply-stack"><span>quoted words</span></div>' +
      '<video id="v"></video>'
    await blankChat(p)
    expect(await chatIsBlank(p)).toBe(true)
    for (const sel of [
      '#hs-mc-pinbar',
      '#hs-mc-pinbar b',
      '#hs-notif-layer-statusbar span',
      '.hs-mc-reply-ctx',
      '#hs-mc-composer',
      '.hs-notif-toast-text',
      '#hs-mc-reply-stack span',
      '#v',
    ]) {
      expect(w.getComputedStyle(w.document.querySelector(sel)).visibility, sel).toBe('hidden')
    }
    // the panel's own box stays, outlined, so the layout still shows
    const box = w.document.getElementById('hs-mc-container')
    expect(w.getComputedStyle(box).visibility).not.toBe('hidden')
    expect(w.document.getElementById('hs-canary-blank').textContent).toContain('#hs-mc-container{outline:')
    w.happyDOM.close()
  })

  test('the check says "not blank" when one of those is still showing (the old list said blank)', async () => {
    const { w, p } = page()
    w.document.body.innerHTML +=
      '<div id="hs-mc-container"><div id="hs-mc-pinbar">pinned words</div></div><video id="v"></video>'
    await blankChat(p)
    expect(await chatIsBlank(p)).toBe(true)
    // a pinned line that forces itself visible: only a check that looks at it can notice
    w.document.getElementById('hs-mc-pinbar').setAttribute('style', 'visibility:visible !important')
    expect(await chatIsBlank(p)).toBe(false)
    w.document.getElementById('hs-mc-pinbar').removeAttribute('style')
    w.document.getElementById('v').setAttribute('style', 'visibility:visible !important')
    expect(await chatIsBlank(p)).toBe(false)
    w.happyDOM.close()
  })

  test('the list covers the extension, kick, twitch and youtube', () => {
    for (const s of ['#hs-mc-messages', '.hs-mc-msg', '#chatroom-messages', '.stream-chat', 'iframe#chatframe'])
      expect(CHAT).toContain(s)
  })

  test('the canary takes a picture only of a red leg, only after it checked, and uploads nothing else', () => {
    const host = readFileSync(join(ROOT, 'scripts/canary/host.ts'), 'utf8')
    expect(host).toMatch(
      /if \(problems\.length\) \{\s*await blankChat\(p\)\s*if \(await chatIsBlank\(p\)\) await p\.screenshot/,
    )
    expect(host).not.toContain('shot(p')
    const wf = readFileSync(join(ROOT, '.github/workflows/host-canary.yml'), 'utf8')
    const up = wf.slice(wf.indexOf('keep the answer'))
    expect(up).toContain('canary-*.png')
    expect(up).toMatch(/retention-days: 2\b/)
  })
})

describe('what the canary sends to heatsync.org', () => {
  test('requests are counted by path, and a check-in with an id is the one that matters', async () => {
    const { sentOf } = await import('../scripts/canary/sent.ts')
    const s = sentOf([
      'https://heatsync.org/api/extension/health',
      'https://heatsync.org/api/extension/health?id=abcdef123456&v=1.7.217',
      'https://cdn.heatsync.org/e/x.webp',
      'https://heatsync.org/api/emotes/kick/12345/abc?x=1',
      'https://heatsync.org/api/profile/SomeViewer99',
      'https://heatsync.org/api/profile/@Other%20One',
      'https://kick.com/api/v2/channels/someone',
      'not a url',
    ])
    expect(s.total).toBe(6)
    expect(s.withId).toBe(1)
    expect(s.paths['/api/extension']).toBe(2)
    expect(JSON.stringify(s)).not.toContain('abcdef123456')
    // a path never carries the third segment: a chatter's name rides there
    expect(s.paths['/api/profile']).toBe(2)
    expect(JSON.stringify(s)).not.toMatch(/SomeViewer99|Other/i)
  })

  test('the extension counts nothing for an unpacked load (the reason the canary is never an install)', () => {
    const core = readFileSync(join(ROOT, 'src/background/01-core.js'), 'utf8')
    expect(core).toMatch(/async function mayCountInstall\(\) \{\s*if \(await isDevInstall\(\)\) return false/)
    expect(core).toContain("installType === 'development'")
  })
})
