import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * mention-rules.js — the settings editor for server-side mention rules. The
 * shipped source runs with stubbed globals: the form→body mapping (every field,
 * bounds mirroring server/routes/mention-rules.ts), the list/hits markup and
 * the request each action sends.
 */
const ROOT = join(import.meta.dir, '..')
const SRC = readFileSync(join(ROOT, 'src', 'multichat', 'mention-rules.js'), 'utf8')

function load({ auth = true, replies = () => ({ ok: true, data: {} }), channels = [], tab = 'a', t = (k) => k } = {}) {
  const calls = []
  const renders = []
  const toasts = []
  const g = {
    hsAuthToken: auth,
    apiFetch: async (path, opts = {}) => {
      calls.push({ path, method: opts.method || 'GET', body: opts.body })
      return replies(path, opts)
    },
    renderSettingsTab: () => renders.push(1),
    showToast: (m, k) => toasts.push([m, k]),
    t,
    escapeHtml: (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`),
    formatRelativeTime: () => '5m',
    hsXButtonHtml: (_c, _l, attrs) => `<button ${attrs}>x</button>`,
    FR_BTN: 'b',
    FR_SEL: 's',
    FR_INPUT: 'i',
    _setCollapsed: new Set(),
    config: { channels },
    currentTab: tab,
    currentTabRef: null,
    document: { querySelector: () => null },
  }
  const api = new Function(
    ...Object.keys(g),
    `${SRC}\nreturn { mrState, mrDraftToBody, mrRuleToDraft, mrBlankDraft, mrParseChannels, mrHitsHtml, mrHitUrl, mrRuleRowHtml, mrFormHtml, mrGroupHtml, mrSave, mrTest, mrPreview, mrHandleAction, mrLoad }`,
  )(...Object.values(g))
  return { ...api, calls, renders, toasts, g }
}

const base = () => ({
  rule_type: 'word',
  pattern: 'heatsync',
  channels: '',
  platforms: [],
  case_sensitive: false,
  notify_via: ['web'],
  cooldown_seconds: '',
})

describe('form → body', () => {
  test('every field maps; blanks become null so an edit can clear them', () => {
    const { mrDraftToBody } = load()
    const r = mrDraftToBody({
      rule_type: 'phrase',
      pattern: '  hello there ',
      channels: '#Chan, other, chan',
      platforms: ['twitch', 'kick', 'bogus'],
      case_sensitive: true,
      notify_via: ['web', 'push'],
      cooldown_seconds: '30',
    })
    expect(r).toEqual({
      ok: true,
      body: {
        rule_type: 'phrase',
        pattern: 'hello there',
        channels: ['chan', 'other'],
        platforms: ['twitch', 'kick'],
        case_sensitive: true,
        notify_via: ['web', 'push'],
        cooldown_seconds: 30,
      },
    })
    expect(mrDraftToBody(base()).body).toEqual({
      rule_type: 'word',
      pattern: 'heatsync',
      channels: null,
      platforms: null,
      case_sensitive: false,
      notify_via: ['web'],
    })
  })
  test('pattern bounds: 1..200', () => {
    const { mrDraftToBody } = load()
    expect(mrDraftToBody({ ...base(), pattern: '   ' }).error).toBe('mc_mr_err_pattern')
    expect(mrDraftToBody({ ...base(), pattern: 'a'.repeat(201) }).error).toBe('mc_mr_err_pattern')
    expect(mrDraftToBody({ ...base(), pattern: 'a'.repeat(200) }).ok).toBe(true)
  })
  test('cooldown bounds 5..3600, integers only', () => {
    const { mrDraftToBody } = load()
    for (const bad of ['4', '3601', '5.5', 'abc'])
      expect(mrDraftToBody({ ...base(), cooldown_seconds: bad }).error).toBe('mc_mr_err_cooldown')
    for (const good of ['5', '3600']) expect(mrDraftToBody({ ...base(), cooldown_seconds: good }).ok).toBe(true)
  })
  test('notify_via needs at least one valid value', () => {
    const { mrDraftToBody } = load()
    expect(mrDraftToBody({ ...base(), notify_via: [] }).error).toBe('mc_mr_err_notify')
    expect(mrDraftToBody({ ...base(), notify_via: ['sms'] }).error).toBe('mc_mr_err_notify')
  })
  test('channels: ≤50 each ≤60 chars', () => {
    const { mrDraftToBody } = load()
    const many = Array.from({ length: 51 }, (_, i) => `c${i}`).join(',')
    expect(mrDraftToBody({ ...base(), channels: many }).error).toBe('mc_mr_err_channels')
    expect(mrDraftToBody({ ...base(), channels: 'x'.repeat(61) }).error).toBe('mc_mr_err_channels')
  })
  test('a regex rule must compile; word rules are never compiled', () => {
    const { mrDraftToBody } = load()
    const bad = mrDraftToBody({ ...base(), rule_type: 'regex', pattern: '(' })
    expect(bad.error).toBe('mc_mr_err_regex')
    // the engine's own sentence, the one the server would say
    expect(bad.say).toBe('a ( is never closed: add the ) or write \\( for the symbol')
    expect(mrDraftToBody({ ...base(), rule_type: 'regex', pattern: '(a)\\1' }).say).toBeTruthy()
    expect(mrDraftToBody({ ...base(), rule_type: 'regex', pattern: 'a+b' }).ok).toBe(true)
    expect(mrDraftToBody({ ...base(), rule_type: 'word', pattern: '(' }).ok).toBe(true)
  })
  test('rule → draft round-trips through the body', () => {
    const { mrRuleToDraft, mrDraftToBody } = load()
    const rule = {
      rule_type: 'regex',
      pattern: 'a+',
      channels: ['x', 'y'],
      platforms: ['youtube'],
      case_sensitive: true,
      notify_via: ['push'],
      cooldown_seconds: 60,
    }
    expect(mrDraftToBody(mrRuleToDraft(rule)).body).toEqual(rule)
  })
})

describe('markup', () => {
  test('hit rows link to the exact message on the site and escape the snippet', () => {
    const { mrHitsHtml, mrHitUrl } = load()
    const h = {
      platform: 'twitch',
      channel: 'chan',
      message_id: 'abc',
      matched_at: '2026-10-03T12:00:00Z',
      username: 'u',
      snippet: '<img src=x>',
    }
    expect(mrHitUrl(h)).toBe('https://heatsync.org/search/logs/twitch/chan/2026-10-03?m=abc')
    const html = mrHitsHtml([h])
    expect(html).toContain('href="https://heatsync.org/search/logs/twitch/chan/2026-10-03?m=abc"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).not.toContain('<img')
    expect(mrHitsHtml([])).toContain('mc_mr_hits_none')
  })
  test('rule rows show state, scope, dormant, and escape the pattern', () => {
    const { mrRuleRowHtml } = load()
    const html = mrRuleRowHtml({
      id: 7,
      enabled: true,
      dormant: true,
      rule_type: 'word',
      pattern: '<b>',
      channels: ['c'],
      platforms: ['kick'],
    })
    expect(html).toContain('hs-mc-toggle-pill active')
    expect(html).toContain('#c K')
    expect(html).toContain('mc_mr_dormant')
    expect(html).not.toContain('<b>')
    expect(html).toContain('data-mr-id="7"')
  })
  test('the form offers the current tab’s channels as chips', () => {
    const e = load({ channels: [{ id: 'a', twitch: 'Foo', kick: 'bar' }], tab: 'a' })
    const html = e.mrFormHtml(e.mrBlankDraft(), false)
    expect(html).toContain('data-mr-chan="foo"')
    expect(html).toContain('data-mr-chan="bar"')
  })
  test('signed out: the sign-in line and no form, no request', () => {
    const e = load({ auth: false })
    const html = e.mrGroupHtml()
    expect(html).toContain('mc_mr_signin')
    expect(html).not.toContain('data-mr-field')
    expect(e.calls.length).toBe(0)
  })
})

describe('review fixes', () => {
  test('a hit with a bad date is listed without a link instead of throwing', () => {
    const { mrHitsHtml, mrHitUrl } = load()
    const h = { platform: 'twitch', channel: 'c', matched_at: 'garbage', username: 'u', snippet: 'hi' }
    expect(mrHitUrl(h)).toBe('')
    const html = mrHitsHtml([h, { ...h, matched_at: '2026-10-03T00:00:00Z' }])
    expect(html.match(/<a /g)?.length).toBe(1)
    expect(html).toContain('hi')
  })
  test('a failed load keeps it unloaded: 401 shows sign-in, other errors their text, retry after the wait', async () => {
    let status = 401
    const e = load({ replies: () => ({ ok: false, status, error: 'boom' }) })
    await e.mrLoad()
    expect(e.mrState.loaded).toBe(false)
    expect(e.mrGroupHtml()).toContain('mc_mr_signin')
    expect(e.mrGroupHtml()).not.toContain('mc_mr_none')
    status = 500
    await e.mrLoad()
    expect(e.mrGroupHtml()).toContain('boom')
    const calls = e.calls.length
    e.mrGroupHtml()
    expect(e.calls.length).toBe(calls) // inside the retry window: no request storm
    e.mrState.failedAt = Date.now() - 20000
    e.mrGroupHtml()
    await Promise.resolve()
    expect(e.calls.length).toBeGreaterThan(calls)
  })
  test('toggle keeps what was typed in the add form', async () => {
    const e = load({ replies: () => ({ ok: true, data: { rules: [] } }) })
    e.mrState.rules = [{ id: 3, enabled: true }]
    const form = {
      querySelector: (s) =>
        ({
          type: { value: 'regex' },
          pattern: { value: 'half typed' },
          channels: { value: '' },
          cs: { checked: false },
          cd: { value: '' },
          testmsg: { value: '' },
        })[s.match(/"(.+)"/)[1]],
      querySelectorAll: () => [],
    }
    await e.mrHandleAction({ dataset: { mrAction: 'toggle', mrId: '3' }, closest: () => form })
    expect(e.mrState.draft.pattern).toBe('half typed')
  })
})

describe('actions', () => {
  test('load fetches rules and the last 25 hits', async () => {
    const e = load({
      replies: (p) =>
        p.includes('hits')
          ? { ok: true, data: { hits: [{ id: 1 }] } }
          : { ok: true, data: { rules: [{ id: 1 }], limit: 5 } },
    })
    await e.mrLoad()
    expect(e.calls.map((c) => c.path).sort()).toEqual(['/api/mention-rules', '/api/mention-rules/hits?limit=25'])
    expect([e.mrState.rules.length, e.mrState.hits.length, e.mrState.limit]).toEqual([1, 1, 5])
  })
  test('save POSTs a new rule, PUTs an edit', async () => {
    const e = load()
    const form = { querySelector: () => null, querySelectorAll: () => [] }
    e.mrState.draft = { ...base(), pattern: '' }
    // an invalid form never reaches the network
    await e.mrSave(null)
    expect(e.calls.length).toBe(0)
    expect(e.mrState.error).toBe('mc_mr_err_pattern')
    e.mrState.error = ''
    e.mrState.draft = base()
    const d = base()
    const stub = {
      querySelector: (s) =>
        ({
          type: { value: 'word' },
          pattern: { value: d.pattern },
          channels: { value: '' },
          cs: { checked: false },
          cd: { value: '' },
          testmsg: { value: '' },
        })[s.match(/"(.+)"/)[1]],
      querySelectorAll: (s) => (s.includes('"via"') ? [{ checked: true, value: 'web' }] : []),
    }
    await e.mrSave(stub)
    expect(e.calls[0]).toMatchObject({ path: '/api/mention-rules', method: 'POST' })
    e.mrState.editId = 9
    await e.mrSave(stub)
    expect(e.calls.find((c) => c.method === 'PUT').path).toBe('/api/mention-rules/9')
    void form
  })
  test('a server refusal (cap reached) surfaces its own text and keeps the draft', async () => {
    const e = load({ replies: () => ({ ok: false, status: 403, error: 'free accounts run 5 alerts' }) })
    const stub = {
      querySelector: (s) =>
        ({
          type: { value: 'word' },
          pattern: { value: 'x' },
          channels: { value: '' },
          cs: { checked: false },
          cd: { value: '' },
          testmsg: { value: '' },
        })[s.match(/"(.+)"/)[1]],
      querySelectorAll: (s) => (s.includes('"via"') ? [{ checked: true, value: 'web' }] : []),
    }
    await e.mrSave(stub)
    expect(e.mrState.error).toBe('free accounts run 5 alerts')
    expect(e.mrState.draft.pattern).toBe('x')
  })
  test('toggle PUTs enabled, delete DELETEs, test posts the unsaved rule + message', async () => {
    const e = load({
      replies: (p) => (p.endsWith('/test') ? { ok: true, data: { matched: true } } : { ok: true, data: { rules: [] } }),
    })
    e.mrState.rules = [{ id: 3, enabled: true }]
    await e.mrHandleAction({ dataset: { mrAction: 'toggle', mrId: '3' }, closest: () => null })
    expect(e.calls[0]).toEqual({ path: '/api/mention-rules/3', method: 'PUT', body: { enabled: false } })
    e.mrState.rules = [{ id: 3, enabled: true }]
    await e.mrHandleAction({ dataset: { mrAction: 'delete', mrId: '3' }, closest: () => null })
    expect(e.calls.find((c) => c.method === 'DELETE').path).toBe('/api/mention-rules/3')
    e.mrState.testMsg = 'hello'
    const stub = {
      querySelector: (s) =>
        ({
          type: { value: 'word' },
          pattern: { value: 'hel' },
          channels: { value: '' },
          cs: { checked: true },
          cd: { value: '' },
          testmsg: { value: 'hello' },
        })[s.match(/"(.+)"/)[1]],
      querySelectorAll: () => [{ checked: true, value: 'web' }],
    }
    await e.mrTest(stub)
    const tc = e.calls.find((c) => c.path === '/api/mention-rules/test')
    expect(tc.body).toEqual({ message: 'hello', rule_type: 'word', pattern: 'hel', case_sensitive: true })
    expect(e.mrState.testResult).toBe(true)
  })
})

// The site's alert form shows what a word would have caught in the last 24h before you
// arm it (client/settings/sections/alerts.js, POST /api/mention-rules/preview). Same
// endpoint, same wording, same rule: nothing fires until the user asks.
describe('24h preview', () => {
  const formOf = (over = {}) => {
    const v = { type: 'word', pattern: 'pog', channels: '', cs: false, cd: '', testmsg: '', ...over }
    return {
      querySelector: (s) => {
        const k = s.match(/"(.+)"/)[1]
        return k in v ? (k === 'cs' ? { checked: v.cs } : { value: v[k] }) : null
      },
      querySelectorAll: (s) => (s.includes('"via"') ? [{ checked: true, value: 'web' }] : []),
    }
  }
  const sample = (o = {}) => ({
    platform: 'twitch',
    channel: 'chan',
    username: 'u',
    display_name: 'U',
    message: 'pog <b>',
    ...o,
  })
  const ok = (over = {}) => ({ ok: true, data: { hits: 3, samples: [sample()], hours: 24, exact: true, ...over } })
  const tt = (k, a = []) => `${k}${a.length ? `|${a.join(',')}` : ''}`

  test('the form has a preview button, and a keystroke fires nothing', () => {
    const e = load()
    const html = e.mrFormHtml(e.mrBlankDraft(), false)
    expect(html).toContain('data-mr-action="preview"')
    expect(html).toContain('mc_mr_preview')
    expect(e.calls.length).toBe(0)
  })
  test('preview posts the rule to the site endpoint and nothing else', async () => {
    const e = load({ replies: () => ok() })
    await e.mrPreview(formOf({ type: 'phrase', pattern: ' pog champ ', channels: '#Chan', cs: true }))
    expect(e.calls).toEqual([
      {
        path: '/api/mention-rules/preview',
        method: 'POST',
        body: { rule_type: 'phrase', pattern: 'pog champ', channels: ['chan'], platforms: null, case_sensitive: true },
      },
    ])
  })
  test('it asks for the same window the site does: no notify or cooldown fields ride along', async () => {
    const e = load({ replies: () => ok() })
    await e.mrPreview(formOf({ cd: '30' }))
    expect(Object.keys(e.calls[0].body).sort()).toEqual([
      'case_sensitive',
      'channels',
      'pattern',
      'platforms',
      'rule_type',
    ])
  })
  test('hits and samples render with the site wording, escaped', async () => {
    const e = load({ t: tt, replies: () => ok() })
    await e.mrPreview(formOf())
    const html = e.mrFormHtml(e.mrState.draft, false)
    expect(html).toContain('mc_mr_preview_hits_many|3,24')
    expect(html).toContain('[T] #chan')
    expect(html).toContain('U')
    expect(html).toContain('pog &#60;b&#62;')
    expect(html).not.toContain('<b>')
  })
  test('one hit, none, and "at least" each use their own sentence', async () => {
    const cases = [
      [{ hits: 1, exact: true }, 'mc_mr_preview_hits_one|1,24'],
      [{ hits: 1, exact: false }, 'mc_mr_preview_atleast_one|1,24'],
      [{ hits: 40, exact: false }, 'mc_mr_preview_atleast_many|40,24'],
      [{ hits: 0, samples: [], exact: true }, 'mc_mr_preview_none|24'],
    ]
    for (const [data, want] of cases) {
      const e = load({ t: tt, replies: () => ok(data) })
      await e.mrPreview(formOf())
      expect(e.mrFormHtml(e.mrState.draft, false)).toContain(want)
    }
  })
  test('a long sample line is cut at 140 like the site', async () => {
    const e = load({ replies: () => ok({ samples: [sample({ message: `${'a'.repeat(140)}ZZZ` })] }) })
    await e.mrPreview(formOf())
    const html = e.mrFormHtml(e.mrState.draft, false)
    expect(html).toContain('a'.repeat(140))
    expect(html).not.toContain('ZZZ')
  })
  test('while it is searching: the status line shows and a second click sends nothing', async () => {
    let release
    const gate = new Promise((r) => (release = r))
    const e = load({
      t: tt,
      replies: async () => {
        await gate
        return ok()
      },
    })
    const first = e.mrPreview(formOf())
    expect(e.mrFormHtml(e.mrState.draft, false)).toContain('mc_mr_preview_busy')
    await e.mrPreview(formOf())
    expect(e.calls.length).toBe(1)
    release()
    await first
    expect(e.mrFormHtml(e.mrState.draft, false)).not.toContain('mc_mr_preview_busy')
  })
  test('an invalid draft never reaches the network and says why', async () => {
    const e = load()
    await e.mrPreview(formOf({ pattern: '   ' }))
    expect(e.mrState.error).toBe('mc_mr_err_pattern')
    await e.mrPreview(formOf({ type: 'regex', pattern: '(' }))
    expect(e.mrState.error).toBe('a ( is never closed: add the ) or write \\( for the symbol')
    expect(e.calls.length).toBe(0)
  })
  test('preview does not need a notify channel ticked', async () => {
    const e = load({ replies: () => ok() })
    const f = formOf()
    f.querySelectorAll = () => []
    await e.mrPreview(f)
    expect(e.calls.length).toBe(1)
  })
  test('signed out: no request, like the site (which shows its login line instead of the form)', async () => {
    const e = load({ auth: false })
    await e.mrPreview(formOf())
    expect(e.calls.length).toBe(0)
  })
  test('a failure is one plain inline line and never blocks saving the rule', async () => {
    const e = load({
      t: tt,
      replies: (p) =>
        p.endsWith('/preview') ? { ok: false, status: 500, error: '500' } : { ok: true, data: { rules: [] } },
    })
    await e.mrPreview(formOf())
    const html = e.mrFormHtml(e.mrState.draft, false)
    expect(html).toContain('mc_mr_preview_failed')
    expect(html).not.toContain('>500<')
    expect(html).toContain('data-mr-action="save"')
    expect(html).not.toMatch(/data-mr-action="save"[^>]*disabled/)
    await e.mrSave(formOf())
    expect(e.calls.some((c) => c.path === '/api/mention-rules' && c.method === 'POST')).toBe(true)
  })
  test('a rate limit reads as the same plain failure, not a bare status', async () => {
    const e = load({ t: tt, replies: () => ({ ok: false, status: 429, error: 'too many requests, slow down' }) })
    await e.mrPreview(formOf())
    expect(e.mrFormHtml(e.mrState.draft, false)).toContain('mc_mr_preview_failed')
    expect(e.mrFormHtml(e.mrState.draft, false)).not.toContain('slow down')
  })
  test('the server’s own words show when it gave some (a regex it refused)', async () => {
    const e = load({ replies: () => ({ ok: false, status: 400, error: 'invalid regex: nope' }) })
    await e.mrPreview(formOf())
    expect(e.mrFormHtml(e.mrState.draft, false)).toContain('invalid regex: nope')
  })
  test('a lapsed session asks to sign in', async () => {
    const e = load({ t: tt, replies: () => ({ ok: false, status: 401, error: '401' }) })
    await e.mrPreview(formOf())
    expect(e.mrFormHtml(e.mrState.draft, false)).toContain('mc_social_login_first')
  })
  test('the result is dropped when the rule on screen is no longer the one previewed', async () => {
    const e = load({ t: tt, replies: () => ok() })
    await e.mrPreview(formOf())
    expect(e.mrFormHtml(e.mrState.draft, false)).toContain('mc_mr_preview_hits_many')
    const f = formOf({ pattern: 'kappa' })
    await e.mrTest(f)
    expect(e.mrFormHtml(e.mrState.draft, false)).not.toContain('mc_mr_preview_hits_many')
  })
  test('saving the rule clears the preview, as the site does after arming', async () => {
    const e = load({ t: tt, replies: () => ok() })
    await e.mrPreview(formOf())
    await e.mrSave(formOf())
    expect(e.mrFormHtml(e.mrBlankDraft(), false)).not.toContain('mc_mr_preview_hits_many')
  })
  test('a click on the preview button runs it through the settings dispatcher', async () => {
    const e = load({ replies: () => ok() })
    await e.mrHandleAction({ dataset: { mrAction: 'preview' }, closest: () => formOf() })
    expect(e.calls[0].path).toBe('/api/mention-rules/preview')
  })
})

describe('wiring', () => {
  test('bundled after settings-ui, dispatched from its click handler, shown in the notifs pane', () => {
    const build = readFileSync(join(ROOT, 'build.js'), 'utf8')
    expect(build.indexOf("'mention-rules.js'")).toBeGreaterThan(build.indexOf("'settings-ui.js'"))
    const ui = readFileSync(join(ROOT, 'src', 'multichat', 'settings-ui.js'), 'utf8')
    expect(ui).toContain('mrHandleAction(mrEl)')
    expect(ui).toContain("cat === 'notifs'")
  })
  test('enter in the pattern box previews, like the site', () => {
    const ui = readFileSync(join(ROOT, 'src', 'multichat', 'settings-ui.js'), 'utf8')
    expect(ui).toMatch(/mrField === 'pattern'[\s\S]{0,200}mrPreview\(/)
  })
})
