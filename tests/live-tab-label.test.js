import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { ytSlotUrl } from '../src/lib/utils.js'
import { mainSource } from './main-src.js'

// the 'live' tab is the temp tab: page channel's name, underlined, hidden when a
// saved tab covers that channel or the page has none. internal id stays 'live'.
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const main = mainSource()
const input = read('../src/multichat/input.js')
const css = read('../src/multichat/styles/02-tab-bar.css')
const en = JSON.parse(read('../src/_locales/en/messages.json'))

// the temp-tab block of main.js (liveCoverId .. updateLiveTabLabel), run with fakes
const start = main.indexOf('/** The saved tab that already shows the page channel')
const end = main.indexOf('/** Query background script for all channels')
const block = main.slice(start, end)

function make(o = {}) {
  const env = {
    page: 'strm_2',
    host: 'twitch',
    channels: [],
    hidden: new Set(),
    ytName: '',
    ytVideo: null,
    path: '/strm_2',
    search: '',
    armed: true,
    tab: 'live',
    override: null,
    ...o,
  }
  const calls = { switched: [], resolved: [] }
  const btn = {
    textContent: '',
    title: '',
    style: { display: '' },
    _c: new Set(),
    classList: { add: (c) => btn._c.add(c), contains: (c) => btn._c.has(c) },
  }
  const f = new Function(
    'env',
    'calls',
    'btn',
    'ytSlotUrl',
    `
    const safeSendMessage = async () => null
    let currentTab = env.tab
    let _bouncedFromLive = ''
    let _autoSwitching = false
    let _keepingLive = false
    let _liveSyncArmed = env.armed
    let liveChannel = env.override
    const hostPlatform = env.host
    const _autoYtVideoId = env.ytVideo
    const hiddenTabs = env.hidden
    const config = { channels: env.channels }
    const location = { pathname: env.path, search: env.search }
    const youtubeLinks = new Map([['__live_yt_auto__', { channelName: env.ytName }]])
    const ytSubscribedUrls = new Map()
    const tabBarElement = { querySelector: () => btn }
    const mcRowOwner = (id) => id
    const t = (k) => ({ mc_tab_live: 'watching', mc_tab_temp_title: 'TEMP' })[k] || k
    const getLiveChannel = () => liveChannel || env.page
    const getCurrentChannel = () => env.page
    const getLivePlatformNames = () => (env.legs || { twitch: '', kick: '', youtube: '' })
    const parseYoutubeChannelType = (p, s) => (/^\\/@/.test(p) ? 'handle' : /v=/.test(s) ? 'video' : null)
    const ytHandleLiveUrl = (p) => 'https://www.youtube.com' + p
    const switchTab = (id) => { calls.switched.push([id, _autoSwitching]); currentTab = id }
    const resolveLiveCandidateToTab = async (c) => { calls.resolved.push(c) }
    const _savedActiveTab = env.saved ?? 'live'
    const bootActiveTab = () => env.boot
    const vodSync = () => {}
    ${block}
    return { liveCoverId, liveTabShown, liveTarget, syncLiveTab, bootSwitch, keepLiveTab, updateLiveTabLabel,
      st: () => ({ currentTab, _bouncedFromLive, _autoSwitching }),
      go: (o) => { if ('page' in o) env.page = o.page; if ('channels' in o) env.channels = o.channels; if ('tab' in o) currentTab = o.tab } }
  `,
  )(env, calls, btn, ytSlotUrl)
  return { f, calls, btn }
}

