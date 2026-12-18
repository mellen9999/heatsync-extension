/**
 * Streamer mode in the panel (src/multichat/streamer.js): "my browser is on stream, nothing private
 * shows". The real module runs against a happy-dom page; every surface that asks it is carved out of
 * its real source (the repo's bundle is one scope, so a file's functions are cut by name and handed
 * the few globals they read). Held = drawn or sounded differently; never = kept differently.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { Window } from 'happy-dom'
import { coerceSettingValue, SETTINGS, validateSettingValue } from '../src/lib/settings-schema.js'
import { escapeHtml } from '../src/lib/utils.js'
import { t } from './en-t.js'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const ML = (f) => read(`src/multichat/${f}`)
const SECRET = 'my secret words'
const KEY = 'hs_streamer_mode'
const SOUNDS = 'hs_streamer_sounds'

/** one top-level function (or `async function`) cut out of a file, by its first line */
function carve(src, head) {
  const i = src.indexOf(head)
  if (i < 0) throw new Error(`no ${head}`)
  const end = src.indexOf('\n}\n', i)
  return src.slice(i, end + 3)
}
const run = (code, scope, ret) => new Function(...Object.keys(scope), `${code}\nreturn ${ret}`)(...Object.values(scope))

/** storage.onChanged for panels that share one browser: a write in one reaches the others' listeners */
function makeBus() {
  const listeners = []
  return {
    onChanged: { addListener: (fn) => listeners.push(fn) },
    emit: (changes) => {
      for (const fn of listeners) fn(changes, 'local')
    },
  }
}
const cleanupStub = {
  addListener: (ev, fn) => ev.addListener(fn),
  setTimeout: (fn) => queueMicrotask(fn),
}

/** the real streamer.js plus a settings stand-in that runs the setting's applier the way setSetting does */
function world(prefs = {}, bus = makeBus()) {
  const win = new Window()
  const doc = win.document
  doc.body.innerHTML = '<div id="hs-mc-statusbar"><button type="button" id="hs-mc-streamer-mark" hidden></button></div>'
  const painted = { epoch: 0, rows: 0, whispers: 0 }
  const ac = new AbortController()
  const box = { applier: null }
  const env = {
    document: doc,
    mcSignal: ac.signal,
    t,
    escapeHtml,
    getSetting: (k) => prefs[k] ?? false,
    _settingsCache: prefs,
    browser: { storage: { onChanged: bus.onChanged } },
    cleanup: cleanupStub,
    warn() {},
    setSetting: (k, v) => {
      prefs[k] = v
      bus.emit({ [k]: { newValue: v } }) // storage.local.set tells every panel, this one included
      return true
    },
    bumpRenderEpoch: () => painted.epoch++,
    renderMessages: () => painted.rows++,
    renderWhispersTab: () => painted.whispers++,
  }
  const mod = run(
    `let currentTab = 'live'; ${ML('streamer.js')}`,
    env,
    `{ streamerOn, streamerHidesWords, streamerSoundMuted, streamerPopupBody, streamerHeldText, streamerHeldHtml,
        streamerReveal, setStreamer, streamerRenderMark, streamerApply, streamerSet, tab: (v) => { currentTab = v } }`,
  )
  box.applier = mod.streamerSet
  return { ...mod, env, prefs, doc, win, painted, bus, stop: () => ac.abort() }
}

describe('1 · one decision point', () => {
  test('off by default; on reads the setting; held words, sounds and popup bodies follow it', () => {
    const w = world()
    expect(w.streamerOn()).toBe(false)
    expect(w.streamerHidesWords()).toBe(false)
    expect(w.streamerSoundMuted()).toBe(false)
    expect(w.streamerPopupBody(SECRET)).toBe(SECRET)
    w.prefs[KEY] = true
    expect(w.streamerHidesWords()).toBe(true)
    expect(w.streamerSoundMuted()).toBe(true)
    expect(w.streamerPopupBody(SECRET)).toBe('')
    w.stop()
  })
  test('keep sounds lets sounds through and nothing else', () => {
    const w = world({ [KEY]: true, [SOUNDS]: true })
    expect(w.streamerSoundMuted()).toBe(false)
    expect(w.streamerHidesWords()).toBe(true)
    expect(w.streamerPopupBody(SECRET)).toBe('')
    w.stop()
  })
  test("the held line is the site's words, with a real show button", () => {
    const w = world()
    const html = w.streamerHeldHtml()
    expect(html).toContain('held in streamer mode')
    expect(html).toMatch(/<button type="button" class="hs-streamer-show[^"]*">show<\/button>/)
    expect(w.streamerHeldHtml(false)).not.toContain('<button')
    expect(w.streamerHeldText()).toBe('held in streamer mode')
    w.stop()
  })
})

