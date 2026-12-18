import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SLASH_REGISTRY } from '../src/multichat/slash-registry.js'

// `does` is where the extension's copy lands; `doesWeb` is the site's, only ever narrower
test('doesWeb is a part of does, never more', () => {
  for (const c of SLASH_REGISTRY) {
    if (!c.doesWeb) continue
    const web = c.doesWeb.split('+')
    const ext = c.does.split('+')
    expect(
      web.every((p) => ext.includes(p)),
      `/${c.cmd}`,
    ).toBe(true)
    expect(c.doesWeb, `/${c.cmd} says nothing new`).not.toBe(c.does)
  }
})

test('every chat mode the registry puts on kick is one the extension sets on kick', () => {
  const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
  const kick = new Set(
    /const KICK_MODE_CMDS = new Set\(\[([^\]]*)\]\)/
      .exec(src)?.[1]
      .match(/'(\w+)'/g)
      ?.map((s) => s.slice(1, -1)),
  )
  const modes = SLASH_REGISTRY.filter((c) =>
    ['slow', 'followers', 'emoteonly', 'subscribers', 'unique'].includes(c.cmd),
  )
  expect(modes.length).toBe(5)
  for (const c of modes) expect(c.does.split('+').includes('kick'), `/${c.cmd}`).toBe(kick.has(c.cmd))
})