describe('label', () => {
  test('shows the page channel name, underlined class, temp tooltip', () => {
    const { f, btn } = make()
    f.updateLiveTabLabel()
    expect(btn.textContent).toBe('strm_2')
    expect(btn._c.has('hs-mc-tab-temp')).toBe(true)
    expect(btn.title).toBe('TEMP')
    expect(btn.style.display).toBe('')
  })
  test('underline is the only mark (css)', () => {
    expect(css).toMatch(/\.hs-mc-tab-temp\s*\{\s*text-decoration:\s*underline;\s*\}/)
  })
  test('youtube page with no resolved name falls back to the generic word, never a video id', () => {
    const { f, btn } = make({ host: 'yt', page: 'jfKfPfyJRdk', path: '/watch', search: '?v=jfKfPfyJRdk' })
    f.updateLiveTabLabel()
    expect(btn.textContent).toBe('watching')
  })
  test('locale copy', () => {
    expect(en.mc_tab_temp_title.message).toBe(
      'temporary tab: watching another stream takes its slot · right-click to keep',
    )
    expect(en.mc_tab_keep.message).toBe('keep tab')
  })
})

describe('visibility', () => {
  test('hidden when a saved tab covers the page channel', () => {
    const { f, btn } = make({ channels: [{ id: 'strm_2', twitch: 'strm_2', kick: '', youtube: '' }] })
    f.updateLiveTabLabel()
    expect(f.liveCoverId()).toBe('strm_2')
    expect(btn.style.display).toBe('none')
  })
  test('a saved kick leg with the same name covers it too (same rule the live send uses)', () => {
    const { f } = make({ channels: [{ id: 'a', twitch: 'other', kick: 'strm_2', youtube: '' }] })
    expect(f.liveTabShown()).toBe(false)
  })
  test('a hidden saved tab does not cover: the temp tab stands in', () => {
    const { f } = make({ channels: [{ id: 'strm_2', twitch: 'strm_2' }], hidden: new Set(['strm_2']) })
    expect(f.liveCoverId()).toBe(null)
    expect(f.liveTabShown()).toBe(true)
  })
  test('shown when the saved tabs are other channels', () => {
    const { f } = make({ channels: [{ id: 'zq7', twitch: 'zq7', kick: 'zq7', youtube: '' }] })
    expect(f.liveTabShown()).toBe(true)
  })
  test('hidden with no page channel', () => {
    const { f, btn } = make({ page: null, channels: [{ id: 'zq7', twitch: 'zq7' }] })
    f.updateLiveTabLabel()
    expect(btn.style.display).toBe('none')
    expect(f.liveTabShown()).toBe(false)
  })
  test('a youtube page is never covered by a same-name twitch tab', () => {
    const { f } = make({
      host: 'yt',
      page: 'strm_2',
      path: '/@strm_2',
      channels: [{ id: 'strm_2', twitch: 'strm_2', kick: 'strm_2', youtube: '' }],
    })
    expect(f.liveCoverId()).toBe(null)
  })
  test('a youtube page is covered by a saved tab with that handle or video', () => {
    const a = make({
      host: 'yt',
      page: 'lofi',
      path: '/@lofi',
      channels: [{ id: 'x', youtube: 'https://www.youtube.com/@lofi/live' }],
    })
    expect(a.f.liveCoverId()).toBe('x')
    const b = make({
      host: 'yt',
      page: 'jfKfPfyJRdk',
      path: '/watch',
      search: '?v=jfKfPfyJRdk',
      channels: [{ id: 'y', youtube: 'https://www.youtube.com/watch?v=jfKfPfyJRdk' }],
    })
    expect(b.f.liveCoverId()).toBe('y')
  })
})

describe('liveTarget precedence', () => {
  const ch = [
    { id: 'zq7', twitch: 'zq7' },
    { id: 'strm_2', twitch: 'strm_2' },
  ]
  test('covering saved tab first', () => {
    expect(make({ channels: ch }).f.liveTarget()).toBe('strm_2')
  })
  test('then live when the page has a channel', () => {
    expect(make({ channels: [ch[0]] }).f.liveTarget()).toBe('live')
  })
  test('then the first saved tab, skipping hidden ones', () => {
    expect(make({ page: null, channels: ch, hidden: new Set(['zq7']) }).f.liveTarget()).toBe('strm_2')
    expect(make({ page: null, channels: ch }).f.liveTarget()).toBe('zq7')
  })
  test('then the feed', () => {
    expect(make({ page: null }).f.liveTarget()).toBe('feed')
  })
})