describe('2 · show reveals, and a new on holds again', () => {
  test('show lifts the hold until the mode goes off and on; the panel redraws each time', () => {
    const w = world({ [KEY]: true })
    w.streamerApply() // as the setting's applier does when it flips on
    expect(w.streamerHidesWords()).toBe(true)
    const before = w.painted.epoch
    w.streamerReveal()
    expect(w.streamerHidesWords()).toBe(false)
    expect(w.painted.epoch).toBe(before + 1)
    w.setStreamer(false)
    w.setStreamer(true)
    expect(w.streamerHidesWords()).toBe(true)
    w.stop()
  })
  test('show is a no-op while off', () => {
    const w = world()
    w.streamerReveal()
    expect(w.painted.epoch).toBe(0)
    w.stop()
  })
  test('a click on any show button, wherever it was drawn, reveals (no reload)', () => {
    const w = world({ [KEY]: true })
    w.doc.body.insertAdjacentHTML('beforeend', `<div id="row">${w.streamerHeldHtml()}</div>`)
    w.doc.querySelector('#row .hs-streamer-show').click()
    expect(w.streamerHidesWords()).toBe(false)
    w.stop()
  })
  test('the whispers tab redraws itself, any other tab redraws its rows', () => {
    const w = world({ [KEY]: true })
    w.tab('whispers')
    w.streamerReveal()
    expect(w.painted.whispers).toBe(1)
    expect(w.painted.rows).toBe(0)
    w.stop()
  })
})

describe('3 · the ● streamer mark', () => {
  test("hidden off, shown on with the site's words, a click switches the mode off", () => {
    const w = world()
    const mark = w.doc.getElementById('hs-mc-streamer-mark')
    w.streamerRenderMark()
    expect(mark.hidden).toBe(true)
    w.prefs[KEY] = true
    w.streamerApply()
    expect(mark.hidden).toBe(false)
    expect(mark.textContent).toBe('● streamer')
    expect(mark.title).toBe('streamer mode is on · click to switch off')
    expect(mark.tagName).toBe('BUTTON') // tab and enter reach it
    mark.click()
    expect(w.prefs[KEY]).toBe(false)
    expect(mark.hidden).toBe(true)
    w.stop()
  })
})

describe('4 · the switch is this browser only and survives a reload', () => {
  const def = SETTINGS.find((d) => d.key === KEY)
  const sounds = SETTINGS.find((d) => d.key === SOUNDS)
  test('both rows are local-scope bools, off by default, sitting in privacy, and /set streamer reaches them', () => {
    for (const d of [def, sounds]) {
      expect(d.scope).toBe('local')
      expect(d.type).toBe('bool')
      expect(d.default).toBe(false)
      expect(d.section).toBe('privacy')
      expect(d.noReset).toBe(true) // a reset of preferences never un-holds a live stream
    }
    expect(def.alias).toBe('streamer') // runSetCommand matches key or alias exactly
    expect(def.apply).toBe('streamer')
    expect(def.applyOnLoad).toBeUndefined()
  })
  test('the switch round trip: setSetting writes storage.local only, a fresh load reads it back', () => {
    const src = ML('main-settings.js')
    const store = {}
    const synced = []
    const applied = []
    const cache = {}
    const scope = {
      _SETTINGS_BY_KEY: new Map(SETTINGS.map((d) => [d.key, d])),
      _settingsCache: cache,
      coerceSettingValue,
      validateSettingValue,
      _bridgeFor: () => null,
      _APPLIERS: { streamer: (v) => applied.push(v) },
      browser: {
        storage: {
          local: {
            set: (o) => {
              Object.assign(store, o)
              return Promise.resolve()
            },
          },
        },
      },
      saveUiSetting: (k) => synced.push(k),
      warn() {},
      showToast() {},
      t,
      bumpRenderEpoch() {},
      renderMessages() {},
      renderSettingsTab() {},
      currentTab: 'live',
      _DEPENDS_PARENTS: new Set(),
    }
    const { setSetting, getSetting } = run(
      `${carve(src, 'function getSetting(')}${carve(src, 'function setSetting(')}`,
      scope,
      '{ setSetting, getSetting }',
    )
    expect(getSetting(KEY)).toBe(false)
    expect(setSetting(KEY, true)).toBe(true)
    expect(store).toEqual({ [KEY]: true })
    expect(synced).toEqual([]) // never the account sync
    expect(applied).toEqual([true])
    // a reload: a fresh cache hydrates every local-scope key from storage.local, as loadAllSettings does
    const localKeys = SETTINGS.filter((d) => d.scope === 'local').map((d) => d.key)
    expect(localKeys).toContain(KEY)
    const raw = store[KEY]
    const v = coerceSettingValue(def, raw)
    expect(validateSettingValue(def, v)).toBe(true)
    expect(v).toBe(true)
  })
  test('it joins no synced list and no shared vectors file by name', () => {
    expect(read('shared/settings-sync.vectors.json')).not.toMatch(/"synced"[\s\S]*hs_streamer[\s\S]*"local"/)
    expect(read('src/multichat/slash-registry.js')).not.toContain('streamer')
  })
})

