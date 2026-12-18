/**
 * The wait for kick's player (watchKickViewportClamp) looked at every change of the page, for good, on a page
 * with no player (browse, a category): one lookup per mutation, never ending. It looks once per 250ms and gives
 * up after 30s, and a soft nav onto a channel arms it again. Runs the real function from
 * src/multichat/kick-host.js.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const KICK = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'kick-host.js'), 'utf8')
const fn = (name) => {
  const s = KICK.indexOf(`function ${name}(`)
  return s === -1 ? '' : KICK.slice(s, KICK.indexOf('\n}\n', s) + 3)
}

function kick(player) {
  const log = { looks: 0, applied: 0, timers: [], mos: [], untracked: 0 }
  class MO {
    constructor(cb) {
      this.cb = cb
      log.mos.push(this)
    }
    observe() {}
  }
  const api = new Function(
    'hsQuery',
    'MutationObserver',
    'document',
    'cleanup',
    'applyPlatformPositionOverrides',
    'kickPlayerSane',
    `const isKick = true
let _kickPlayerMountObs = null
${fn('watchKickPlayerMount')}
return { watchKickPlayerMount, armed: () => !!_kickPlayerMountObs }`,
  )(
    () => {
      log.looks++
      return player.on
    },
    MO,
    { body: {} },
    {
      setTimeout: (f, ms) => {
        log.timers.push({ f, ms })
        return log.timers.length
      },
      clearTimeout: (id) => {
        if (log.timers[id - 1]) log.timers[id - 1].dead = true
      },
      trackObserver: () => {},
      untrackObserver: () => {
        log.untracked++
      },
    },
    () => {
      log.applied++
    },
    () => true,
  )
  return { api, log }
}

test('a page that keeps changing is looked at once per 250ms, not once per change', () => {
  const { api, log } = kick({ on: false })
  api.watchKickPlayerMount()
  expect(log.looks).toBe(1)
  for (let i = 0; i < 500; i++) log.mos[0].cb()
  expect(log.looks).toBe(1) // 500 changes, no lookup until the timer fires
  const look = log.timers.find((t) => t.ms === 250)
  expect(look).toBeTruthy()
  look.f()
  expect(log.looks).toBe(2)
})

test('it gives up after 30s on a page with no player', () => {
  const { api, log } = kick({ on: false })
  api.watchKickPlayerMount()
  const bound = log.timers.find((t) => t.ms === 30000)
  expect(bound).toBeTruthy()
  expect(api.armed()).toBe(true)
  bound.f()
  expect(api.armed()).toBe(false)
  expect(log.untracked).toBe(1)
})

test('the player mounting ends the watch and sizes it once', () => {
  const player = { on: false }
  const { api, log } = kick(player)
  api.watchKickPlayerMount()
  log.mos[0].cb()
  player.on = true
  log.timers.find((t) => t.ms === 250).f()
  expect(log.applied).toBe(1)
  expect(api.armed()).toBe(false)
})

test('a player already there is sized at once, no watch; asking twice does not double it', () => {
  const there = kick({ on: true })
  there.api.watchKickPlayerMount()
  expect(there.log.applied).toBe(1)
  expect(there.log.mos.length).toBe(0)
  const none = kick({ on: false })
  none.api.watchKickPlayerMount()
  none.api.watchKickPlayerMount()
  expect(none.log.mos.length).toBe(1)
})

test('a soft nav arms the watch again', () => {
  expect(fn('softKickNav')).toContain('watchKickPlayerMount()')
})
