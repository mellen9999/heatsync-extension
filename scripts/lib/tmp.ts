/**
 * Temp dirs for the browser rigs. /tmp on the ci box is a 16G ram disk, and a
 * chrome profile is tens of MB, so a rig that dies mid-run (ctrl-c, kill, a
 * thrown error) and leaves its profile behind fills it for the next run.
 *
 * mkTmp() makes the dir AND registers its removal on exit / SIGINT / SIGTERM,
 * and the first call sweeps stale `hs-*` dirs (this user's, untouched for 3h)
 * left by runs that were killed too hard to clean up.
 */
import { existsSync, lstatSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const MAX_AGE_MS = 3 * 3600_000
const made = new Set<string>()
let swept = false
let hooked = false

function newest(dir: string, depth = 0): number {
  let t = lstatSync(dir).mtimeMs
  if (depth > 4) return t
  let names: string[] = []
  try { names = readdirSync(dir) } catch { return t }
  for (const n of names) {
    try {
      const st = lstatSync(join(dir, n))
      t = Math.max(t, st.mtimeMs)
      if (st.isDirectory()) t = Math.max(t, newest(join(dir, n), depth + 1))
    } catch { /* gone */ }
  }
  return t
}

/**
 * "now" by the disk's clock, never the process's: the ages compared against it are mtimes the kernel
 * wrote. a test run with the date set days ahead saw every live dir as stale (12-16: it removed three
 * live site rigs' state and other runs' dirs).
 */
function diskNow(root: string): number {
  const probe = mkdtempSync(join(root, 'clock-'))
  try { return lstatSync(probe).mtimeMs } finally { rmSync(probe, { recursive: true, force: true }) }
}

/** remove this user's untouched-for-3h `hs-*` dirs from tmp; only that prefix. `now` is only for tests */
export function sweepStale(root = tmpdir(), now?: number): string[] {
  const uid = process.getuid?.()
  const gone: string[] = []
  let names: string[] = []
  try { names = readdirSync(root) } catch { return gone }
  // no clock to trust (root unwritable or full): nothing is judged stale
  if (now === undefined) { try { now = diskNow(root) } catch { return gone } }
  for (const name of names) {
    if (!name.startsWith('hs-')) continue
    const p = join(root, name)
    try {
      const st = lstatSync(p)
      if (!st.isDirectory() || (uid !== undefined && st.uid !== uid)) continue
      // the site's e2e rig keeps its ports and pids in hs-e2e-<rig>, untouched for hours while it serves;
      // its own reaper retires it (the site's sweeper skips it for the same reason)
      if (existsSync(join(p, 'ports'))) continue
      if (now - newest(p) < MAX_AGE_MS) continue
      rmSync(p, { recursive: true, force: true })
      gone.push(name)
    } catch { /* best effort */ }
  }
  return gone
}

export function cleanTmp() {
  for (const d of made) { try { rmSync(d, { recursive: true, force: true }) } catch { /* swept next run */ } }
  made.clear()
}

function hook() {
  if (hooked) return
  hooked = true
  process.on('exit', cleanTmp)
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(sig, () => { cleanTmp(); process.exit(128 + (sig === 'SIGINT' ? 2 : sig === 'SIGTERM' ? 15 : 1)) })
  }
}

/** mkdtemp under tmp that is removed when the process ends, however it ends */
export function mkTmp(prefix: string): string {
  if (!swept) { swept = true; sweepStale() }
  hook()
  const d = mkdtempSync(join(tmpdir(), prefix))
  made.add(d)
  return d
}