describe('5 · whisper and dm words are held, who and when stay', () => {
  const DM = {
    type: 'inline-dm',
    user: 'zed',
    userId: '7',
    text: SECRET,
    color: '#ff0000',
    time: 1700000000000,
    platform: 'heatsync',
  }
  function inlineRow(w, m, switchTab = () => {}) {
    const scope = {
      ...w,
      ...w.env,
      isMsgUserDropped: () => false,
      isPlatformHiddenInTab: () => false,
      timestampsEnabled: false,
      formatTimeFromTs: () => '3m',
      platformMark: () => ({ color: '#fff', label: '[H]' }),
      hsNameParts: () => ({ cls: '', attrs: '', style: '', inner: 'zed' }),
      highlightHashtagsInHtml: (h) => h,
      highlightMentionsInHtml: (h) => h,
      dmBodyHtml: (m) => String(m.text),
      switchTab,
      appendRowMedia() {},
    }
    const fn = run(carve(ML('main-messages.js'), 'function buildMessageDiv('), scope, 'buildMessageDiv')
    return fn(m, 'live')
  }
  test('an inline dm row in the pane holds the words and keeps the cache whole', () => {
    const w = world({ [KEY]: true })
    const m = { ...DM }
    const held = inlineRow(w, m)
    expect(held.innerHTML).not.toContain(SECRET)
    expect(held.innerHTML).toContain('held in streamer mode')
    expect(held.innerHTML).toContain('zed')
    expect(held.querySelector('.hs-streamer-show')).not.toBeNull()
    expect(m.text).toBe(SECRET)
    w.streamerReveal()
    expect(inlineRow(w, m).innerHTML).toContain(SECRET)
    w.stop()
  })
  test('off, the row draws its words', () => {
    const w = world()
    expect(inlineRow(w, { ...DM }).innerHTML).toContain(SECRET)
    w.stop()
  })
  test('a click on show in the row reveals and does not also open the whispers tab; the row itself still does', () => {
    const w = world({ [KEY]: true })
    const opened = []
    const row = inlineRow(w, { ...DM }, (tab) => opened.push(tab))
    w.doc.body.append(row)
    row.querySelector('.hs-streamer-show').click()
    expect(opened).toEqual([])
    expect(w.streamerHidesWords()).toBe(false)
    row.click()
    expect(opened).toEqual(['whispers'])
    w.stop()
  })

  function whispersTab(w, timeline) {
    const doc = w.doc
    doc.body.insertAdjacentHTML('beforeend', '<div id="hs-mc-messages"></div>')
    const scope = {
      ...w,
      ...w.env,
      hsPaneTaken: () => false,
      resolveSelfColor() {},
      whisperDmsLoaded: true,
      whisperServerLoaded: true,
      askServerWhispers() {},
      hsAuthToken: '',
      bumpSeen() {},
      dmGroupsMarkRead() {},
      dmGroupsLoad() {},
      whisperSaveDebounced() {},
      whisperHint: () => 'hint',
      whisperTimeline: timeline,
      whisperUsers: new Map(),
      zebraEnabled: false,
      formatTimeFromTs: () => '3m',
      platformMark: () => ({ color: '#fff', label: '[H]' }),
      sanitizeColor: (c) => c,
      hsNameParts: () => ({ cls: '', attrs: '', style: '', inner: 'zed' }),
      highlightHashtagsInHtml: (h) => h,
      highlightMentionsInHtml: (h) => h,
      dmBodyHtml: (m) => String(m.text),
      HS_LOGIN_URL: '',
      apiFetch: () => Promise.resolve({}),
      safeSendMessage() {},
      retryWhisperSend() {},
      lastWhisperKey: '',
      armedReplyKey: '',
      WHISPER_DRAWN_ROWS: 150,
    }
    return run(carve(ML('whispers.js'), 'function renderWhispersTab('), scope, 'renderWhispersTab')
  }
  test('the whispers tab holds the words, keeps the sender, the time and the whole timeline', () => {
    const w = world({ [KEY]: true })
    const timeline = [
      { user: 'zed', text: SECRET, color: '', time: 1, self: false, platform: 'twitch', key: 'twitch:zed', id: 'a' },
      { user: 'zed', text: 'second', color: '', time: 2, self: true, platform: 'twitch', key: 'twitch:zed', id: 'b' },
    ]
    const draw = whispersTab(w, timeline)
    draw()
    const html = w.doc.getElementById('hs-mc-messages').innerHTML
    expect(html).not.toContain(SECRET)
    expect(html).not.toContain('second')
    expect(html).toContain('held in streamer mode')
    expect(html).toContain('3m')
    expect(html).toContain('zed')
    expect(timeline.map((m) => m.text)).toEqual([SECRET, 'second']) // nothing lost
    w.streamerReveal()
    draw()
    const shown = w.doc.getElementById('hs-mc-messages').innerHTML
    expect(shown).toContain(SECRET)
    expect(shown).toContain('second')
    w.stop()
  })
  test('the whisper toast names who, never the words, and off it says them', () => {
    const w = world({ [KEY]: true })
    const src = ML('notifs.js')
    const i = src.indexOf("registerType('whisper-receipt'")
    const block = src.slice(i, src.indexOf('\n  })\n', i) + 6)
    const types = {}
    run(block, { ...w, ...w.env, registerType: (k, v) => (types[k] = v), document: w.doc, switchTab() {} }, 'null')
    const draw = (data) => types['whisper-receipt'].render({ data }).textContent
    expect(draw({ user: 'zed', text: SECRET })).not.toContain(SECRET)
    expect(draw({ user: 'zed', text: SECRET })).toContain('zed')
    expect(draw({ user: 'zed', text: SECRET, _count: 3 })).toContain('×3')
    w.prefs[KEY] = false
    expect(draw({ user: 'zed', text: SECRET })).toContain(SECRET)
    w.stop()
  })
})

