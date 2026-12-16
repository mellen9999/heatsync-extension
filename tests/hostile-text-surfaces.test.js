/**
 * The same name-and-words shape as the main chat row, on the other surfaces that draw a stranger's
 * name and words in our own markup: a feed post, a chat-log row, the quote strip over the composer,
 * the reply pill. A name or words left open on a direction override end with themselves (closers
 * appended, bidi.js), and a link word holding one is text. Each surface runs its real source; the
 * rest of the app is a stand-in. Honest right-to-left lines get no closers at all.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { escapeHtml } from '../src/lib/utils.js'
import { bidiClosers } from '../src/multichat/bidi.js'

const src = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const SRC = {
  social: src('social.js'),
  logs: src('chat-logs.js'),
  input: src('input.js'),
  main: src('main-messages.js'),
}
const fnSource = (code, name) => {
  const at = code.indexOf(`function ${name}(`)
  if (at < 0) throw new Error(`${name} not found: source drifted`)
  return code.slice(at, code.indexOf('\n}\n', at) + 3)
}
const O = '‮' // right-to-left override, left open
const I = '⁧' // right-to-left isolate, left open
const PDF = '‬'
const PDI = '⁩'
const honest = { name: 'مرحبا', text: 'שלום עולם สวัสดีชาวโลก नमस्ते 😀', ar: `${'‫'}مرحبا${PDF}` }

describe('feed post', () => {
  const feedAuthorLink = new Function(
    'escapeHtml',
    'bidiClosers',
    'hsNameParts',
    'hsNameIsTwitchSpace',
    `${fnSource(SRC.social, 'feedAuthorLink')}\nreturn feedAuthorLink`,
  )(
    escapeHtml,
    bidiClosers,
    (o) => ({ cls: '', attrs: '', style: '', inner: escapeHtml(o.name), uid: '' }),
    () => false,
  )
  test('a name left open on an override ends inside its own link', () => {
    expect(feedAuthorLink({ username: `bob${O}` })).toContain(`bob${O}${PDF}</a>`)
    expect(feedAuthorLink({ username: `bob${I}` })).toContain(`bob${I}${PDI}</a>`)
  })
  test('an honest name gets nothing', () => {
    expect(feedAuthorLink({ username: honest.name })).toContain(`${honest.name}</a>`)
    expect(feedAuthorLink({ username: honest.ar })).toContain(`${honest.ar}</a>`)
  })
  test('the body takes the closers too', () => {
    expect(SRC.social).toContain('<span class="hs-feed-body">${content}${bidiClosers(m.content)}</span>')
  })
})

describe('chat log row', () => {
  const win = new Window()
  const make = () => {
    const fn = new Function(
      'document',
      'bidiClosers',
      'activeChatLogs',
      't',
      'hsNameApply',
      'appendChatLogBody',
      'buildChatLogPermalink',
      `${fnSource(SRC.logs, 'renderChatLogRow')}\nreturn renderChatLogRow`,
    )(
      win.document,
      bidiClosers,
      null,
      (k) => k,
      (el, o) => {
        el.textContent = o.name
      },
      (host, r) => {
        host.textContent = String(r.message || '')
      },
      () => null,
    )
    return fn
  }
  const row = make()
  const parts = (r) => {
    const el = row(r)
    return [el.querySelector('.hs-cl-user').textContent, el.querySelector('.hs-cl-body').textContent]
  }
  test('a name or words left open end where their own text ends', () => {
    expect(parts({ username: `bob${O}`, message: `hi ${I}there` })).toEqual([`bob${O}${PDF}`, `hi ${I}there${PDI}`])
  })
  test('honest lines in other scripts are untouched', () => {
    expect(parts({ username: honest.name, message: honest.text })).toEqual([honest.name, honest.text])
    expect(parts({ username: 'x', message: honest.ar })).toEqual(['x', honest.ar])
  })
  test('a link word holding an override is text, a plain link stays a link', () => {
    const logged = fnSource(SRC.logs, 'appendLoggedText')
    expect(logged).toContain('/[\\u202a-\\u202e\\u2066-\\u2069]/.test(m) ? m :')
  })
})

describe('quote strip over the composer', () => {
  test('the quoted name and words each end with themselves', () => {
    const body = fnSource(SRC.input, 'setQuoteState')
    expect(body).toContain(
      "`» ${bidiClosed(String(state.user || '').replace(/^@+/, ''))}: ${bidiClosed(state.text || '')}`",
    )
  })
})

describe('reply pill', () => {
  test('the quoted name ends inside its link and the snippet ends with itself', () => {
    expect(SRC.main).toContain('${replyUserHtml}${bidiClosers(replyTo.user)}</a>')
    expect(SRC.main).toContain('${escapeHtml(replyText)}${bidiClosers(replyText)}</span>')
  })
})
