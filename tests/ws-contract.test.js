import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { bgSource } from './bg-src.js'
import { SITE_MISSING, siteDir, siteRequired } from './site-dir.js'

/**
 * The websocket is a two-ended contract and only one end was ever checked.
 *
 * If the server starts sending a type the extension has no case for, nothing
 * fails — the message is read, matched against nothing, and dropped. The
 * feature simply does not exist on the client, silently, forever.
 *
 * Skips when the site repo is not checked out (a standalone clone) — but never in ci,
 * where a skip is a failure (tests/site-dir.js). Like the site's own cross-repo
 * guard, so this never blocks a standalone clone.
 */

/**
 * The sibling repo, found from either a normal checkout or a worktree (tests/site-dir.js: inside
 * `.worktrees/<name>/` the projects dir is two levels further up than it looks — the exact trap that
 * made scripts/smoke-extension.ts report "playwright not found" on a machine that had it installed).
 */
const siteRoot = siteDir('server')
if (!siteRoot && siteRequired()) throw new Error(SITE_MISSING)

/** Types handled by handleWSMessage, via the AST — not regex. */
function handledTypes() {
  const src = ts.createSourceFile('background.js', bgSource(), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  let fn = null
  const findFn = (n) => {
    if (ts.isFunctionDeclaration(n) && n.name?.text === 'handleWSMessage') fn = n
    ts.forEachChild(n, findFn)
  }
  findFn(src)
  if (!fn) throw new Error('handleWSMessage not found in background.js')
  const out = new Set()
  const walk = (n) => {
    if (ts.isIfStatement(n)) {
      const t = n.expression.getText(src)
      if (/\b(msg|message|data)\.type\b/.test(t)) for (const m of t.matchAll(/'([^']+)'/g)) out.add(m[1])
    }
    if (ts.isCaseClause(n)) {
      const sw = n.parent?.parent
      if (sw && ts.isSwitchStatement(sw) && /\b(msg|message|data)\.type\b/.test(sw.expression.getText(src))) {
        out.add(n.expression.getText(src).replace(/'/g, ''))
      }
    }
    ts.forEachChild(n, walk)
  }
  walk(fn)
  return out
}

/** Types the server emits near a socket send/broadcast. */
function serverSentTypes(root) {
  const files = []
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) {
        // api-catalog is the http api's docs: `type: 'string'` there is a param
        // table, and 'send a message' prose sits within the context window
        if (e.name !== 'node_modules' && e.name !== 'api-catalog') walk(join(d, e.name))
        // embed-resolve.ts answers http with oembed cards: its `type: 'rich'` is a
        // card kind next to a res.send, not a socket frame
      } else if (e.name.endsWith('.ts') && e.name !== 'embed-resolve.ts') files.push(join(d, e.name))
    }
  }
  walk(join(root, 'server'))
  const sent = new Map()
  for (const f of files) {
    const s = readFileSync(f, 'utf8')
    for (const m of s.matchAll(/type:\s*'([^']+)'/g)) {
      const ctx = s.slice(Math.max(0, m.index - 260), m.index + 80)
      if (/broadcast(?!er)|publishTo|wsSend|\.send\(|sendTo|emitTo|WSServerMessage/.test(ctx)) {
        if (!sent.has(m[1])) sent.set(m[1], f.split('/').pop())
      }
    }
  }
  return sent
}

/** Client->server types: the extension sends these, it does not receive them. */
function clientTypes(root) {
  const p = join(root, 'server', 'services', 'ws-protocol.ts')
  if (!existsSync(p)) return new Set()
  const m = readFileSync(p, 'utf8').match(/export type WSClientMessage\s*=([\s\S]*?);\n/)
  return new Set(m ? [...m[1].matchAll(/type:\s*'([^']+)'/g)].map((x) => x[1]) : [])
}

/**
 * The site's outbound matrix (tests/server/ws-outbound-matrix.txt) is the one list of frames a surface
 * does not handle, each with its reason; site ci reds a frame with no handler and no row. Its `ext n/a`
 * rows excuse a frame here too, so a site land that adds a frame with its row never reds this repo
 * (12-31: feed:scores, tags:trending, thread:locked, moderation:queue-update had rows there, none here).
 */
function matrixExcuses(root) {
  const p = join(root, 'tests', 'server', 'ws-outbound-matrix.txt')
  if (!existsSync(p)) throw new Error(`${p} is missing: the site repo moved its ws matrix, point this test at it`)
  const out = new Map()
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^(\S+) ext n\/a: (.+)$/)
    if (m) out.set(m[1], m[2])
  }
  if (out.size === 0) throw new Error(`${p} has no "<type> ext n/a: <why>" rows: its format changed`)
  return out
}

/**
 * Excuses the matrix cannot carry: frames its walker does not count as sent (so they have no ext row),
 * which this test's wider walker does. Everything else lives in the site's matrix, never twice.
 */
const NOT_FOR_EXTENSION = new Map([
  // website surfaces the extension has no UI for
  ['reaction:added', 'site feed reactions — no extension surface'],
  ['reaction:removed', 'site feed reactions — no extension surface'],
  ['vote:updated', 'site feedback-board votes — no extension surface'],
  [
    'site-settings:patch',
    "the site's own setting names; the ext gets its keys translated through settings-bridge as ui-state:update",
  ],
  // protocol plumbing, not features
  ['batch', 'declared in the union but never emitted — no send site exists'],
  // the ext reads a twitch room's polls (and predictions) off the twitch.tv page itself, for every room;
  // the server's copy covers only connected streamers and would draw each one twice
  ['stream:poll', "twitch polls come from the twitch.tv page in the ext; the server's copy would draw them twice"],
  [
    'stream:prediction',
    "kick predictions come from the kick page's own channel; the server's copy would draw them twice",
  ],
])

describe('websocket contract', () => {
  test('the extension handles a substantial set of server messages', () => {
    expect(handledTypes().size).toBeGreaterThan(40)
  })

  test.skipIf(!siteRoot)('every type the server sends is handled or explicitly excused', () => {
    const handled = handledTypes()
    const client = clientTypes(siteRoot)
    const matrix = matrixExcuses(siteRoot)
    const gaps = [...serverSentTypes(siteRoot).entries()]
      .filter(([t]) => !handled.has(t) && !client.has(t) && !NOT_FOR_EXTENSION.has(t) && !matrix.has(t))
      .map(([t, f]) => `${t} (emitted in ${f})`)
    expect(gaps, 'server sends this and the extension silently drops it — handle it, or list it with a reason').toEqual(
      [],
    )
  })

  test.skipIf(!siteRoot)('no excuse outlives the message it excuses', () => {
    // Otherwise the list rots into permission to ignore things that no longer exist.
    const sent = serverSentTypes(siteRoot)
    const client = clientTypes(siteRoot)
    const stale = [...NOT_FOR_EXTENSION.keys()].filter((t) => !sent.has(t) && !client.has(t))
    expect(stale, 'these are no longer sent by the server — delete the entry').toEqual([])
  })

  test.skipIf(!siteRoot)('no excuse here repeats a row of the site matrix', () => {
    // two lists drift: the site moves its row and this copy keeps a reason nobody reads
    const matrix = matrixExcuses(siteRoot)
    const twice = [...NOT_FOR_EXTENSION.keys()].filter((t) => matrix.has(t))
    expect(twice, 'the site matrix already excuses these — delete the entry here').toEqual([])
  })
})
