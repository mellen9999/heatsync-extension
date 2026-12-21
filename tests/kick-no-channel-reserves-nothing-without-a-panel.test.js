/**
 * kick's home, browse and categories pages have no channel, and on a hard load of one kick mounts
 * no panel (main.js, isKickChannelRoute). The squeeze meant to hold a strip for the panel (body
 * narrowed by the chat width, dialogs moved off it) keyed on the page kind alone, so it still
 * ran: kick's page was pushed left and a dead 340px column sat on the right (1.7.221, kick.com
 * home). The strip is the panel's: hs-kick-strip is set only for no-channel AND a panel in the
 * page, and every squeeze rule keys on it. Runs the real kickStripReserved and syncKickStrip.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const read = (...p) => readFileSync(join(import.meta.dir, '..', ...p), 'utf8')
const SRC = read('src', 'multichat', 'kick-host.js')
const fn = (name) => {
  const s = SRC.indexOf(`function ${name}(`)
  if (s === -1) throw new Error(`not found: ${name}`)
  return SRC.slice(s, SRC.indexOf('\n}\n', s) + 3)
}
const CSS = read('src', 'multichat', 'styles', '17-platform-position.css').replace(/\/\*[\s\S]*?\*\//g, '')

let win
afterEach(() => win?.happyDOM.close())

function page({ noChannel, panel, isKick = true }) {
  win = new Window()
  const { document } = win
  if (noChannel) document.body.classList.add('hs-kick-no-channel')
  if (panel) document.body.insertAdjacentHTML('beforeend', '<div id="hs-mc-container"></div>')
  const api = new Function(
    'document',
    'isKick',
    `${fn('kickStripReserved')}\n${fn('syncKickStrip')}\nreturn { kickStripReserved, syncKickStrip }`,
  )(document, isKick)
  return { document, api, strip: () => document.body.classList.contains('hs-kick-strip') }
}

describe('kick: the strip kept for the panel', () => {
  test('home with no panel mounted reserves nothing', () => {
    const { api, strip } = page({ noChannel: true, panel: false })
    api.syncKickStrip()
    expect(strip()).toBe(false)
  })
  test('browse with the panel carried over keeps its strip', () => {
    const { api, strip } = page({ noChannel: true, panel: true })
    api.syncKickStrip()
    expect(strip()).toBe(true)
  })
  test('a channel page never reserves a strip, panel or not', () => {
    for (const panel of [true, false]) {
      const { api, strip } = page({ noChannel: false, panel })
      api.syncKickStrip()
      expect(strip()).toBe(false)
    }
  })
  test('the strip follows the panel in and out of the page, and the nav in and out of a channel', () => {
    const { document, api, strip } = page({ noChannel: true, panel: false })
    api.syncKickStrip()
    expect(strip()).toBe(false)
    document.body.insertAdjacentHTML('beforeend', '<div id="hs-mc-container"></div>')
    api.syncKickStrip()
    expect(strip()).toBe(true)
    document.getElementById('hs-mc-container').remove()
    api.syncKickStrip()
    expect(strip()).toBe(false)
    document.body.insertAdjacentHTML('beforeend', '<div id="hs-mc-container"></div>')
    document.body.classList.remove('hs-kick-no-channel')
    api.syncKickStrip()
    expect(strip()).toBe(false)
  })
  test('off kick it never sets the class', () => {
    const { api, strip } = page({ noChannel: true, panel: true, isKick: false })
    api.syncKickStrip()
    expect(strip()).toBe(false)
  })
})

describe('kick: the no-channel css reserves through the strip only', () => {
  const rules = []
  for (const m of CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    for (const sel of m[1].split(','))
      if (/hs-kick-(no-channel|strip)/.test(sel)) rules.push({ sel: sel.trim(), body: m[2] })
  test('no rule keys on the page kind alone', () => {
    expect(rules.length).toBeGreaterThan(30)
    expect(rules.filter((r) => r.sel.includes('hs-kick-no-channel')).map((r) => r.sel)).toEqual([])
  })
  test('the body squeeze is one of them', () => {
    const squeeze = rules.filter((r) => /^body\.hs-platform-kick\.hs-kick-strip\.hs-chat-right$/.test(r.sel))
    expect(squeeze.length).toBe(1)
    expect(squeeze[0].body).toContain('width: calc(100vw - var(--hs-chat-w')
  })
  test('the three places that move the panel or its page call the sync', () => {
    expect(read('src', 'multichat', 'main-tabs.js')).toContain('if (isKick) syncKickStrip()')
    expect(read('src', 'multichat', 'spa-nav.js')).toContain('if (isKick) syncKickStrip()')
    expect(fn('updateKickNoChannelClass')).toContain('syncKickStrip()')
  })
})
