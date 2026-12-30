/**
 * two-users — one account on two real Firefox clients (two kept profiles, a and b), the cross-device cases:
 * a line sent from one shows once on the other, the origin mark agrees, no origin POST is refused.
 *
 *   bun scripts/two-users.ts signin            headed, once per profile: sign in on heatsync.org yourself, the script only waits
 *   bun scripts/two-users.ts run <channel>     headless, both profiles, the built add-on (bun run build.js firefox --no-test)
 *   bun scripts/two-users.ts run <channel> --send "text"   also sends one real line from a (public: your own channel)
 *
 * Profiles live in ~/.cache/hs-two-users/{a,b}; a sign-in is a cookie there, never read or printed by this script.
 */
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { FF_EXT_DIR, launchFirefox, assertFirefoxBuilt } from './lib/firefox'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const DIR = join(homedir(), '.cache', 'hs-two-users')
const [cmd = '', arg = '', ...rest] = process.argv.slice(2)
const sendAt = rest.indexOf('--send')
const text = sendAt >= 0 ? rest[sendAt + 1] : ''
for (const p of ['a', 'b']) mkdirSync(join(DIR, p), { recursive: true })

const who = (ff: Awaited<ReturnType<typeof launchFirefox>>) =>
  ff.pageAsync<string>(
    `const d = arguments[arguments.length - 1]; fetch('https://heatsync.org/api/auth/me', { credentials: 'include' }).then((r) => r.ok ? r.json() : null).then((j) => d(j ? (j.user?.username || j.username || 'signed in') : ''), () => d(''))`,
  )

if (cmd === 'signin') {
  assertFirefoxBuilt()
  for (const p of ['a', 'b']) {
    const ff = await launchFirefox({ profile: join(DIR, p), headed: true })
    try {
      await ff.goto('https://heatsync.org/')
      console.log(`profile ${p}: sign in in the window, this waits up to 10 min`)
      let name = ''
      for (let i = 0; i < 300 && !name; i++) {
        await sleep(2000)
        name = await who(ff).catch(() => '')
      }
      console.log(`profile ${p}: ${name ? `signed in as ${name}` : 'no sign-in seen'}`)
    } finally {
      await ff.close()
    }
  }
} else if (cmd === 'run') {
  assertFirefoxBuilt()
  const room = arg
  if (!room) throw new Error('usage: run <twitch channel> [--send "text"]')
  const mk = async (p: string) => {
    const ff = await launchFirefox({ profile: join(DIR, p) })
    await ff.install(FF_EXT_DIR)
    await ff.goto(`https://www.twitch.tv/${room}`)
    for (let i = 0; i < 40 && !(await ff.page<boolean>(`return !!document.getElementById('hs-mc-container')`)); i++) await sleep(1000)
    await ff.ensureVisible()
    await sleep(5000)
    return ff
  }
  const [a, b] = [await mk('a'), await mk('b')]
  try {
    const rows = (ff: typeof a, t: string) =>
      ff.page<string[]>(
        `return [...document.querySelectorAll('#hs-mc-messages > *')].filter((r) => r.textContent.includes(arguments[0])).map((r) => ((r.querySelector('.hs-mc-platform-badge') || {}).dataset?.mark || r.querySelector('.hs-mc-platform-badge')?.textContent || '?').trim())`,
        [t],
      )
    for (const [n, ff] of [['a', a], ['b', b]] as const) console.log(`${n}: account=${(await who(ff)) || 'SIGNED OUT'} errors=${JSON.stringify((await ff.addonErrors()).slice(0, 3))} 401s=${(await ff.consoleMessages('401')).length}`)
    if (text) {
      const tag = `${text} ${Date.now().toString(36)}`
      await a.page(`const i = document.getElementById('hs-mc-input'); i.focus(); document.execCommand('insertText', false, arguments[0])`, [tag])
      await a.page(`const i = document.getElementById('hs-mc-input'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }))`)
      for (const t of [1, 3, 8]) {
        await sleep(t === 1 ? 1000 : t === 3 ? 2000 : 5000)
        console.log(`+${t === 1 ? 1 : t === 3 ? 3 : 8}s  a rows=${JSON.stringify(await rows(a, tag))}  b rows=${JSON.stringify(await rows(b, tag))}`)
      }
      console.log('want: exactly one row each, same mark on both')
    }
  } finally {
    await a.close()
    await b.close()
  }
} else {
  console.log('usage: signin | run <channel> [--send "text"]')
}