describe('6 · popups and the title', () => {
  function mention(w, sent) {
    const fns = `${carve(ML('mentions.js'), 'function fireNotification(')}${carve(ML('mentions.js'), 'function notifyMention(')}`
    class FakeNotification {
      constructor(title, o) {
        sent.push({ title, body: o.body })
      }
    }
    return run(
      fns,
      {
        ...w,
        ...w.env,
        Notification: FakeNotification,
        notificationsEnabled: true,
        notificationPermission: 'granted',
        api: { runtime: { getURL: () => 'icon' } },
        cleanup: { setTimeout() {} },
        srAnnounceMention() {},
        isPingMuted: () => false,
        playMentionPing() {},
        mentionSoundWhen: 'away',
        mentionSoundVolume: 0.3,
        mentionTitleFlash: false,
        _titleFlashStart() {},
        truncateSafe: (s) => s,
        resolveNotifIcon: () => Promise.resolve(''),
        document: { hasFocus: () => false },
      },
      'notifyMention',
    )
  }
  test('an os mention popup keeps who and where in its title and drops the body while on', async () => {
    const w = world({ [KEY]: true })
    const sent = []
    mention(w, sent)({ user: 'zed', channel: 'room', text: SECRET, platform: 'twitch' })
    await Promise.resolve()
    await Promise.resolve()
    expect(sent).toHaveLength(1)
    expect(sent[0].title).toBe('zed in #room')
    expect(sent[0].body).toBe('')
    w.prefs[KEY] = false
    mention(w, sent)({ user: 'zed', channel: 'room', text: SECRET, platform: 'twitch' })
    await Promise.resolve()
    await Promise.resolve()
    expect(sent[1].body).toBe(SECRET)
    w.stop()
  })
  test('the background mention popup (read from storage.local) drops the body while on', async () => {
    const src = read('src/background/07-handle-message.js')
    const i = src.indexOf("message.type === 'mention_detected'")
    const block = src.slice(src.indexOf('{', i) + 1, src.indexOf("} else if (message.type === 'golive_toast'"))
    for (const on of [true, false]) {
      const made = []
      const store = { hs_notifications: true, hs_streamer_mode: on }
      const done = new Promise((resolve) => {
        const fn = new Function(
          'message',
          'sendResponse',
          'blockedUsers',
          'userSetMatches',
          'pingIgnored',
          'browser',
          'resolveAvatarUrl',
          'toNotifIconDataUrl',
          '_goLiveSerial',
          `${block}`,
        )
        fn(
          { username: 'zed', platform: 'twitch', text: SECRET },
          () => {},
          new Set(),
          () => false,
          () => false,
          {
            storage: {
              local: { get: (k) => Promise.resolve(Object.fromEntries([].concat(k).map((x) => [x, store[x]]))) },
            },
            notifications: {
              create: (_id, o) => {
                made.push(o)
                resolve()
                return Promise.resolve()
              },
            },
            runtime: { getURL: () => 'icon' },
          },
          async () => '',
          async () => '',
          Promise.resolve(),
        )
      })
      await done
      expect(made[0].title).toBe('zed')
      expect(made[0].message).toBe(on ? '' : SECRET)
    }
  })
})

