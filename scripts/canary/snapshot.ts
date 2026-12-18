/**
 * Writes the committed record of each host's page (tests/fixtures/host/<host>.skeleton.json): the
 * landmarks the extension reads, their tag / id / class tokens / ancestors / computed position /
 * boxes, no text and no urls. tests/host-skeleton-replays.test.js runs the real finders against it,
 * and goes red when it is 21 days old.
 *
 *   bun scripts/canary/snapshot.ts [--only kick] [--force]
 *
 * A page the canary finds something wrong with is evidence, not a baseline: it is not written
 * unless --force. Read-only on the host, signed out, one browser. Commit the files it prints.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { launch } from '../e2e/lib'
import { look, target } from './host'
import { format, type Host } from './landmarks'

const HOSTS: Host[] = ['kick', 'twitch', 'youtube']
const args = process.argv.slice(2)
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : ''
const force = args.includes('--force')
const DIR = join(import.meta.dir, '..', '..', 'tests', 'fixtures', 'host')

async function main() {
  const hosts = HOSTS.filter((h) => !only || h === only)
  if (!hosts.length) throw new Error(`--only ${only}: not a host (kick, twitch, youtube)`)
  mkdirSync(DIR, { recursive: true })
  const env = await launch({ width: 1600, height: 900 })
  let bad = 0
  try {
    for (const host of hosts) {
      const t = await target(host)
      if ('why' in t) {
        console.log(`${host}: not written (${t.why})`)
        bad++
        continue
      }
      const seen = await look(env, host, t.url)
      if (!seen.skeleton) {
        console.log(`${host}: not written (the look did not run)`)
        bad++
        continue
      }
      if (seen.problems.length && !force) {
        console.log(`${host}: not written, the page has problems (--force writes it anyway): ${seen.problems.map((p) => p.text).join('; ')}`)
        bad++
        continue
      }
      const file = join(DIR, `${host}.skeleton.json`)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, format(seen.skeleton))
      console.log(`${host}: written ${file} (${seen.skeleton.nodes.length} nodes, ${seen.skeleton.taken})`)
    }
  } finally {
    await env.close().catch(() => {})
  }
  process.exit(bad ? 1 : 0)
}

if (import.meta.main) {
  setTimeout(() => process.exit(2), 10 * 60_000).unref?.()
  main().catch((e) => {
    console.error(`snapshot: ${String(e).slice(0, 300)}`)
    process.exit(2)
  })
}
