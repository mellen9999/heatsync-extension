import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

/**
 * Reply on an inline feed row ([OP] / [RE] from someone you follow) answers THAT post: the row's thread
 * becomes what /re answers and the box starts the command. inlinePostMenuLead (hover-reply.js) runs for
 * real; the row carries its thread (main-messages.js data-msg-thread), a reply's being its parent's.
 */
const ROOT = join(import.meta.dir, '..')
const SRC = readFileSync(join(ROOT, 'src', 'multichat', 'hover-reply.js'), 'utf8')
const INPUT = readFileSync(join(ROOT, 'src', 'multichat', 'input.js'), 'utf8')
const MESSAGES = readFileSync(join(ROOT, 'src', 'multichat', 'main-messages.js'), 'utf8')

let win
let calls
let api

beforeEach(() => {
  win = new Window()
  calls = { prefill: [], thread: [] }
  const make = new Function(
    't',
    'calls',
    `let lastInlineFeedOpId = null
    const _prefillMcInput = (s) => calls.prefill.push([s, lastInlineFeedOpId])
    ${SRC}
    return { inlinePostMenuLead }`,
  )
  api = make((k) => k, calls)
})
afterEach(() => win.close())

const row = (attrs) => {
  win.document.body.innerHTML = `<div class="hs-mc-feed-inline" ${attrs}><a class="hs-mc-user">bob</a></div><div class="hs-mc-msg"><a class="hs-mc-user">amy</a></div>`
  return win.document.querySelector('.hs-mc-feed-inline .hs-mc-user')
}

describe('reply on an inline feed row', () => {
  test('an [OP] row answers its own thread: the box starts /re and /re points at it', () => {
    const [item, sep] = api.inlinePostMenuLead(row('data-msg-id="0000a1" data-msg-thread="0000a1"'))
    expect(sep).toBe('sep')
    expect(item.act).toBe('reply')
    expect(item.label).toBe('mc_input_reply')
    item.fn()
    expect(calls.prefill).toEqual([['/re ', '0000a1']])
  })

  test('a [RE] row answers its parent thread, not the reply', () => {
    const [item] = api.inlinePostMenuLead(row('data-msg-id="0000b2" data-msg-thread="0000a1"'))
    item.fn()
    expect(calls.prefill).toEqual([['/re ', '0000a1']])
  })

  test('a chat row, or no row, offers nothing', () => {
    row('data-msg-id="x" data-msg-thread="y"')
    expect(api.inlinePostMenuLead(win.document.querySelector('.hs-mc-msg .hs-mc-user'))).toEqual([])
    expect(api.inlinePostMenuLead(null)).toEqual([])
    expect(api.inlinePostMenuLead(row('data-msg-id="x"'))).toEqual([])
  })

  test('wiring: the inline row stamps its thread and the name menu leads with it', () => {
    expect(MESSAGES).toContain("div.dataset.msgThread = m.reply_to || m.base36_id || ''")
    expect(INPUT).toContain("leadItems: evtHide ? [evtHide.item, 'sep'] : inlinePostMenuLead(e.target)")
  })
})