describe('7 · sounds follow the sounds setting', () => {
  function sfx(w) {
    const played = []
    const fn = run(
      carve(ML('sounds.js'), 'async function sfxPlay('),
      {
        ...w,
        ...w.env,
        SFX_CUSTOM: 'custom',
        SFX_PRESETS: { ping: {} },
        SFX_THROTTLE_MS: 0,
        _sfxLast: { mention: 0, rule: 0 },
        _sfxGetCtx: () => {
          played.push('ctx')
          return null // no audio device: past every gate it answers 'blocked'
        },
      },
      'sfxPlay',
    )
    return { fn, played }
  }
  test('held while on: nothing reaches the audio engine', async () => {
    const w = world({ [KEY]: true })
    const { fn, played } = sfx(w)
    expect(await fn({ name: 'ping', volume: 0.5 }, 'mention', false)).toBe('silent')
    expect(await fn({ name: 'ping', volume: 0.5 }, 'rule', false)).toBe('silent')
    expect(played).toEqual([])
    w.stop()
  })
  test('keep sounds, a settings preview, and the mode off all let it through', async () => {
    const w = world({ [KEY]: true, [SOUNDS]: true })
    const a = sfx(w)
    expect(await a.fn({ name: 'ping', volume: 0.5 }, 'mention', false)).toBe('blocked')
    expect(a.played).toEqual(['ctx'])
    const b = sfx(world({ [KEY]: true }))
    expect(await b.fn({ name: 'ping', volume: 0.5 }, 'mention', true)).toBe('blocked')
    const c = sfx(world())
    expect(await c.fn({ name: 'ping', volume: 0.5 }, 'mention', false)).toBe('blocked')
    w.stop()
  })
})

