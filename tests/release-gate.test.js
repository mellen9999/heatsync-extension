// a store upload needs ci green AND a nightly green on the commit being released
import { describe, expect, test } from 'bun:test'
import { judgeGate, SKIP_STEP, SKIP_TITLE, shardSkips } from '../scripts/lib/release-gate.mjs'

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

describe('a skipped shard is not a green shard', () => {
  const skipped = [{ shard: 'words', reason: 'no busy kick room: wanted 1 with 30+ lines' }]

  test('a green night that skipped a shard holds the release, for that shard, with the reason and the way out', () => {
    const g = judgeGate({ sha: SHA, ci: [run()], nightly: [nightly({ skipped })] })
    expect(g.ok).toBe(false)
    expect(g.lines[1].ok).toBe(true) // the night itself is green
    const k = g.lines[2]
    expect(k.ok).toBe(false)
    expect(k.text).toContain('words shard was skipped')
    expect(k.text).toContain('no busy kick room: wanted 1 with 30+ lines')
    expect(k.text).toContain('gh workflow run nightly-heap.yml --ref main')
  })

  test('only the skipped shard is named: two shards skipped, two lines', () => {
    const g = judgeGate({
      sha: SHA,
      ci: [run()],
      nightly: [nightly({ skipped: [...skipped, { shard: 'reader', reason: 'r' }] })],
    })
    expect(g.lines.filter((l) => !l.ok).length).toBe(2)
  })

  test('a later night on the same commit with nothing skipped opens the gate', () => {
    const g = judgeGate({
      sha: SHA,
      ci: [run()],
      nightly: [nightly({ skipped }), nightly({ databaseId: 2, skipped: [] })],
    })
    expect(g.ok).toBe(true)
  })

  test('a red night is red, not "skipped"', () => {
    const g = judgeGate({ sha: SHA, ci: [run()], nightly: [nightly({ conclusion: 'failure', skipped })] })
    expect(g.lines.length).toBe(2)
    expect(g.lines[1].text).toContain('is red')
  })
})

describe('shardSkips', () => {
  const job = (name, ran, id) => ({
    name,
    databaseId: id,
    steps: [
      { name: 'real-site scenarios', conclusion: 'success' },
      ...(ran ? [{ name: SKIP_STEP, conclusion: 'success' }] : [{ name: SKIP_STEP, conclusion: 'skipped' }]),
    ],
  })

  test('a shard whose skip step ran is skipped, a shard whose step was itself skipped is not', () => {
    const jobs = [job('e2e-live (words)', true, 11), job('e2e-live (sites)', false, 12), job('range', true, 13)]
    expect(shardSkips(jobs, { 11: [{ title: SKIP_TITLE, message: 'why' }] })).toEqual([
      { shard: 'words', reason: 'why' },
    ])
  })

  test('a reason that cannot be read still names the shard, and says where to look', () => {
    const [k] = shardSkips([job('e2e-live (reader)', true, 5)], {})
    expect(k.shard).toBe('reader')
    expect(k.reason).toContain('job')
  })

  test('another annotation on the job is not the reason', () => {
    expect(
      shardSkips([job('e2e-live (words)', true, 1)], {
        1: [
          { title: 'something else', message: 'no' },
          { title: SKIP_TITLE, message: 'yes' },
        ],
      })[0].reason,
    ).toBe('yes')
  })
})
