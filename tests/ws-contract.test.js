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
 * Server messages the extension deliberately does not handle, each with the
 * reason. Anything NOT listed here that the server sends is a silent gap.
 */
const NOT_FOR_EXTENSION = new Map([
  // website surfaces the extension has no UI for
  ['reaction:added', 'site feed reactions — no extension surface'],
  ['reaction:removed', 'site feed reactions — no extension surface'],
  ['vote:updated', 'site feedback-board votes — no extension surface'],
  ['presence:count', 'site presence counter'],
  ['emote:inventory', 'site inventory page; the ext syncs over http'],
  [
    'site-settings:patch',
    "the site's own setting names; the ext gets its keys translated through settings-bridge as ui-state:update",
  ],
  // advisory capability frame: it says the server reads channel:join-many. the ext still sends one channel:join a room
  // and the unknown-type default of handleWSMessage (05-ws.js) drops the frame with a log line; join-many is an open gap
  [
    'server:hello',
    'advisory capability frame; the ext keeps one channel:join per room, join-many is not in this release',
  ],
  // protocol plumbing, not features
  ['batch', 'declared in the union but never emitted — no send site exists'],
  ['pong', 'keepalive, consumed by the socket layer'],
  ['session_expired', 'handled outside handleWSMessage'],
  ['chat:send_kick_result', 'send-ack for the kick relay; the ext does not await it'],
  ['chat:send_youtube_result', 'send-ack for the yt relay; the ext does not await it'],
  // the ext reads a twitch room's polls (and predictions) off the twitch.tv page itself, for every room;
  // the server's copy covers only connected streamers and would draw each one twice
  ['stream:poll', "twitch polls come from the twitch.tv page in the ext; the server's copy would draw them twice"],
  [
    'stream:prediction',
    "kick predictions come from the kick page's own channel; the server's copy would draw them twice",
  ],
  // the ext's own kick tap reads these two off the room's socket (10-kick-yt.js _kpHandleHostEvent and
  // _kpHandleChatroomUpdated); the server's copy, read off the same socket for the apps with no tap, would draw each twice
  [
    'stream:raid-in',
    "a kick raid in comes from the ext's own kick tap (StreamHostEvent); the server's copy would draw it twice",
  ],
  [
    'stream:room-mode',
    "kick's mode changes come from the ext's own kick tap (ChatroomUpdatedEvent); the server's copy would draw them twice",
  ],
])

describe('websocket contract', () => {
  test('the extension handles a substantial set of server messages', () => {
    expect(handledTypes().size).toBeGreaterThan(40)
  })

  test.skipIf(!siteRoot)('every type the server sends is handled or explicitly excused', () => {
    const handled = handledTypes()
    const client = clientTypes(siteRoot)
    const gaps = [...serverSentTypes(siteRoot).entries()]
      .filter(([t]) => !handled.has(t) && !client.has(t) && !NOT_FOR_EXTENSION.has(t))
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
})
