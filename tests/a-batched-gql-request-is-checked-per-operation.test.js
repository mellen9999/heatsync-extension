// the page-world GraphQL proxy only runs the operations on its allowlist. a request that wraps operations in a
// batch is held to the same list for EVERY operation it names (each entry and the top-level one), and a batch
// entry never borrows another operation's hash. drives the real early-inject-main.js in a window.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'early-inject-main.js'), 'utf8')
const ORIGIN = 'https://www.twitch.tv'

function boot() {
  const win = new Window({ url: `${ORIGIN}/vorbo` })
  const replies = []
  win.addEventListener('message', (e) => {
    if (e.data?.type === 'heatsync-gql-response') replies.push(e.data)
  })
  win.eval(SRC)
  // happy-dom's `window` inside eval is not the object event.source carries, so a page message is dispatched
  // with the script's own `window` as its source (what a real same-window postMessage has)
  const self = win.eval('window')
  const post = (data) =>
    win.dispatchEvent(Object.assign(new win.Event('message'), { data, source: self, origin: ORIGIN }))
  post({ type: 'heatsync-init-nonce', nonce: 'n1' })
  const ask = async (req) => {
    post({ type: 'heatsync-gql-request', nonce: 'n1', id: 'r1', ...req })
    await new Promise((r) => setTimeout(r, 30))
    return replies.find((r) => r.id === 'r1')
  }
  return { ask, win }
}

describe('gql proxy allowlist', () => {
  test('a single operation off the list is refused', async () => {
    const { ask, win } = boot()
    expect((await ask({ operation: 'SomeOtherOp' }))?.error).toBe('operation not allowed')
    win.close()
  })
  test('a batch entry off the list is refused', async () => {
    const { ask, win } = boot()
    const r = await ask({ batch: [{ operation: 'VotePoll' }, { operation: 'SomeOtherOp' }] })
    expect(r?.error).toBe('operation not allowed')
    win.close()
  })
  test('a batch whose top-level operation is off the list is refused, whatever its entries are', async () => {
    const { ask, win } = boot()
    const r = await ask({ operation: 'SomeOtherOp', batch: [{ operation: 'VotePoll' }] })
    expect(r?.error).toBe('operation not allowed')
    win.close()
  })
  test('an allowed operation is not refused by the allowlist', async () => {
    const { ask, win } = boot()
    const r = await ask({ operation: 'VotePoll' })
    expect(r?.error).not.toBe('operation not allowed')
    win.close()
  })
})
