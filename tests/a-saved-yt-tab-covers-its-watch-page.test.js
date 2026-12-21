import { describe, expect, test } from 'bun:test'
import { ytSlotUrl } from '../src/lib/utils.js'
import { mainSource } from './main-src.js'

// a youtube watch page whose stream belongs to a saved tab reuses that tab: no second temp "live" tab.
// the page carries one id (the video, a resolved display name), the saved leg another (@handle, bare handle,
// UC id, a watch url of an older stream), so the match has to bridge them. fixtures only, no real channels.
const UC = 'UCaaaaaaaaaaaaaaaaaaaaaa'
const OTHER_UC = 'UCbbbbbbbbbbbbbbbbbbbbbb'
const VID = 'vvvvvvvvvvv'
const OLD_VID = 'ooooooooooo'

const main = mainSource()
const block = main.slice(
  main.indexOf('/** The saved tab that already shows the page channel'),
  main.indexOf('/** Query background script for all channels'),
)

// bg answers: yt_identify {videoId|handle, wantUc} and yt_channel_handle {videoId}
const bgFor = (world) => async (m) => {
  if (m.type === 'yt_channel_handle') return { handle: world.vidHandle?.[m.videoId] || null }
  const handle = (m.handle || world.vidHandle?.[m.videoId] || '').toLowerCase() || null
  return { handle, uc: handle && m.wantUc ? world.uc?.[handle] || null : null }
}

function page(o) {
  const env = {
    channels: [],
    ytName: '',
    path: '/watch',
    search: `?v=${VID}`,
    cur: VID,
    world: { vidHandle: { [VID]: 'drfixture', [OLD_VID]: 'drfixture' }, uc: { drfixture: UC } },
    ...o,
  }
  const asked = []
  const f = new Function(
    'env',
    'asked',
    'ytSlotUrl',
    'bgFor',
    `
    const hostPlatform = 'yt'
    let currentTab = 'live'
    let _bouncedFromLive = ''
    let _autoSwitching = false
    let _keepingLive = false
    let _liveSyncArmed = true
    let liveChannel = null
    let _autoYtVideoId = env.autoVid || null
    const hiddenTabs = new Set()
    const config = { channels: env.channels }
    const location = { pathname: env.path, search: env.search }
    const youtubeLinks = new Map([['__live_yt_auto__', { channelName: env.ytName }], ...(env.links || [])])
    const ytSubscribedUrls = new Map()
    const tabBarElement = { querySelector: () => ({ style: {}, classList: { add() {} } }) }
    const mcRowOwner = (id) => id
    const t = (k) => k
    const getLiveChannel = () => env.cur
    const getCurrentChannel = () => env.cur
    const getLivePlatformNames = () => ({ twitch: '', kick: '', youtube: '' })
    const parseYoutubeChannelType = (p, s) => (/^\\/@/.test(p) ? 'handle' : /^\\/channel\\//.test(p) ? 'channel' : /v=/.test(s) ? 'video' : null)
    const ytHandleLiveUrl = () => ''
    const send = bgFor(env.world)
    const safeSendMessage = (m) => { asked.push(m); return send(m) }
    const switchTab = (id) => { currentTab = id }
    const resolveLiveCandidateToTab = async () => {}
    const bootActiveTab = () => 'live'
    const _savedActiveTab = 'live'
    const vodSync = () => {}
    ${block}
    return { liveCoverId, liveTabShown, syncLiveTab, ytLegKeys, ytLegCovers, ytWhoRefresh: typeof ytWhoRefresh === 'function' ? ytWhoRefresh : async () => false, st: () => currentTab }
  `,
  )(env, asked, ytSlotUrl, bgFor)
  return { f, asked }
}

// the page's own read has landed (what syncLiveTab starts on every nav and status echo)
const settled = async (p) => {
  while (await p.f.ytWhoRefresh()) {}
}

