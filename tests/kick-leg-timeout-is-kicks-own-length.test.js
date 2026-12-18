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
const module_ = read('src', 'multichat', 'mod-toolbar.js')

const LOG = read('src', 'multichat', 'mod-log.js')

function carve(name, isAsync, SRC = module_) {
  const start = SRC.indexOf(`${isAsync ? 'async ' : ''}function ${name}(`)
  let depth = 0
  for (let i = SRC.indexOf('{', SRC.indexOf(') {', start)); i < SRC.length; i++) {
    if (SRC[i] === '{') depth++
    else if (SRC[i] === '}' && --depth === 0) return SRC.slice(start, i + 1)
  }
  throw new Error(`carve ${name}`)
}

function rig({ kickOnly = false, twitchOnly = false } = {}) {
  const kickMsgs = []
  const twitchCalls = []
  const notices = []
  const g = {
    t,
    timeoutSecFor,
    modConfirmBan: false,
    modBanReasons: '',
    hsConfirm: async () => ({ ok: true }),
    _resolveModTargets: () => ({ twitchName: kickOnly ? null : 'chan', kickSlug: twitchOnly ? null : 'chan' }),
    timeoutTwitchUser: async (...a) => {
      twitchCalls.push(a)
      return { ok: true }
    },
    banTwitchUser: async () => ({ ok: true }),
    unbanTwitchUser: async () => ({ ok: true }),
    deleteTwitchMessage: async () => ({ ok: true }),
    safeSendMessage: async (m) => {
      kickMsgs.push(m)
      return { ok: true }
    },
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

const toast = (r, label = 'timed out 14d') => {
  const shown = []
  const g = {
    t,
    showToast: (m, kind) => shown.push([m, kind]),
    youtubeModErrorMessage: (e) => e,
  }
  const src = `${carve('modLenWords', false, LOG)}\n${carve('showModResultToast', false)}\nreturn showModResultToast`
  new Function(...Object.keys(g), src)(...Object.values(g))(label, 'bob', r)
  return shown[0]
}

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
  const ok = { ok: true }

  test('says the length kick got when it is not the one asked', () => {
    expect(toast({ tResp: ok, kResp: ok, kickSec: 604800, sec: 1209600 })).toEqual([
      "timed out 14d bob (twitch+kick) · 7d on kick (kick's limit)",
      'success',
    ])
    expect(toast({ tResp: ok, kResp: ok, kickSec: 60, sec: 20 })[0]).toContain('1m on kick')
    expect(toast({ kResp: ok, kickSec: 60, sec: 20 })[0]).toContain('1m on kick')
  })

  test('says nothing more when kick got what was asked, or there was no kick leg', () => {
    expect(toast({ tResp: ok, kResp: ok, kickSec: 600, sec: 600 })[0]).toBe('timed out 14d bob (twitch+kick)')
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

// the slash path: what is typed goes to the dispatch as typed, and the leg clamp is the one place that shortens
const INPUT = read('src', 'multichat', 'input.js')
const slashSec = (kickOnly, typed) => {
  const expr = INPUT.match(/const sec = (_kickModSlug && !_twitchModName \? [^\n]+)\n/)[1]
  return new Function('_kickModSlug', '_twitchModName', 'a', 'timeoutSecFor', `return ${expr}`)(
    'chan',
    kickOnly ? '' : 'chan',
    { sec: typed },
    timeoutSecFor,
  )
}

describe('/timeout typed on a kick-only tab', () => {
  test("14d reaches the dispatch as 14d, kick gets 7d, and the line says kick's limit", async () => {
    const r = rig({ kickOnly: true })
    const sec = slashSec(true, 1209600)
    expect(sec).toBe(1209600)
    const res = await r.run({
      channel: 'chan',
      platform: 'kick',
      action: 'timeout',
      target: 'bob',
      durationSec: sec,
      fanout: true,
    })
    expect(r.kickMsgs[0].durationMin).toBe(10080)
    expect(r.twitchCalls).toHaveLength(0)
    const [line, kind] = toast(res, `timed out ${'14d'}`)
    expect(kind).toBe('success')
    expect(line).toBe("timed out 14d bob · 7d on kick (kick's limit)")
  })
  test('20s: kick gets its one minute and the line says 1m on kick', async () => {
    const r = rig({ kickOnly: true })
    const res = await r.run({
      channel: 'chan',
      platform: 'kick',
      action: 'timeout',
      target: 'bob',
      durationSec: slashSec(true, 20),
      fanout: true,
    })
    expect(r.kickMsgs[0].durationMin).toBe(1)
    expect(toast(res, 'timed out 20s')[0]).toContain('1m on kick')
  })
  test('a length kick takes is said once, no note', async () => {
    const r = rig({ kickOnly: true })
    const res = await r.run({
      channel: 'chan',
      platform: 'kick',
      action: 'timeout',
      target: 'bob',
      durationSec: slashSec(true, 600),
      fanout: true,
    })
    expect(toast(res, 'timed out 10m')[0]).toBe('timed out 10m bob')
  })
})

describe('the other tabs keep their way', () => {
  test("a merged tab still clamps to twitch's two weeks before the dispatch", () => {
    expect(slashSec(false, 1209600)).toBe(1209600)
    expect(slashSec(false, 2592000)).toBe(1209600)
  })
  test('a twitch-only tab: 14d is 14d, no kick leg, no note', async () => {
    const r = rig({ twitchOnly: true })
    const res = await r.run({
      channel: 'chan',
      platform: 'twitch',
      action: 'timeout',
      target: 'bob',
      durationSec: slashSec(false, 1209600),
      fanout: true,
    })
    expect(r.twitchCalls[0][2]).toBe(1209600)
    expect(r.kickMsgs).toHaveLength(0)
    expect(toast(res, 'timed out 14d')[0]).toBe('timed out 14d bob')
  })
})

describe('a timeout is never told in raw seconds', () => {
  test('every place that reports one passes a length word, and every language takes it as $LEN$', () => {
    for (const f of [
      'multichat/input.js',
      'multichat/mod-toolbar.js',
      'multichat/profile-card.js',
      'multichat/irc.js',
      'multichat/main.js',
      'background/10-kick-yt.js',
    ]) {
      const src = read('src', ...f.split('/'))
      for (const m of src.matchAll(/mc_mod_label_timed_out', \[([^\]]*)\]/g)) expect(m[1], f).toMatch(/LenWords\(/)
    }
    const dir = join(ROOT, 'src', '_locales')
    for (const code of readdirSync(dir)) {
      const m = JSON.parse(read('src', '_locales', code, 'messages.json')).mc_mod_label_timed_out
      expect(m.message, code).toContain('$LEN$')
      expect(m.message, code).not.toContain('$SEC$')
      expect(m.placeholders.len.content, code).toBe('$1')
    }
  })
  test('the helper tells 604800 as 7d, 600 as 10m, 20 as 20s, 90 as 90s', () => {
    const f = new Function('t', `${carve('modLenWords', false, LOG)}\nreturn modLenWords`)(t)
    expect([604800, 7200, 600, 20, 90].map((n) => f(n))).toEqual(['7d', '2h', '10m', '20s', '90s'])
  })
})