describe('8 · link previews and pictures', () => {
  test('a hovered link draws no preview card while on, and does once off', () => {
    const w = world({ [KEY]: true })
    const reached = []
    const fn = run(
      carve(ML('tooltips.js'), 'function showLinkTooltip('),
      {
        ...w,
        ...w.env,
        linksEnabled: true,
        linkPreviewsEnabled: true,
        _linkHoverUrl: '',
        _linkTargetEl: null,
        ensureLinkTooltip: () => {
          reached.push('tip')
          throw new Error('stop')
        },
      },
      'showLinkTooltip',
    )
    const ev = { target: { closest: () => null } }
    fn(ev, 'https://example.com/a')
    expect(reached).toEqual([])
    w.prefs[KEY] = false
    expect(() => fn(ev, 'https://example.com/a')).toThrow('stop')
    expect(reached).toEqual(['tip'])
    w.stop()
  })
  test('a chat line draws no inline picture or card while on, and does once off', () => {
    const w = world({ [KEY]: true })
    const div = w.doc.createElement('div')
    const draw = run(
      carve(ML('main-messages.js'), 'function appendRowMedia('),
      {
        ...w,
        ...w.env,
        mediaEmbedsEnabled: true,
        linksEnabled: true,
        hsGifsOf: () => null,
        hsChatGifs: {},
        extractChatEmbed: () => '<div class="hs-mc-media"><img src="x"></div>',
        foldEmbeddedMediaUrl() {},
      },
      'appendRowMedia',
    )
    draw(div, { text: 'https://i.example/a.png', type: '' })
    expect(div.querySelector('.hs-mc-media')).toBeNull()
    w.prefs[KEY] = false
    draw(div, { text: 'https://i.example/a.png', type: '' })
    expect(div.querySelector('.hs-mc-media')).not.toBeNull()
    w.stop()
  })
})

describe('9 · nothing is lost while it is on', () => {
  test('an incoming dm still lands in the timeline, bumps unread and draws its inline row, full text', () => {
    const w = world({ [KEY]: true })
    const timeline = []
    const seen = []
    const inline = []
    const toasts = []
    const fn = run(
      `${carve(ML('whispers.js'), 'function handleIncomingDm(')}`,
      {
        ...w,
        ...w.env,
        _whisperMarkSeen: () => false,
        _whisperDedupKey: () => 'k',
        dmRowRefs: () => null,
        whisperUsersSet() {},
        whisperTimeline: timeline,
        trimWhisperTimeline() {},
        lastWhisperKey: '',
        noteSeenEvent: (s, at) => seen.push([s, at]),
        currentTab: 'live',
        bumpSeen() {},
        renderWhispersTab() {},
        injectInlineNotif: (_kind, msg) => inline.push(msg),
        whisperToastEnabled: true,
        HsNotifs: { emit: (_k, d) => toasts.push(d) },
        whisperSaveDebounced() {},
      },
      'handleIncomingDm',
    )
    fn({ id: '1', from_user_id: '7', from_display_name: 'zed', content: SECRET, created_at: 1700000000000 })
    expect(timeline.map((m) => m.text)).toEqual([SECRET])
    expect(seen).toHaveLength(1)
    expect(inline[0].text).toBe(SECRET)
    expect(toasts[0].text).toBe(SECRET)
    w.stop()
  })
  test('the panel only reads streamer mode at draw time: no surface edits a stored message', () => {
    for (const f of ['whispers.js', 'notifs.js', 'main-messages.js', 'sounds.js', 'mentions.js', 'tooltips.js']) {
      expect(ML(f)).not.toMatch(/\.text\s*=\s*streamer/)
    }
  })
})

/** streamer.js, getSetting and the real loadAllSettings in one scope, so they share _settingsHydrated */
function boot(local) {
  const stored = { get: typeof local === 'function' ? local : async () => local }
  const win = new Window()
  const doc = win.document
  doc.body.innerHTML = '<div id="hs-mc-streamer-mark" hidden></div>'
  const painted = { rows: 0 }
  const cache = {}
  const box = {}
  const ac = new AbortController()
  const env = {
    document: doc,
    mcSignal: ac.signal,
    t,
    escapeHtml,
    SETTINGS,
    coerceSettingValue,
    validateSettingValue,
    _settingsCache: cache,
    _SETTINGS_BY_KEY: new Map(SETTINGS.map((d) => [d.key, d])),
    _bridgeFor: () => null,
    _bootVals: {},
    _APPLIERS: {},
    cachedUiSettings: async () => ({}),
    cachedUiOverflow: async () => ({}),
    browser: { storage: { local: { get: stored.get, set: async () => {} }, onChanged: makeBus().onChanged } },
    cleanup: cleanupStub,
    localStorage: { getItem: () => null, removeItem() {} },
    saveUiSetting() {},
    warn() {},
    bumpRenderEpoch() {},
    renderMessages: () => painted.rows++,
    renderWhispersTab() {},
    setSetting: (k, v) => {
      cache[k] = v
      box.set?.() // the setting's applier, as setSetting runs it
      return true
    },
  }
  const src = ML('main-settings.js')
  const api = run(
    `let _settingsHydrated = false; let currentTab = 'live'; let _deviceOnlyKeys = null
       ${ML('streamer.js')}
       ${carve(src, 'function getSetting(')}
       ${carve(src, 'function saveDeviceOnlySetting(')}
       ${carve(src, 'async function loadAllSettings(')}`,
    env,
    '{ streamerHidesWords, streamerSoundMuted, streamerPopupBody, streamerOn, loadAllSettings, setStreamer, streamerSet, streamerRenderMark }',
  )
  box.set = api.streamerSet
  return { ...api, doc, painted, cache, stop: () => ac.abort() }
}