describe('the page read carries another key than the saved leg', () => {
  test('saved by @handle url, page is a watch url', async () => {
    const p = page({ channels: [{ id: 'dr', youtube: 'https://www.youtube.com/@DrFixture/live' }] })
    await settled(p)
    expect(p.f.liveCoverId()).toBe('dr')
    expect(p.f.liveTabShown()).toBe(false)
  })
  test('saved by UC channel id, page is a watch url', async () => {
    const p = page({ channels: [{ id: 'dr', youtube: `https://www.youtube.com/channel/${UC}/live` }] })
    await settled(p)
    expect(p.f.liveCoverId()).toBe('dr')
  })
  test('saved as a bare UC id (the site syncs these)', async () => {
    const p = page({ channels: [{ id: 'dr', youtube: UC }] })
    await settled(p)
    expect(p.f.liveCoverId()).toBe('dr')
  })
  test('saved as a bare handle and as @handle', async () => {
    for (const youtube of ['drfixture', '@DrFixture']) {
      const p = page({ channels: [{ id: 'dr', youtube }] })
      await settled(p)
      expect(p.f.liveCoverId()).toBe('dr')
    }
  })
  test("a merged tab's youtube leg covers it, whatever its twitch and kick legs are", async () => {
    const p = page({
      channels: [{ id: 'dr', twitch: 'drfix_t', kick: 'drfix_k', youtube: 'https://youtube.com/@drfixture' }],
    })
    await settled(p)
    expect(p.f.liveCoverId()).toBe('dr')
  })
  test('saved from an older stream: a watch url of another video by the same channel', async () => {
    const p = page({ channels: [{ id: 'dr', youtube: `https://www.youtube.com/watch?v=${OLD_VID}` }] })
    await settled(p)
    expect(p.f.liveCoverId()).toBe('dr')
  })
  test('the page is a /channel/UC.../live url and the saved leg is an @handle', async () => {
    const p = page({
      path: `/channel/${UC}/live`,
      search: '',
      cur: UC,
      channels: [{ id: 'dr', youtube: 'https://www.youtube.com/@drfixture/live' }],
    })
    await settled(p)
    expect(p.f.liveCoverId()).toBe('dr')
  })
  test('the page is /@handle/live and the saved leg is a UC id', async () => {
    const p = page({
      path: '/@drfixture/live',
      search: '',
      cur: 'drfixture',
      channels: [{ id: 'dr', youtube: UC }],
    })
    await settled(p)
    expect(p.f.liveCoverId()).toBe('dr')
  })
  test('the stream resolved a display name with a space and a capital: it is the handle', () => {
    const p = page({ ytName: 'Dr Fixture', channels: [{ id: 'dr', youtube: '@drfixture' }] })
    expect(p.f.liveCoverId()).toBe('dr') // before any lookup lands
  })
  test('a tab whose own resolved name is the page handle covers it', () => {
    const p = page({
      ytName: 'Dr Fixture',
      channels: [{ id: 'dr', youtube: `https://www.youtube.com/watch?v=${OLD_VID}` }],
      links: [['dr', { channelName: 'drfixture' }]],
    })
    expect(p.f.liveCoverId()).toBe('dr')
  })
  test('the cover lands the live tab on the saved one, never leaves a second tab on the bar', async () => {
    const p = page({ channels: [{ id: 'dr', youtube: UC }] })
    expect(p.f.liveTabShown()).toBe(true) // not known yet
    await settled(p)
    p.f.syncLiveTab()
    expect(p.f.liveTabShown()).toBe(false)
    expect(p.f.st()).toBe('dr')
  })
})

describe('never covers the wrong channel', () => {
  test('another handle, another UC id, another video', async () => {
    const p = page({
      channels: [
        { id: 'a', youtube: 'https://www.youtube.com/@someoneelse/live' },
        { id: 'b', youtube: `https://www.youtube.com/channel/${OTHER_UC}/live` },
        { id: 'c', youtube: 'https://www.youtube.com/watch?v=zzzzzzzzzzz' },
      ],
    })
    await settled(p)
    expect(p.f.liveCoverId()).toBe(null)
    expect(p.f.liveTabShown()).toBe(true)
  })
  test('a same-name twitch or kick tab does not cover a youtube page', async () => {
    const p = page({ channels: [{ id: 'dr', twitch: 'drfixture', kick: 'drfixture', youtube: '' }] })
    await settled(p)
    expect(p.f.liveCoverId()).toBe(null)
  })
  test('lookups that fail leave the temp tab, and ask again next time', async () => {
    const p = page({ world: {}, channels: [{ id: 'dr', youtube: UC }] })
    await settled(p)
    expect(p.f.liveCoverId()).toBe(null)
  })
  test('no scrape for the channel id unless a saved leg is saved by id', async () => {
    const p = page({ channels: [{ id: 'dr', youtube: '@drfixture' }] })
    await settled(p)
    expect(p.asked.filter((m) => m.type === 'yt_identify').every((m) => !m.wantUc)).toBe(true)
  })
})

describe('the pure match', () => {
  const { ytLegKeys, ytLegCovers } = page().f
  const who = {
    vid: VID,
    handles: new Set(['drfixture']),
    ucs: new Set([UC]),
    vidHandle: new Map([[OLD_VID, 'drfixture']]),
  }
  test('keys of every saved shape', () => {
    expect(ytLegKeys('@DrFixture')).toEqual({ handle: 'drfixture', uc: '', vid: '' })
    expect(ytLegKeys(UC)).toEqual({ handle: '', uc: UC, vid: '' })
    expect(ytLegKeys(`https://www.youtube.com/watch?v=${VID}&pp=x`)).toEqual({ handle: '', uc: '', vid: VID })
    expect(ytLegKeys(`https://www.youtube.com/live/${VID}`).vid).toBe(VID)
    expect(ytLegKeys('https://evil.com/@x')).toEqual({ handle: '', uc: '', vid: '' })
    expect(ytLegKeys(null)).toEqual({ handle: '', uc: '', vid: '' })
  })
  test('covers on any shared id', () => {
    for (const s of [
      '@drfixture',
      UC,
      `https://www.youtube.com/watch?v=${VID}`,
      `https://www.youtube.com/watch?v=${OLD_VID}`,
    ]) {
      expect(ytLegCovers(s, who)).toBe(true)
    }
    for (const s of ['@other', OTHER_UC, 'https://www.youtube.com/watch?v=zzzzzzzzzzz', '', 'x y']) {
      expect(ytLegCovers(s, who)).toBe(false)
    }
  })
})
