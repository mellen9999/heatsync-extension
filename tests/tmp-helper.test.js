import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanTmp, mkTmp, sweepStale } from '../scripts/lib/tmp'

// a rig that dies must not leave a chrome profile on the ram-disk /tmp
describe('rig temp dirs', () => {
  test('mkTmp dirs are gone after cleanTmp, which also runs on exit and on SIGINT/SIGTERM', () => {
    const d = mkTmp('hs-tmp-helper-')
    writeFileSync(join(d, 'f'), 'x')
    expect(existsSync(d)).toBe(true)
    cleanTmp()
    expect(existsSync(d)).toBe(false)
  })

  test('a killed run leaves nothing: child exits via SIGTERM and its dir is removed', async () => {
    const code = `import { mkTmp } from ${JSON.stringify(join(import.meta.dir, '../scripts/lib/tmp'))}
console.log(mkTmp('hs-tmp-kill-')); setInterval(() => {}, 1000)`
    const proc = Bun.spawn(['bun', '-e', code], { stdout: 'pipe' })
    const reader = proc.stdout.getReader()
    const dir = new TextDecoder().decode((await reader.read()).value).trim()
    expect(existsSync(dir)).toBe(true)
    proc.kill('SIGTERM')
    await proc.exited
    expect(existsSync(dir)).toBe(false)
  })

  test('sweepStale takes only old hs-* dirs and leaves fresh and foreign ones', () => {
    const root = mkdtempSync(join(tmpdir(), 'hs-sweep-root-'))
    try {
      const old = join(root, 'hs-old'),
        fresh = join(root, 'hs-fresh'),
        other = join(root, 'other-old')
      for (const d of [old, fresh, other]) mkdirSync(d)
      const t = new Date(Date.now() - 5 * 3600_000)
      for (const d of [old, other]) utimesSync(d, t, t)
      expect(sweepStale(root)).toEqual(['hs-old'])
      expect(existsSync(fresh) && existsSync(other)).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
