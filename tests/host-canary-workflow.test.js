/**
 * .github/workflows/host-canary.yml is the early warning for a host page change. What it must keep:
 * a cadence of minutes, a ceiling on every job, an older run replaced by a newer, the intake's key
 * in the one step that posts, and the page carrying its own words (`reason`).
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const yml = readFileSync(join(import.meta.dir, '..', '.github', 'workflows', 'host-canary.yml'), 'utf8')

test('every 30 minutes, and by hand', () => {
  expect(yml).toMatch(/cron: '\d+,\d+ \* \* \* \*'/)
  expect(yml).toContain('workflow_dispatch:')
})

test('a newer run replaces an older one still going', () => {
  expect(yml).toMatch(/concurrency:\n {2}group: host-canary\n {2}cancel-in-progress: true/)
})

test('every job has a ceiling', () => {
  const jobs = yml
    .split(/\njobs:\n/)[1]
    .split(/\n {2}(?=[a-z-]+:\n)/)
    .filter(Boolean)
  expect(jobs.length).toBe(2)
  for (const j of jobs) expect(j).toMatch(/timeout-minutes: \d+/)
})

test("the intake's key is read in the one step that posts, and nowhere else", () => {
  const post = yml.slice(yml.indexOf('- name: spool alert'), yml.indexOf('- name: end red'))
  expect(post).toContain('secrets.OPS_INTAKE_KEY')
  expect(yml.replace(post, '')).not.toContain('secrets.')
  expect(yml.replace(post, '')).not.toContain('OPS_INTAKE_KEY')
})

test('a hand run pages nobody; the page names the workflow and carries the sentence', () => {
  expect(yml).toContain("github.event_name == 'schedule' && steps.say.outputs.page == 'true'")
  expect(yml).toContain('WORKFLOW: ext ${{ github.workflow }}')
  expect(yml).toMatch(/reason: \$reason/)
})

test('the sentence reaches the shell by the environment, never pasted into the script', () => {
  expect(yml).toContain('REASON: ${{ steps.say.outputs.reason }}')
  for (const run of yml.match(/run: \|?\n?[^\n]*(\n {10}[^\n]*)*/g) ?? [])
    expect(run).not.toContain('steps.say.outputs')
})

test('every third-party action is pinned to a commit', () => {
  for (const u of yml.match(/uses: [^\n]+/g)) expect(u).toMatch(/@[0-9a-f]{40} # v/)
})