describe('10 · before the settings hydrate, unknown is held', () => {
  test('before hydrate: words, popups and sounds are held, and the mark does not claim a mode', () => {
    const b = boot({})
    expect(b.streamerHidesWords()).toBe(true)
    expect(b.streamerPopupBody(SECRET)).toBe('')
    expect(b.streamerSoundMuted()).toBe(true)
    expect(b.doc.getElementById('hs-mc-streamer-mark').hidden).toBe(true)
    b.stop()
  })
  test('hydrate with the mode off: shown by itself, one repaint, no click', async () => {
    const b = boot({ [KEY]: false })
    await b.loadAllSettings()
    expect(b.streamerHidesWords()).toBe(false)
    expect(b.streamerPopupBody(SECRET)).toBe(SECRET)
    expect(b.streamerSoundMuted()).toBe(false)
    expect(b.painted.rows).toBeGreaterThan(0)
    expect(b.doc.getElementById('hs-mc-streamer-mark').hidden).toBe(true)
    b.stop()
  })
  test('hydrate with the mode on: still held, mark shown', async () => {
    const b = boot({ [KEY]: true })
    await b.loadAllSettings()
    expect(b.streamerHidesWords()).toBe(true)
    expect(b.streamerPopupBody(SECRET)).toBe('')
    expect(b.doc.getElementById('hs-mc-streamer-mark').hidden).toBe(false)
    b.stop()
  })
  test('the background popup has no such window: it reads storage.local at the moment it fires', () => {
    const src = read('src/background/07-handle-message.js')
    expect(src).toContain("'hs_streamer_mode'")
    expect(src).toContain("data.hs_streamer_mode === true ? '' :")
  })
})

describe('11 · a read that fails is unknown, never off', () => {
  const flush = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve()
  }
  const rejecting = (then) => {
    let n = 0
    return async () => {
      n++
      if (n === 1) throw new Error('storage unavailable')
      return then ? then(n) : {}
    }
  }
  const markOf = (b) => b.doc.getElementById('hs-mc-streamer-mark')

  test('a failed read at boot: words, popups and sounds stay held and the mark says ?', async () => {
    const b = boot(async () => {
      throw new Error('storage unavailable')
    })
    await b.loadAllSettings()
    await flush()
    expect(b.streamerHidesWords()).toBe(true)
    expect(b.streamerPopupBody(SECRET)).toBe('')
    expect(b.streamerSoundMuted()).toBe(true)
    expect(markOf(b).hidden).toBe(false)
    expect(markOf(b).textContent).toBe('● streamer ?')
    b.stop()
  })
  test('a later good read with the mode off lets go by itself', async () => {
    const b = boot(rejecting(() => ({ [KEY]: false })))
    await b.loadAllSettings()
    await flush()
    expect(b.streamerHidesWords()).toBe(false)
    expect(b.streamerSoundMuted()).toBe(false)
    expect(markOf(b).hidden).toBe(true)
    b.stop()
  })
  test('a later good read with the mode on stays held, the mark loses its ?', async () => {
    const b = boot(rejecting(() => ({ [KEY]: true })))
    await b.loadAllSettings()
    await flush()
    expect(b.streamerHidesWords()).toBe(true)
    expect(markOf(b).textContent).toBe('● streamer')
    b.stop()
  })
  test('while it keeps failing it keeps holding; the mark, once activated, writes off and is known', async () => {
    const b = boot(async () => {
      throw new Error('storage unavailable')
    })
    await b.loadAllSettings()
    await flush()
    expect(b.streamerHidesWords()).toBe(true)
    markOf(b).dispatchEvent(new b.doc.defaultView.Event('click', { bubbles: true }))
    expect(b.cache[KEY]).toBe(false)
    expect(b.streamerHidesWords()).toBe(false)
    expect(markOf(b).hidden).toBe(true)
    b.stop()
  })
})