describe('sync (auto moves are not persisted, and are handed back)', () => {
  test('off the temp tab when the page loses its channel, back when it returns', () => {
    const { f, calls } = make({ page: null, channels: [{ id: 'zq7', twitch: 'zq7' }] })
    f.syncLiveTab()
    expect(calls.switched).toEqual([['zq7', true]])
    expect(f.st().currentTab).toBe('zq7')
    f.go({ page: 'strm_2' })
    f.syncLiveTab()
    expect(calls.switched[1]).toEqual(['live', true])
  })
  test('a tab the user picked is never pulled back', () => {
    const { f, calls } = make({ tab: 'zq7', channels: [{ id: 'zq7', twitch: 'zq7' }] })
    f.syncLiveTab()
    expect(calls.switched).toEqual([])
  })
  test('moves to the covering saved tab', () => {
    const { f, calls } = make({ channels: [{ id: 'strm_2', twitch: 'strm_2' }] })
    f.syncLiveTab()
    expect(calls.switched).toEqual([['strm_2', true]])
  })
  test('does nothing before boot has armed it', () => {
    const { f, calls } = make({ armed: false, page: null })
    f.syncLiveTab()
    expect(calls.switched).toEqual([])
  })
})

describe('boot', () => {
  test('a saved "live" landing elsewhere is not saved over, and follows the page to its tab', () => {
    const { f, calls } = make({
      page: null,
      tab: 'feed',
      boot: 'feed',
      channels: [{ id: 'strm_h_7', twitch: 'strm_h_7' }],
    })
    f.bootSwitch()
    expect(calls.switched).toEqual([['feed', true]])
    expect(f.st()._autoSwitching).toBe(false)
    f.go({ page: 'strm_h_7' })
    f.syncLiveTab()
    expect(calls.switched[1]).toEqual(['strm_h_7', true])
    f.go({ page: 'strm_c4' })
    f.syncLiveTab()
    expect(calls.switched[2]).toEqual(['live', true])
  })
  test('a picked tab boots as a pick (persisted) and is never pulled away', () => {
    const { f, calls } = make({ saved: 'zq7', boot: 'zq7', tab: 'feed', channels: [{ id: 'zq7', twitch: 'zq7' }] })
    f.bootSwitch()
    expect(calls.switched).toEqual([['zq7', false]])
    f.syncLiveTab()
    expect(calls.switched.length).toBe(1)
  })
  test('every boot goes through bootSwitch', () => {
    expect(main).not.toContain('switchTab(bootActiveTab())')
    expect(main.match(/bootSwitch\(\)/g).length).toBeGreaterThan(5)
  })
})

describe('keep tab', () => {
  test('promotes through resolveLiveCandidateToTab with the host platform', async () => {
    const { f, calls } = make()
    await f.keepLiveTab()
    expect(calls.resolved).toEqual([{ name: 'strm_2', platform: 'twitch' }])
  })
  test('a second keep while one is in flight is dropped', async () => {
    const { f, calls } = make()
    await Promise.all([f.keepLiveTab(), f.keepLiveTab()])
    expect(calls.resolved.length).toBe(1)
  })
  test('nothing to keep when covered or channel-less', async () => {
    const a = make({ channels: [{ id: 'strm_2', twitch: 'strm_2' }] })
    await a.f.keepLiveTab()
    const b = make({ page: null })
    await b.f.keepLiveTab()
    expect(a.calls.resolved.length + b.calls.resolved.length).toBe(0)
  })
  test('youtube hands over the page url and handle, never a name guess', async () => {
    const { f, calls } = make({ host: 'yt', page: 'lofi', path: '/@lofi' })
    await f.keepLiveTab()
    expect(calls.resolved[0]).toEqual({
      name: 'lofi',
      platform: 'youtube',
      youtubeUrl: 'https://www.youtube.com/@lofi',
    })
    const v = make({ host: 'yt', page: 'jfKfPfyJRdk', path: '/watch', search: '?v=jfKfPfyJRdk' })
    await v.f.keepLiveTab()
    expect(v.calls.resolved[0]._videoId).toBe('jfKfPfyJRdk')
  })
})

