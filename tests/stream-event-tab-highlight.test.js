/**
 * A stream event the chat shows (went live, raid, game switch, offline, hype start) turns a tab you
 * are not viewing yellow, like the site's streamEventTabHighlight; one switch (same key as the site)
 * turns every such light off. Runs the real stream-tab-light.js; the wiring is read from its callers.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SETTINGS } from '../src/lib/settings-schema.js'

const ml = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')

function load(on = true) {
  return new Function(
    `let streamEventTabHighlight = ${on}; ${ml('stream-tab-light.js')}; return { streamEventLightsTab, litStreamTab }`,
  )()
}
const tab = () => {
  const cls = new Set()
  return { classList: { add: (c) => cls.add(c) }, cls }
}

describe('which events light a tab', () => {
  test('the site list: game switch, went live, offline, raid out and in, hype start', () => {
    const { streamEventLightsTab } = load()
    for (const e of ['update', 'online', 'offline', 'raid', 'raid-in', 'hype-start']) {
      expect(streamEventLightsTab(`stream:${e}`), e).toBe(true)
    }
  })
  test('the quiet ones stay quiet: sub, redeem, poll, hype end, a line of chat', () => {
    const { streamEventLightsTab } = load()
    for (const e of ['sub', 'sub-gift', 'redeem', 'poll-start', 'hype-end', 'pred-start', undefined]) {
      expect(streamEventLightsTab(`stream:${e}`), String(e)).toBe(false)
    }
  })
})

describe('the switch', () => {
  test('on: the tab takes the has-stream-event class', () => {
    const t = tab()
    load(true).litStreamTab(t)
    expect([...t.cls]).toEqual(['has-stream-event'])
  })
  test('off: nothing is lit', () => {
    const t = tab()
    load(false).litStreamTab(t)
    expect(t.cls.size).toBe(0)
  })
  test('no tab on the bar (a channel with no tab): no throw', () => {
    expect(() => load().litStreamTab(null)).not.toThrow()
  })
  test('the setting is the site key, a bool, on by default, synced between the ext installs', () => {
    const d = SETTINGS.find((s) => s.key === 'streamEventTabHighlight')
    expect(d).toMatchObject({ type: 'bool', default: true, scope: 'sync', runtimeVar: 'streamEventTabHighlight' })
    expect(d.labelKey && d.tipKey).toBeTruthy()
  })
})

describe('wiring', () => {
  test('every light goes through litStreamTab, none paints the class on its own', () => {
    for (const f of ['main.js', 'main-storage.js', 'social.js']) {
      expect(ml(f), f).not.toMatch(/classList\.add\('has-stream-event'\)/)
    }
    expect(ml('main.js')).toMatch(/streamEventLightsTab\(msg\.eventType\)/)
  })
  test('the module is bundled and the runtime var has its accessor', () => {
    expect(readFileSync(join(import.meta.dir, '..', 'build.js'), 'utf8')).toContain("'stream-tab-light.js'")
    expect(ml('main-settings.js')).toMatch(/streamEventTabHighlight: \{/)
  })
})
