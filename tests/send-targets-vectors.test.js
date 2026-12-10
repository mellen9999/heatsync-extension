/**
 * Runs shared/send-targets.vectors.json (where a line typed in a tab goes) through the extension's own port,
 * src/multichat/send-targets.js. The same file is copied into every app that sends; each runs it against its own
 * port. A field this runner does not know is a failure, never a skip.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const file = JSON.parse(readFileSync(resolve(import.meta.dir, '..', 'shared', 'send-targets.vectors.json'), 'utf8'))
const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'send-targets.js'), 'utf8')
const { resolveSendTargets, nextSendTargets, nextSendLeg } = new Function(
  `${src}; return { resolveSendTargets, nextSendTargets, nextSendLeg }`,
)()

const on = (o) => Object.keys(o).filter((k) => o[k])
const joined = (linked) => Object.fromEntries(linked.map((p) => [p, true]))
const RESOLVE_FIELDS = ['name', 'targets', 'linked', 'skip', 'live', 'replyTo', 'want']
const CYCLE_FIELDS = ['name', 'targets', 'linked', 'skip', 'live', 'want']
const TOGGLE_FIELDS = ['name', 'targets', 'linked', 'skip', 'live', 'platform', 'on', 'want']
const unknown = (c, fields) => Object.keys(c).filter((k) => !fields.includes(k))

describe('send targets: the shared vectors', () => {
  test('the file has the sections this runner understands, and enough cases to mean something', () => {
    expect(Object.keys(file).sort()).toEqual(['about', 'cycle', 'resolve', 'toggle'])
    expect(file.resolve.length).toBeGreaterThanOrEqual(53)
    expect(file.toggle.length).toBeGreaterThanOrEqual(16)
    expect(file.cycle.length).toBeGreaterThanOrEqual(9)
  })

  for (const c of file.resolve) {
    test(`resolve: ${c.name}`, () => {
      expect(unknown(c, RESOLVE_FIELDS), 'field(s) this runner does not understand').toEqual([])
      const got = resolveSendTargets(c.targets, joined(c.linked), {
        skip: c.skip ? new Set(c.skip) : null,
        live: c.live ? new Set(c.live) : null,
        replyTo: c.replyTo ?? null,
      })
      expect(on(got)).toEqual(c.want)
    })
  }

  for (const c of file.toggle) {
    test(`toggle: ${c.name}`, () => {
      expect(unknown(c, TOGGLE_FIELDS), 'field(s) this runner does not understand').toEqual([])
      const got = nextSendTargets(c.targets, joined(c.linked), c.platform, c.on, {
        skip: c.skip ? new Set(c.skip) : null,
        live: c.live ? new Set(c.live) : null,
      })
      expect(got).toEqual(c.want)
    })
  }

  for (const c of file.cycle) {
    test(`cycle: ${c.name}`, () => {
      expect(unknown(c, CYCLE_FIELDS), 'field(s) this runner does not understand').toEqual([])
      const got = nextSendLeg(c.targets, joined(c.linked), {
        skip: c.skip ? new Set(c.skip) : null,
        live: c.live ? new Set(c.live) : null,
      })
      expect(got).toBe(c.want)
    })
  }
})