describe('12 · two panels share one switch', () => {
  test('flipped in one, the other holds and reveals through storage.onChanged, no reload', () => {
    const bus = makeBus()
    const a = world({}, bus)
    const b = world({}, bus)
    a.streamerApply()
    b.streamerApply()
    expect(b.streamerHidesWords()).toBe(false)
    a.setStreamer(true)
    expect(b.prefs[KEY]).toBe(true)
    expect(b.streamerHidesWords()).toBe(true)
    expect(b.doc.getElementById('hs-mc-streamer-mark').hidden).toBe(false)
    a.setStreamer(false)
    expect(b.streamerHidesWords()).toBe(false)
    expect(b.doc.getElementById('hs-mc-streamer-mark').hidden).toBe(true)
    a.stop()
    b.stop()
  })
  test('the sounds switch crosses too', () => {
    const bus = makeBus()
    const a = world({ [KEY]: true }, bus)
    const b = world({ [KEY]: true }, bus)
    expect(b.streamerSoundMuted()).toBe(true)
    a.env.setSetting(SOUNDS, true)
    expect(b.streamerSoundMuted()).toBe(false)
    a.stop()
    b.stop()
  })
})

describe('13 · the background popup never falls open', () => {
  test('a rejecting storage read fires no popup at all (no body, and the notification switch is unknown too)', async () => {
    const src = read('src/background/07-handle-message.js')
    const i = src.indexOf("message.type === 'mention_detected'")
    const block = src.slice(src.indexOf('{', i) + 1, src.indexOf("} else if (message.type === 'golive_toast'"))
    const made = []
    const fn = new Function(
      'message',
      'sendResponse',
      'blockedUsers',
      'userSetMatches',
      'pingIgnored',
      'browser',
      'resolveAvatarUrl',
      'toNotifIconDataUrl',
      '_goLiveSerial',
      block,
    )
    fn(
      { username: 'zed', platform: 'twitch', text: SECRET },
      () => {},
      new Set(),
      () => false,
      () => false,
      {
        storage: { local: { get: () => Promise.reject(new Error('storage unavailable')) } },
        notifications: {
          create: (_id, o) => {
            made.push(o)
            return Promise.resolve()
          },
        },
        runtime: { getURL: () => 'icon' },
      },
      async () => '',
      async () => '',
      Promise.resolve(),
    )
    for (let i = 0; i < 20; i++) await Promise.resolve()
    expect(JSON.stringify(made)).not.toContain(SECRET)
    expect(made).toEqual([])
  })
})

describe('14 · copy and search over a held row', () => {
  test('"copy message" reads the drawn row: a held row copies the held line, not the words', () => {
    const w = world({ [KEY]: true })
    const src = ML('input.js')
    const copy = run(
      carve(src, 'function _extractMcMsgText('),
      { MC_ROW_FURNITURE: '.nothing', stripWireMarks: (s) => ({ text: s }) },
      '_extractMcMsgText',
    )
    const row = w.doc.createElement('div')
    row.innerHTML = `<span class="hs-mc-dm-label">[DM]</span><span class="hs-dm-name">zed</span>: ${w.streamerHeldHtml()}`
    const copied = copy(row)
    expect(copied).not.toContain(SECRET)
    expect(copied).toContain('held in streamer mode')
    w.stop()
  })
  test('the search bar is not on the whispers tab, and a live-tab filter draws rows through the same held draw', () => {
    const f = run(
      `const _SERVER_TABS = new Set(['mentions', 'feed', 'whispers', 'discover', 'pinned', 'settings', 'add']); ${carve(ML('main-messages.js'), 'function isLiveSearchTab(')}`,
      {},
      'isLiveSearchTab',
    )
    expect(f('whispers')).toBe(false)
    expect(f('some-channel')).toBe(true)
  })
})
