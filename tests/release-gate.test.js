// a store upload needs ci green AND a nightly green on the commit being released
import { describe, expect, test } from 'bun:test'
import { judgeGate } from '../scripts/lib/release-gate.mjs'

const SHA = 'a'.repeat(40)
const run = (o) => ({
  databaseId: 1,
  status: 'completed',
  conclusion: 'success',
  event: 'push',
  headBranch: 'main',
  headSha: SHA,
  displayTitle: 'x',
  url: 'https://x/1',
  ...o,
})
const nightly = (o) => run({ event: 'workflow_dispatch', displayTitle: 'nightly-heap', ...o })

describe('judgeGate', () => {
  test('green ci + a green nightly on the sha: go', () => {
    const g = judgeGate({ sha: SHA, ci: [run()], nightly: [nightly()] })
    expect(g.ok).toBe(true)
    expect(g.lines.every((l) => l.ok)).toBe(true)
  })

  test('no nightly on the sha: refused, with the command that starts one', () => {
    const g = judgeGate({ sha: SHA, ci: [run()], nightly: [] })
    expect(g.ok).toBe(false)
    expect(g.lines[1].text).toContain('gh workflow run nightly-heap.yml --ref main -R mellen9999/heatsync-extension')
  })

  test('a nightly on another commit does not count', () => {
    const g = judgeGate({ sha: SHA, ci: [run()], nightly: [nightly({ headSha: 'b'.repeat(40) })] })
    expect(g.ok).toBe(false)
  })

  test('a heartbeat night vouches for nothing', () => {
    const g = judgeGate({
      sha: SHA,
      ci: [run()],
      nightly: [nightly({ displayTitle: 'nightly-heap (heartbeat)', event: 'schedule' })],
    })
    expect(g.ok).toBe(false)
  })

  test('the scheduled night counts, so does a dispatched one', () => {
    expect(judgeGate({ sha: SHA, ci: [run()], nightly: [nightly({ event: 'schedule' })] }).ok).toBe(true)
  })

  test('a night still running says wait, a red one says where to look', () => {
    const running = judgeGate({
      sha: SHA,
      ci: [run()],
      nightly: [nightly({ status: 'in_progress', conclusion: '', databaseId: 77 })],
    })
    expect(running.ok).toBe(false)
    expect(running.lines[1].text).toContain('gh run watch 77')
    const red = judgeGate({ sha: SHA, ci: [run()], nightly: [nightly({ conclusion: 'failure' })] })
    expect(red.lines[1].text).toContain('is red')
    expect(red.lines[1].text).toContain('https://x/1')
  })

  test('one green run among reds is enough (a rerun that passed)', () => {
    const g = judgeGate({
      sha: SHA,
      ci: [run()],
      nightly: [nightly({ conclusion: 'failure' }), nightly({ databaseId: 2 })],
    })
    expect(g.ok).toBe(true)
  })

  test('ci counts only as a push to main, not a pull request or a branch', () => {
    expect(judgeGate({ sha: SHA, ci: [run({ event: 'pull_request' })], nightly: [nightly()] }).ok).toBe(false)
    expect(judgeGate({ sha: SHA, ci: [run({ headBranch: 'claude/x' })], nightly: [nightly()] }).ok).toBe(false)
  })

  test('red or missing ci is refused in plain words', () => {
    expect(judgeGate({ sha: SHA, ci: [run({ conclusion: 'failure' })], nightly: [nightly()] }).lines[0].text).toContain(
      'is red',
    )
    expect(judgeGate({ sha: SHA, ci: [], nightly: [nightly()] }).lines[0].text).toContain('has no run')
  })
})
