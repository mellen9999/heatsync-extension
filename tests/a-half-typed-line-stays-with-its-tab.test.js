/**
 * A half-typed line stays with its tab (the site's tab-drafts.js): leaving a tab puts the box away (text, the
 * emote copies picked in it, the line it answers) and the box is empty for the next tab; coming back puts it
 * all back, into an empty box only. Memory only; gone when the tab is closed. Signed out it is the same: the
 * composer needs no account.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const SRC = join(import.meta.dir, '..', 'src', 'multichat')
const TABS = readFileSync(join(SRC, 'main-tabs.js'), 'utf8')
const MGMT = readFileSync(join(SRC, 'channel-mgmt.js'), 'utf8')

const DRAFTS = readFileSync(join(SRC, 'composer-drafts.js'), 'utf8')
const BLOCK = DRAFTS.slice(DRAFTS.indexOf('const _tabDrafts = new Map()'))

function room() {
  const w = new Window({ url: 'https://kick.com/x' })
  const doc = w.document
  doc.body.innerHTML = '<div id="hs-mc-inputbar"><div id="hs-mc-input" contenteditable="true"></div></div>'
  const log = []
  const api = new Function(
    'document',
    'window',
    'draftPicks',
    'resumeDraftPicks',
    'showInputBar',
    'updateCharCount',
    'log',
    `let replyState = null
let wysiwygEnabled = true
const getInputText = () => document.getElementById('hs-mc-input').textContent
const clearInput = (i) => { i.textContent = ''; log.push('clearInput') }
const clearReplyState = () => { replyState = null }
const setReplyState = (s) => { replyState = s; log.push('setReply') }
const restoreWysiwygText = (i, t) => { i.textContent = t }
${BLOCK}
return { stash: hsTabDraftStash, restore: hsTabDraftRestore, drop: hsTabDraftDrop, setReply: (s) => { replyState = s }, reply: () => replyState }`,
  )(
    doc,
    { __hsMcLookupMsg: (_c, _p, id) => (id === 'm1' ? { id } : null) },
    (box) => ({ picked: box.textContent.length }),
    (was) => log.push(`resumePicks:${JSON.stringify(was)}`),
    () => log.push('showBar'),
    () => {},
    log,
  )
  const box = doc.getElementById('hs-mc-input')
  return { box, api, log }
}

describe('a half-typed line stays with its tab', () => {
  test('leaving a tab empties the box; coming back puts the words back', () => {
    const { box, api, log } = room()
    box.textContent = 'half a thought'
    api.stash('chan-a')
    expect(box.textContent).toBe('')
    api.restore('chan-b') // a tab nobody typed in: nothing comes back
    expect(box.textContent).toBe('')
    api.restore('chan-a')
    expect(box.textContent).toBe('half a thought')
    expect(log).toContain('showBar')
    // the picks go back with it
    expect(log.some((l) => l.startsWith('resumePicks:{"picked":14'))).toBe(true)
  })

  test('each tab keeps its own words', () => {
    const { box, api } = room()
    box.textContent = 'for a'
    api.stash('a')
    box.textContent = 'for b'
    api.stash('b')
    api.restore('a')
    expect(box.textContent).toBe('for a')
    api.stash('a')
    api.restore('b')
    expect(box.textContent).toBe('for b')
  })

  test('an empty box leaves nothing, and takes back an old draft out of the way', () => {
    const { box, api } = room()
    box.textContent = 'old'
    api.stash('a')
    api.restore('a')
    expect(box.textContent).toBe('old')
    box.textContent = ''
    api.stash('a') // came back, deleted it all, left again
    api.restore('a')
    expect(box.textContent).toBe('')
  })

  test('words typed since are newer: a draft never overwrites them', () => {
    const { box, api } = room()
    box.textContent = 'draft'
    api.stash('a')
    box.textContent = 'newer'
    api.restore('a')
    expect(box.textContent).toBe('newer')
  })

  test('the line it answers goes with it, only while that line is still in the room', () => {
    const { box, api, log } = room()
    api.setReply({ msgId: 'm1', channel: 'c', platform: 'kick', user: 'u' })
    box.textContent = 'a reply'
    api.stash('a')
    expect(api.reply()).toBe(null)
    api.restore('a')
    expect(api.reply().msgId).toBe('m1')
    expect(log).toContain('setReply')
    // the line is gone from the room: the words come back, the reply does not
    api.setReply({ msgId: 'gone', channel: 'c', platform: 'kick', user: 'u' })
    api.stash('b')
    api.restore('b')
    expect(api.reply()).toBe(null)
  })

  test('a reply with no words is a draft too', () => {
    const { box, api } = room()
    api.setReply({ msgId: 'm1', channel: 'c', platform: 'kick', user: 'u' })
    api.stash('a')
    expect(api.reply()).toBe(null)
    api.restore('a')
    expect(api.reply().msgId).toBe('m1')
    expect(box.textContent).toBe('')
  })

  test('closing a tab drops its draft', () => {
    const { box, api } = room()
    box.textContent = 'x'
    api.stash('a')
    api.drop('a')
    api.restore('a')
    expect(box.textContent).toBe('')
  })
})

// A command that switches tabs spends its line: the box is cleared before the switch, or the draft keeper
// files "/tab mentions" as the room's draft and puts it back on the way home (render check mention-jump).
const INPUT = readFileSync(join(SRC, 'input.js'), 'utf8')
function branch(head) {
  const at = INPUT.indexOf(head)
  return INPUT.slice(at, INPUT.indexOf('\n  }\n', at) + 4)
}
describe('a command that switches tabs leaves no draft behind', () => {
  for (const [line, head, cmd, rest] of [
    ['/tab mentions', "  if (cmd === 'tab') {", 'tab', 'mentions'],
    ['/help', "  if (cmd === 'help') {", 'help', ''],
  ]) {
    test(line, () => {
      const { box, api } = room()
      let currentTab = 'chan-a'
      const switchTab = (id) => {
        api.stash(currentTab)
        currentTab = id
        api.restore(id)
      }
      const run = new Function(
        'cmd',
        'rest',
        'input',
        'switchTab',
        'clearInput',
        `const t = () => ''
const showToast = () => {}
const config = { channels: [] }
const mcIsReservedTab = (q) => q === 'mentions'
const mcCellAddress = (id) => ({ tab: id })
${branch(head)}
return false`,
      )
      box.textContent = line
      expect(run(cmd, rest, box, switchTab, (i) => (i.textContent = ''))).toBe(true)
      expect(currentTab).not.toBe('chan-a')
      switchTab('chan-a') // home again: the spent command is not the room's draft
      expect(box.textContent).toBe('')
    })
  }
})

describe('where it is wired', () => {
  test('switchTab puts the outgoing box away before the tab flips and brings the incoming one back after', () => {
    const at = TABS.indexOf('hsTabDraftStash(currentTab)')
    const flip = TABS.indexOf('  currentTab = id\n', at)
    const back = TABS.indexOf('hsTabDraftRestore(id)', flip)
    expect(at).toBeGreaterThan(0)
    expect(flip).toBeGreaterThan(at)
    expect(back).toBeGreaterThan(flip)
  })
  test('removing a saved tab drops its draft', () => {
    expect(MGMT).toContain('hsTabDraftDrop(tabId)')
  })
  test('it is memory only: nothing is written to storage', () => {
    expect(BLOCK).not.toMatch(/storage|localStorage|sessionStorage/)
  })
})
