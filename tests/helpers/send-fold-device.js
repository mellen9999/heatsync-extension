/**
 * The device the one-send-one-row tests drive: the real echo dedup (input.js), each handler's own-echo block
 * (main, social), hs-origins.js and merged-tab.js, carved or imported, never re-implemented. The pane is the
 * model: a fake row list, the buffers every leg lands in before a handler may drop it, and a render that folds
 * the buffers the way renderMessages does. `H.cur` is the device under test; the bundle's globals read it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { platformMark, platformMarksHtml } from '../../src/lib/palette.js'
import { mainSource } from '../main-src.js'

const MC = join(import.meta.dir, '..', '..', 'src', 'multichat')
const read = (f) => readFileSync(join(MC, f), 'utf8')
const INPUT = read('input.js')
const IRC = read('irc.js')
const SOCIAL = read('social.js')
const MAIN = mainSource()

export const H = { cur: null, origins: null, merged: null, noFold: false }

function between(src, a, b) {
  const s = src.indexOf(a)
  if (s === -1) throw new Error(`carve start not found: ${a}`)
  const e = src.indexOf(b, s + a.length)
  if (e === -1) throw new Error(`carve end not found: ${b}`)
  return src.slice(s, e)
}
const fn = (src, name) => {
  const start = src.indexOf(`function ${name}(`)
  if (start === -1) throw new Error(`"${name}" not found`)
  return src.slice(start, src.indexOf('\n}\n', start) + 2)
}

// ── the real code, carved ───────────────────────────────────────────────────
const ECHO_DEDUP = between(INPUT, '// Echo dedup — suppress own message echoes', '// Own-reply echo bar.')
const STRIP_DUP = `const DUP_BYPASS_CHAR = '\\u{E0000}'\n${fn(IRC, 'stripDupBypass')}`
// each handler's own-echo block: drop the dual-send copy, mark the line ours, record it
const TWITCH_OWN = between(
  MAIN,
  "// Suppress echo of own sent messages (dedup dual-send). Pass 'twitch'",
  '// Filter rules: drop',
)
const KICK_OWN = between(
  MAIN,
  '// kick is sent browser → kick, never seen by the server: record our own echo.',
  'const _frOwnKi',
)
const YT_OWN = between(SOCIAL, '// Recorded before the dual-send drop', '// Same pipeline as Twitch/Kick handlers')

const saved = {}
const GLOBALS = [
  'platformMark',
  'platformMarksHtml',
  'ytMarkRef',
  'currentTab',
  'platformBadgesEnabled',
  'hostPlatform',
  'safeSendMessage',
  'document',
  'isSelf',
  'scheduleMergedRender',
  'hsOriginStamp',
  '_unkickEmotes',
  'stripDupBypass',
  'peekSentRefs',
  'peekSentLegs',
  'rowStandsForLegs',
]

export async function setupDevices() {
  for (const k of GLOBALS) saved[k] = globalThis[k]
  globalThis.platformMark = platformMark
  globalThis.platformMarksHtml = platformMarksHtml
  globalThis.ytMarkRef = () => null
  globalThis.currentTab = 't1'
  globalThis.platformBadgesEnabled = true
  globalThis.hostPlatform = 'twitch'
  // the tracker's own lookup, of whichever device is under test (hs-origins.js reads it as a bundle global)
  globalThis.peekSentRefs = (...a) => H.cur?.inp?.peekSentRefs(...a)
  globalThis.peekSentLegs = (...a) => H.cur?.inp?.peekSentLegs(...a) ?? 0
  globalThis.safeSendMessage = (m) => Promise.resolve(H.cur?.api(m) ?? { ok: true })
  globalThis.document = { getElementById: (id) => (id === 'hs-mc-messages' ? H.cur?.pane : null) }
  globalThis.isSelf = (m, p) => H.cur.isSelf(m, p)
  globalThis.scheduleMergedRender = () => {
    H.cur.renderAsked = true
  }
  const { _unkickEmotes, stripDupBypass } = new Function(
    `${STRIP_DUP}\nconst _unkickEmotes = (s) => String(s ?? '').replace(/\\[emote:\\d+:([^\\]]+)\\]/g, '$1')\nreturn { stripDupBypass, _unkickEmotes }`,
  )()
  globalThis._unkickEmotes = _unkickEmotes
  globalThis.stripDupBypass = stripDupBypass
  H.origins = await import('../../src/multichat/hs-origins.js')
  globalThis.hsOriginStamp = H.origins.hsOriginStamp
  H.merged = await import('../../src/multichat/merged-tab.js')
  globalThis.rowStandsForLegs = H.merged.rowStandsForLegs
  // the first row of a channel asks for its seed; ask now, with nothing to say, so no run is that one
  H.cur = { api: () => ({ data: { origins: [] } }), pane: { children: [] } }
  for (const p of ['twitch', 'kick', 'youtube'])
    H.origins.hsOriginStamp({ id: 'warm', platform: p, channel: 'room', originKey: 'room' })
  await new Promise((r) => setImmediate(r))
}
export function teardownDevices() {
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete globalThis[k]
    else globalThis[k] = saved[k]
  }
}

// ── the pane model ──────────────────────────────────────────────────────────
export const SELF = { twitch: ['devown'], kick: ['devown_k'], youtube: ['@devown_yt'] }
export const WHO = { twitch: 'devown', kick: 'devown_k', youtube: '@devown_yt' }
export const WHO_ELSE = { twitch: 'rando_t', kick: 'rando_k', youtube: '@rando_y' }
export const OFFSET = { twitch: 0, kick: 150, youtube: 800 }
export const TEXT = 'gm chat'

const makeInput = new Function(
  'scope',
  `with (scope) {
    const _onceGuardsInput = {}
    ${STRIP_DUP}
    ${ECHO_DEDUP}
    return { trackSentMessage, isSentEcho, retroFoldOwnEchoes, claimHydratedEcho, peekSentHost, peekSentId, peekOwnSentHost, peekSentRefs, peekSentLegs, entries: () => _recentSentMessages }
  }`,
)

export function device({ kind, host, names = SELF }) {
  // a device is a fresh page: the last run's still-waiting lines are not this one's (they live in the module, and a
  // fast run reached the next before the 450ms wait ran out, so an earlier run's leg held this run's legs)
  for (const { m } of H.origins.hsHeldRows()) H.origins.hsReleaseHeld(m)
  const self = kind !== 'viewer'
  const d = {
    kind,
    names,
    pane: { children: [] },
    bufs: { twitch: [], kick: [], youtube: [] },
    renderAsked: false,
    witnessed: [], // [platform, messageId, sendId] posted to the server
    legs: {},
    isSelf: (m, p) => {
      const plat = p || m.platform || 'twitch'
      return self && (names[plat === 'yt' ? 'youtube' : plat] || []).includes(String(m.user || '').toLowerCase())
    },
    api: (m) => {
      if (m.type === 'api_fetch' && m.method === 'POST') {
        d.witnessed.push([m.body.platform, m.body.message_id, m.body.send_id])
        return { ok: true }
      }
      if (m.type === 'api_fetch') {
        const plat = new URL(`http://x${m.path}`).searchParams.get('platform')
        return { data: { origins: d.serverOrigins.filter((o) => o.platform === plat) } }
      }
      return { ok: true }
    },
    serverOrigins: [],
  }
  d.inp = makeInput({
    chrome: { storage: { local: { set() {}, get: () => Promise.resolve({}) }, onChanged: {} } },
    cleanup: { addListener() {} },
    document: globalThis.document,
    hostPlatform: host || 'twitch',
    hsEntryMulti: H.origins.hsEntryMulti,
    stampSentHost: H.origins.stampSentHost,
    removeRow: (div) => div?.remove(),
    selfNamesFor: (p) => (self ? names[p] || [] : []),
    hsHeldRows: H.origins.hsHeldRows,
    hsReleaseHeld: H.origins.hsReleaseHeld,
    platformMark,
  })
  return d
}

// a mark span as the row has it: a logo's letters ride on data-mark
const fakeMark = (label, patch) => ({
  className: 'hs-mc-platform-badge',
  dataset: { mark: label },
  remove() {},
  insertAdjacentHTML: patch || (() => {}),
})

export function buildRow(d, m) {
  H.origins.hsOriginStamp(m)
  // the patch hsMarksSet makes: the first mark takes the new html (data-mark of each) and every old one goes
  const marksOf = (labels) =>
    labels.map((l, i) =>
      fakeMark(
        l,
        i
          ? undefined
          : (_pos, html) => {
              row.marks = marksOf([...html.matchAll(/data-mark="([^"]*)"/g)].map((x) => x[1]))
            },
      ),
    )
  const row = {
    _hsMsg: m,
    marks: marksOf(H.origins.hsRowMarks(m).map((k) => platformMark(k).label)),
    // the decision the row's marks come from, as the old tag letter: '[H]' = the line stands for 2+ chats or lives
    // only on heatsync (drawn as a logo per chat, or nothing: see `marks`), else its own chat's letter
    get badge() {
      const tag = H.origins.hsRowTag(m)
      return { textContent: tag === 'heatsync' ? '[H]' : platformMark(tag).label }
    },
    querySelectorAll: (sel) => (sel === '.hs-mc-platform-badge' ? row.marks : []),
    remove() {
      const i = d.pane.children.indexOf(row)
      if (i >= 0) d.pane.children.splice(i, 1)
    },
  }
  return row
}

// renderMessages for a merged tab: every buffer, what is not hidden, folded, diffed into the pane
export function render(d) {
  const all = [...d.bufs.twitch, ...d.bufs.kick, ...d.bufs.youtube].sort((a, b) => a.time - b.time)
  // a line waiting for its origin is not drawn (isMsgFiltered)
  const shown = all.filter((m) => !m.hidden && !H.origins.hsEchoHeld(m))
  const toRender = H.noFold
    ? shown
    : H.merged.foldSimulcastLegs(
        shown,
        all.filter((m) => m.hidden),
      )
  const keep = new Set(toRender)
  d.pane.children = d.pane.children.filter((r) => keep.has(r._hsMsg))
  // a row drawn before a leg folded into it is drawn again (renderMessages: legBadgesChanged), now wearing [H]
  for (const m of toRender) {
    if (!H.merged.legBadgesChanged(m)) continue
    const i = d.pane.children.findIndex((r) => r._hsMsg === m)
    if (i >= 0) d.pane.children[i] = buildRow(d, m)
  }
  for (const m of toRender) if (!d.pane.children.some((r) => r._hsMsg === m)) d.pane.children.push(buildRow(d, m))
}
// appendMessage for a merged tab: a line that may be another leg of one on screen waits for the render
export function append(d, m) {
  if (H.origins.hsEchoHeld(m)) return
  if (H.merged.mayBeSimulcastLeg(m, d.pane.children)) d.renderAsked = true
  else d.pane.children.push(buildRow(d, m))
}
export async function settle(d, seeded) {
  if (seeded) await new Promise((r) => setImmediate(r)) // a seed answers through a promise chain: let it finish
  for (let n = 0; d.renderAsked && n < 5; n++) {
    d.renderAsked = false
    render(d)
  }
}

const HANDLERS = {
  twitch: new Function('scope', `with (scope) { return (msg) => { ${TWITCH_OWN}\n return true } }`),
  kick: new Function('scope', `with (scope) { return (msg) => { ${KICK_OWN}\n return true } }`),
  youtube: new Function('scope', `with (scope) { return (ytMsg, msg = {}) => { ${YT_OWN}\n return true } }`),
}

export function wire(d) {
  const i = d.inp
  const scope = {
    isSentEcho: i.isSentEcho,
    peekOwnSentHost: i.peekOwnSentHost,
    stampSentHost: H.origins.stampSentHost,
    peekSentHost: i.peekSentHost,
    peekSentId: i.peekSentId,
    isSelf: d.isSelf,
    hsWitnessOwnEcho: H.origins.hsWitnessOwnEcho,
    hsHoldOwnEcho: H.origins.hsHoldOwnEcho,
    isMultiPlatformTab: () => true,
    currentTab: 'live',
    hsOriginNote: H.origins.hsOriginNote,
    hsOriginRepaint: H.origins.hsOriginRepaint,
    restoreOwnReplyBar() {},
    claimYtSendingRow() {},
    authState: { nick: d.kind === 'viewer' ? '' : d.names.twitch[0] },
    currentUsername: d.kind === 'viewer' ? '' : d.names.twitch[0],
  }
  d.ingest = {
    twitch: HANDLERS.twitch(scope),
    kick: HANDLERS.kick(scope),
    youtube: HANDLERS.youtube(scope),
  }
}

export function msgFor(plat, id, user, text, dt, base) {
  const m = { id, user, text, time: base + dt, channel: 'room' }
  if (plat !== 'twitch') m.platform = plat
  if (plat === 'youtube') m.originKey = 'room'
  return m
}