describe('wiring', () => {
  test('click selects, picker + keep live in the right-click menu', () => {
    expect(main).not.toMatch(/tabId === 'live'\) \{\s*showLiveChannelPicker\(tab\)/)
    expect(main).toContain("addItem(t('mc_tab_keep'), () => keepLiveTab())")
    expect(main).toContain('showLiveChannelPicker(tab)')
    expect(main).toContain('showEditLivePlatforms()')
  })
  test('the old bounce dance is gone', () => {
    expect(main).not.toContain('_bouncedFromLive = true')
    expect(main).not.toContain("switchTab('feed')\n            _bouncedFromLive")
  })
  test('fallbacks go through liveTarget', () => {
    expect(main).toMatch(/switchTab\(liveTarget\(\)\)/)
    expect(read('../src/multichat/profile-card.js')).toContain('switchTab(liveTarget())')
    expect(read('../src/multichat/channel-mgmt.js')).toContain('switchTab(liveTarget())')
    expect(main).toContain("const want = _savedActiveTab === 'live' ? liveTarget() : _savedActiveTab")
  })
  test('the cta is also on the feed for a channel-less page with no saved tabs', () => {
    expect(read('../src/multichat/social.js')).toContain('appendCockpitCta')
  })
})

describe('promote on chat', () => {
  test('send targets of the temp tab are unchanged: host platform only when anonymous', () => {
    expect(input).toContain("const anonLive = currentTab === 'live' && !ch")
    expect(input).toContain("(anonLive && hostPlatform === 'kick')")
    expect(input).toContain("(anonLive && hostPlatform === 'twitch')")
    expect(input).toContain("const isLiveYt = currentTab === 'live' && hostPlatform === 'yt'")
  })
  test('promotes only from a leg that delivered, never from a failure branch', () => {
    const calls = [...input.matchAll(/keepTempTabAfterSend\(\)/g)].length
    expect(calls).toBe(4) // kick/twitch legs, youtube-only, twitch+youtube
  })
  test('each call sits right after a success check', () => {
    expect(input).toMatch(/if \(kickOk \|\| twitchSent\) \{\s*keepTempTabAfterSend\(\)/)
    expect(input).toMatch(/if \(result === true\) \{\s*keepTempTabAfterSend\(\)/)
    expect(input).toMatch(/\(await ytLeg\) === true\) \{\s*keepTempTabAfterSend\(\)/)
    const failBranches = input.split('markPendingFailed(').slice(1)
    for (const after of failBranches) expect(after.slice(0, 200)).not.toContain('keepTempTabAfterSend')
  })
})

// every popout window shape, run through the real loadActiveTab + bootActiveTab + bootSwitch + temp-tab block
const popStart = main.indexOf('/** The channel a twitch/kick popout window is locked to')
const popBlock = main.slice(popStart, main.indexOf('// One-time repair for tabs saved twitch-only'))
const bootStart = main.indexOf('const bootActiveTab = () => {')
const bootBlock = main.slice(bootStart, main.indexOf('// PHASE -1 kill-switch', bootStart))

function popout({ host, path, search = '', channels = [], stored = {}, hidden = new Set() }) {
  const persisted = []
  const btn = {
    textContent: '',
    title: '',
    style: { display: '' },
    _c: new Set(),
    classList: { add: (c) => btn._c.add(c), contains: (c) => btn._c.has(c) },
  }
  const f = new Function(
    'host',
    'path',
    'search',
    'channels',
    'stored',
    'hidden',
    'persisted',
    'btn',
    'ytSlotUrl',
    `
    const safeSendMessage = async () => null
    let currentTab = 'feed'
    let _bouncedFromLive = ''
    let _autoSwitching = false
    let _keepingLive = false
    let _liveSyncArmed = false
    let _savedActiveTab = 'live'
    let _savedYtNative = false
    let liveChannel = null
    const hostPlatform = host
    const isYtPopout = host === 'yt' && /^\\/live_chat(?!_replay)/.test(path)
    const _autoYtVideoId = null
    const hiddenTabs = hidden
    const config = { channels }
    const location = { pathname: path, search, hash: '' }
    const document = { body: { classList: { contains: (c) => c === 'hs-popout' } } }
    const youtubeLinks = new Map([['__live_yt_auto__', { channelName: 'somestreamer' }]])
    const ytSubscribedUrls = new Map()
    const tabBarElement = { querySelector: () => btn }
    const BUILTIN_TABS = ['feed', 'live', 'mentions']
    const _TAB_SUBSYSTEM = {}
    const isEnabled = () => true
    const mcRowOwner = (id) => id
    const t = (k) => ({ mc_tab_live: 'watching', mc_tab_temp_title: 'TEMP' })[k] || k
    const cachedUiSettings = async () => ({ ui_settings: stored })
    const getCurrentChannel = () => {
      if (host === 'yt') return /v=/.test(search) ? search.replace(/.*v=/, '') : null
      return path.match(/^\\/(?:popout\\/|embed\\/)?([a-zA-Z0-9_-]+)/)?.[1]?.toLowerCase() || null
    }
    const getLiveChannel = () => liveChannel || getCurrentChannel()
    const getLivePlatformNames = () => ({ twitch: '', kick: '', youtube: '' })
    const parseYoutubeChannelType = (p, s) => (/^\\/@/.test(p) ? 'handle' : /v=/.test(s) ? 'video' : null)
    const ytHandleLiveUrl = (p) => 'https://www.youtube.com' + p
    const hsLiveChannelEntry = () => ({})
    const vodSync = () => {}
    const saveConfig = () => {}
    const saveUiSetting = (k, v) => persisted.push([k, v])
    const switchTab = (id) => {
      if (id === 'live' && _liveSyncArmed && !liveTabShown()) id = liveTarget()
      if (!_autoSwitching) persisted.push(['activeTab', id])
      currentTab = id
    }
    const resolveLiveCandidateToTab = async (c) => { persisted.push(['keep', c.name, c.platform]) }
    ${popBlock}
    ${bootBlock}
    ${block}
    return {
      loadActiveTab, bootSwitch, syncLiveTab, liveTabShown, updateLiveTabLabel, keepLiveTab, popoutUrlChannel,
      st: () => ({ currentTab, liveChannel, shown: liveTabShown() }),
    }
  `,
  )(host, path, search, channels, stored, hidden, persisted, btn, ytSlotUrl)
  return { f, btn, persisted }
}

async function boot(o) {
  const r = popout(o)
  await r.f.loadActiveTab()
  r.f.bootSwitch()
  r.f.updateLiveTabLabel()
  return r
}

const saved = [{ id: 'zq7', twitch: 'zq7', kick: 'zq7', youtube: '' }]
const shapes = [
  ['twitch /popout/<ch>/chat', { host: 'twitch', path: '/popout/strm_2/chat' }, 'strm_2'],
  ['twitch /embed/<ch>/chat', { host: 'twitch', path: '/embed/strm_2/chat' }, 'strm_2'],
  ['kick /popout/<ch>/chat', { host: 'kick', path: '/popout/strm_2/chat' }, 'strm_2'],
  ['kick /embed/<ch>/chat', { host: 'kick', path: '/embed/strm_2/chat' }, 'strm_2'],
  [
    'youtube live_chat popout',
    { host: 'yt', path: '/live_chat', search: '?is_popout=1&v=jfKfPfyJRdk' },
    'somestreamer',
  ],
]

describe('popout windows: uncovered channel shows the selected temp tab', () => {
  for (const [name, o, label] of shapes) {
    test(name, async () => {
      // a stale override from another popout must never leak in (youtube has no channel in its path)
      const { f, btn } = await boot({ ...o, channels: saved, stored: { activeTab: 'zq7', liveChannel: 'zq7' } })
      expect(f.st().currentTab).toBe('live')
      expect(btn.style.display).toBe('')
      expect(btn.textContent).toBe(label)
      expect(btn._c.has('hs-mc-tab-temp')).toBe(true)
    })
  }
})

describe('popout windows: a covering saved tab is selected, temp tab hidden', () => {
  const cover = { id: 'strm_2', twitch: 'strm_2', kick: 'strm_2', youtube: '' }
  for (const [name, o] of shapes.slice(0, 4)) {
    test(name, async () => {
      const { f, btn, persisted } = await boot({ ...o, channels: [cover, ...saved] })
      expect(f.st().currentTab).toBe('strm_2')
      expect(btn.style.display).toBe('none')
      expect(persisted.some(([k]) => k === 'activeTab')).toBe(false) // the page's doing, not a pick
    })
  }
  test('youtube live_chat popout covered by a saved video/handle tab', async () => {
    const yt = { id: 'a', twitch: '', kick: '', youtube: 'https://www.youtube.com/watch?v=jfKfPfyJRdk' }
    const { f, btn } = await boot({ ...shapes[4][1], channels: [yt] })
    expect(f.st().currentTab).toBe('a')
    expect(btn.style.display).toBe('none')
  })
})

describe('popout windows: a popout never persists or restores the liveChannel override', () => {
  test('a stored override does not reach a youtube popout', async () => {
    const { f } = await boot({ ...shapes[4][1], channels: saved, stored: { liveChannel: 'zq7', activeTab: 'zq7' } })
    expect(f.st().liveChannel).toBe(null)
    expect(f.st().currentTab).toBe('live')
  })
  test('the uncovered temp tab selection is a pick of "live" (persisted), liveChannel is not', async () => {
    const { persisted } = await boot({ ...shapes[0][1], channels: saved })
    expect(persisted.some(([k]) => k === 'liveChannel')).toBe(false)
  })
  test('source: no stored-override restore, no override save', () => {
    expect(main).not.toContain("saveUiSetting('liveChannel'")
    expect(main).not.toContain('liveChannel = stored.ui_settings.liveChannel')
  })
})

describe('popout windows: keep tab', () => {
  test('keeps the popout channel with the host platform', async () => {
    for (const [host, path] of [
      ['kick', '/popout/strm_2/chat'],
      ['twitch', '/popout/strm_2/chat'],
    ]) {
      const r = popout({ host, path, channels: saved })
      await r.f.loadActiveTab()
      r.f.bootSwitch()
      expect(r.f.liveTabShown()).toBe(true)
      await r.f.keepLiveTab()
      expect(r.persisted.filter(([k]) => k === 'keep')).toEqual([['keep', 'strm_2', host]])
    }
  })
})

describe('popout wiring', () => {
  test("kick popout detection is the mount route's own rule (kick serves /popout/<ch>/chat only)", () => {
    expect(main).toContain('isPopout = isKickPopout(location.pathname)')
  })
  test('the panel popout button opens the host platform popout url the shapes above boot from', () => {
    const pa = read('../src/multichat/panel-actions.js')
    expect(pa).toContain('https://www.twitch.tv/popout/${ctx.twitch}/chat?popout=')
    expect(pa).toContain('https://kick.com/popout/${ctx.kick}/chat')
    expect(pa).toContain('/live_chat')
  })
  test('a youtube popout boots through liveTarget, not a bare "live"', () => {
    expect(main).toContain('if (isYtPopout) return liveTarget()')
  })
})
