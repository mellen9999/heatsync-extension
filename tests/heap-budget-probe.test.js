/**
 * A heap-budget probe child measures one page and needs nothing from the site. The nightly's youtube
 * probe died once on `JSON Parse error: Unrecognized token '<'` (2026-12-21): the script read the
 * live channel list at its top, so every probe child (--probe, no --quick) fetched it too, and a
 * challenge page for that one call failed a run that never needed a channel.
 */
import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('a probe child never asks the site for a channel list', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hs-probe-'))
  try {
    const stub = join(dir, 'no-fetch.js')
    writeFileSync(stub, "globalThis.fetch = () => { console.error('PROBE-FETCHED'); throw new Error('fetch') }\n")
    const child = Bun.spawn(
      [
        process.execPath,
        '--preload',
        stub,
        join(import.meta.dir, '..', 'scripts', 'heap-budget.ts'),
        '--probe',
        'off',
        'about:blank',
      ],
      { stdout: 'pipe', stderr: 'pipe', env: { ...process.env, CHROMIUM_BIN: join(dir, 'no-such-browser') } },
    )
    const err = await new Response(child.stderr).text()
    await child.exited
    expect(err).not.toContain('PROBE-FETCHED')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
