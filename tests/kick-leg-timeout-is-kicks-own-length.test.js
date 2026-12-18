import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { timeoutSecFor } from '../src/multichat/slash-registry.js'
import { t } from './en-t.js'

// One command on a merged twitch+kick tab, "/timeout bob 14d" or a typed "20s": twitch takes its two weeks, but
// kick takes whole minutes from one minute to a week. The kick leg is clamped where it is dispatched (so the toolbar,
// the card and the row menu get it too), the row it leaves shows the length kick really got, and the line says
// so when that is not what was asked (kick's own refusal in kick-mod-wire stays as the last guard).
const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const SRC = read('src', 'multichat', 'mod-toolbar.js')

function carve(name, isAsync) {
  const start = SRC.indexOf(`${isAsync ? 'async ' : ''}function ${name}(`)
  let depth = 0
  for (let i = SRC.indexOf('{', SRC.indexOf(') {', start)); i < SRC.length; i++) {
    if (SRC[i] === '{') depth++
    else if (SRC[i] === '}' && --depth === 0) return SRC.slice(start, i + 1)
  }
  throw new Error(`carve ${name}`)
}

function rig() {
  const kickMsgs = []
  const twitchCalls = []
  const notices = []
  const g = {
    t,
    timeoutSecFor,
    modConfirmBan: false,
    modBanReasons: '',
    hsConfirm: async () => ({ ok: true }),
    _resolveModTargets: () => ({ twitchName: 'chan', kickSlug: 'chan' }),
    timeoutTwitchUser: async (...a) => (twitchCalls.push(a), { ok: true }),
    banTwitchUser: async () => ({ ok: true }),
    unbanTwitchUser: async () => ({ ok: true }),
    deleteTwitchMessage: async () => ({ ok: true }),
    safeSendMessage: async (m) => (kickMsgs.push(m), { ok: true }),
    _injectTwitchModNotice: (n) => notices.push(['twitch', n]),
    _injectKickModNotice: (n) => notices.push(['kick', n]),
    _injectYoutubeModNotice: () => {},
  }
  const run = new Function(...Object.keys(g), `${carve('dispatchModAction', true)}\nreturn dispatchModAction`)(
    ...Object.values(g),
  )
  return { run, kickMsgs, twitchCalls, notices }
}
const go = (r, durationSec, extra = {}) =>
  r.run({ channel: 'chan', platform: 'twitch', action: 'timeout', target: 'bob', durationSec, fanout: true, ...extra })

describe('the kick leg of a timeout', () => {
  test('14 days on a merged tab: twitch keeps its two weeks, kick gets its week, and the row says 7 days', async () => {
    const r = rig()
    const res = await go(r, 1209600)
    expect(r.twitchCalls[0][2]).toBe(1209600)
    expect(r.kickMsgs[0].durationMin).toBe(10080)
    expect(r.notices.find((n) => n[0] === 'kick')[1].durationSec).toBe(604800)
    expect(r.notices.find((n) => n[0] === 'twitch')[1].durationSec).toBe(1209600)
    expect(res.kickSec).toBe(604800)
  })

  test('20 seconds on a merged tab: kick gets its one minute, and the row says 60 seconds, not 20', async () => {
    const r = rig()
    const res = await go(r, 20)
    expect(r.twitchCalls[0][2]).toBe(20)
    expect(r.kickMsgs[0].durationMin).toBe(1)
    expect(r.notices.find((n) => n[0] === 'kick')[1].durationSec).toBe(60)
    expect(res.kickSec).toBe(60)
  })

  test('a length kick takes as asked is left alone', async () => {
    const r = rig()
    const res = await go(r, 600)
    expect(r.kickMsgs[0].durationMin).toBe(10)
    expect(r.notices.find((n) => n[0] === 'kick')[1].durationSec).toBe(600)
    expect(res.kickSec).toBe(600)
  })

  test('a kick-only tab clamps the same way, and a ban carries no length', async () => {
    const k = rig()
    await k.run({ channel: 'chan', platform: 'kick', action: 'timeout', target: 'bob', durationSec: 5, fanout: false })
    expect(k.kickMsgs[0].durationMin).toBe(1)
    const b = rig()
    const res = await b.run({ channel: 'chan', platform: 'twitch', action: 'ban', target: 'bob', fanout: true })
    expect(b.kickMsgs[0].durationMin).toBe(0)
    expect(res.kickSec ?? 0).toBe(0)
  })
})

describe('the result toast', () => {
  const toast = (r, label = 'timed out 1209600s') => {
    const shown = []
    const g = {
      t,
      showToast: (m, kind) => shown.push([m, kind]),
      youtubeModErrorMessage: (e) => e,
      kickLenWords: undefined,
    }
    const src = `${carve('kickLenWords', false)}\n${carve('showModResultToast', false)}\nreturn showModResultToast`
    new Function(...Object.keys(g).filter((k) => k !== 'kickLenWords'), src)(
      ...Object.entries(g)
        .filter(([k]) => k !== 'kickLenWords')
        .map(([, v]) => v),
    )(label, 'bob', r)
    return shown[0]
  }
  const ok = { ok: true }

  test('says the length kick got when it is not the one asked', () => {
    expect(toast({ tResp: ok, kResp: ok, kickSec: 604800, sec: 1209600 })).toEqual([
      "timed out 1209600s bob (twitch+kick) · 7d on kick (kick's limit)",
      'success',
    ])
    expect(toast({ tResp: ok, kResp: ok, kickSec: 60, sec: 20 })[0]).toContain('1m on kick')
    expect(toast({ kResp: ok, kickSec: 60, sec: 20 })[0]).toContain('1m on kick')
  })

  test('says nothing more when kick got what was asked, or there was no kick leg', () => {
    expect(toast({ tResp: ok, kResp: ok, kickSec: 600, sec: 600 })[0]).toBe('timed out 1209600s bob (twitch+kick)')
    expect(toast({ tResp: ok, kickSec: 0, sec: 600 })[0]).not.toContain("kick's limit")
  })
})

test('the line is in every language', () => {
  const dir = join(ROOT, 'src', '_locales')
  for (const code of readdirSync(dir)) {
    const m = JSON.parse(read('src', '_locales', code, 'messages.json')).mc_modtoolbar_kick_limit
    expect(m?.message, code).toContain('$LEN$')
    expect(m.placeholders.len.content, code).toBe('$1')
  }
})
