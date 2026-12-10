/**
 * Per-tab ping mute (the site's tab-ping-mute.js, the desktop app's tab mute): a muted tab still highlights and
 * lands in the mentions list, but its @s and word alerts make no sound, title flash or desktop notice (the
 * screen-reader line still speaks). Every ping path asks the one isPingMuted (src/multichat/ping-mute.js). The real files,
 * cut out of the shipped source and run against stubs.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ytSlotUrl } from '../src/lib/utils.js'

const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const PING_MUTE = read('ping-mute.js')
const MENTIONS = read('mentions.js')
const STREAMER = read('streamer.js')
const SOUNDS = read('sounds.js')
const MGMT = read('channel-mgmt.js')
// the ext's own youtube handle reader, cut out of the shipped source
const STATE = read('main-state.js')
const YT_HANDLE = STATE.slice(
  STATE.indexOf('const tabYtHandle ='),
  STATE.indexOf('\n', STATE.indexOf('const tabYtHandle =')),
)
const slice = (src, name) => {
  const at = src.indexOf(`function ${name}(`)
  expect(at, `${name} not found`).toBeGreaterThan(-1)
  return src.slice(at, src.indexOf('\n}\n', at) + 3)
}

const tab = (over) => ({ id: 'a', twitch: 'alice', kick: '', youtube: '', ...over })
const muted = (config, where) =>
  new Function('ytSlotUrl', 'config', `${YT_HANDLE}\n${PING_MUTE}\nreturn isPingMuted(${JSON.stringify(where)})`)(
    ytSlotUrl,
    config,
  )

describe('which lines a muted tab silences', () => {
  test('a muted tab is silent, an unmuted one is not', () => {
    expect(muted({ channels: [tab({ pingMuted: true })] }, { platform: 'twitch', channel: 'alice' })).toBe(true)
    expect(muted({ channels: [tab({ pingMuted: false })] }, { platform: 'twitch', channel: 'alice' })).toBe(false)
    expect(muted({ channels: [tab()] }, { platform: 'twitch', channel: 'alice' })).toBe(false)
  })
  test('another channel is not affected, and the name is read in any case', () => {
    const config = { channels: [tab({ pingMuted: true }), tab({ id: 'b', twitch: 'bob' })] }
    expect(muted(config, { platform: 'twitch', channel: 'bob' })).toBe(false)
    expect(muted(config, { platform: 'twitch', channel: 'ALICE' })).toBe(true)
  })
  test('a merged tab is muted on every platform it holds', () => {
    const config = { channels: [tab({ kick: 'alicek', youtube: '@aliceyt', pingMuted: true })] }
    expect(muted(config, { platform: 'twitch', channel: 'alice' })).toBe(true)
    expect(muted(config, { platform: 'kick', channel: 'alicek' })).toBe(true)
    expect(muted(config, { tabId: 'a', platform: 'youtube', channel: 'youtube' })).toBe(true)
  })
  test('the same channel in two tabs is quiet only when both are muted', () => {
    const two = (a, b) => ({ channels: [tab({ pingMuted: a }), tab({ id: 'a2', pingMuted: b })] })
    expect(muted(two(true, true), { platform: 'twitch', channel: 'alice' })).toBe(true)
    expect(muted(two(true, false), { platform: 'twitch', channel: 'alice' })).toBe(false)
  })
  test('one youtube channel stored in two shapes is one channel', () => {
    const yt = (id, youtube, pingMuted) => ({ id, twitch: '', kick: '', youtube, pingMuted })
    const where = { tabId: 'a', platform: 'youtube', channel: 'youtube' }
    const mixed = { channels: [yt('a', '@Name', true), yt('b', 'https://youtube.com/@name', false)] }
    expect(muted(mixed, where)).toBe(false)
    const both = { channels: [yt('a', '@Name', true), yt('b', 'https://www.youtube.com/@name', true)] }
    expect(muted(both, where)).toBe(true)
  })
  test.each([['false'], [1], [null], ['true'], [0]])('a synced pingMuted of %p is not muted', (v) => {
    expect(muted({ channels: [tab({ pingMuted: v })] }, { platform: 'twitch', channel: 'alice' })).toBe(false)
  })
  test('no tab, no channel or a broken list never mutes', () => {
    expect(muted({ channels: [] }, { platform: 'twitch', channel: 'alice' })).toBe(false)
    expect(muted({ channels: [tab({ pingMuted: true })] }, {})).toBe(false)
    expect(muted({ channels: null }, { platform: 'twitch', channel: 'alice' })).toBe(false)
    expect(muted({ channels: [tab({ pingMuted: 'yes' })] }, { platform: 'twitch', channel: 'alice' })).toBe(false)
  })
})

describe('notifyMention', () => {
  // streamer mode is the real decision (streamer.js carved in), settings hydrated, the mode as given
  function load(config, { streamerMode = false } = {}) {
    const fired = { sound: 0, flash: 0, notice: 0, sr: 0 }
    const seen = { audio: 0, body: null }
    const g = {
      config,
      _settingsHydrated: true,
      getSetting: (k) => (k === 'hs_streamer_mode' ? streamerMode : false),
      SFX_CUSTOM: 'custom',
      SFX_PRESETS: { ping: {} },
      SFX_THROTTLE_MS: 0,
      _sfxLast: { mention: 0, rule: 0 },
      _sfxGetCtx: () => {
        seen.audio++
        return null
      },
      ytSlotUrl,
      srAnnounceMention: () => fired.sr++,
      document: { hasFocus: () => false },
      mentionSoundWhen: 'away',
      mentionSoundVolume: 0.3,
      mentionTitleFlash: true,
      notificationsEnabled: true,
      playMentionPing: () => {
        fired.sound++
        return g.sfxPlay({ name: 'ping', volume: 0.3 }, 'mention', false)
      },
      _titleFlashStart: () => fired.flash++,
      truncateSafe: (s) => s,
      resolveNotifIcon: () => Promise.resolve(''),
      fireNotification: (_title, body) => {
        fired.notice++
        seen.body = body
      },
    }
    const names = Object.keys(g)
    const real = new Function(
      ...names,
      `let streamerUnknown = false\n${slice(STREAMER, 'streamerOn')}${slice(STREAMER, 'streamerPopupBody')}${slice(STREAMER, 'streamerSoundMuted')}${SOUNDS.slice(SOUNDS.indexOf('async function sfxPlay('), SOUNDS.indexOf('\n}\n', SOUNDS.indexOf('async function sfxPlay(')) + 3)}\nreturn { streamerOn, streamerPopupBody, streamerSoundMuted, sfxPlay }`,
    )(...names.map((n) => g[n]))
    Object.assign(g, real)
    const names2 = Object.keys(g)
    const notifyMention = new Function(
      ...names2,
      `${YT_HANDLE}\n${PING_MUTE}\n${slice(MENTIONS, 'notifyMention')}\nreturn notifyMention`,
    )(...names2.map((n) => g[n]))
    return { notifyMention, fired, seen }
  }
  const line = { user: 'bob', text: 'hi @me', platform: 'twitch', channel: 'alice' }
  const settle = () => new Promise((r) => setTimeout(r, 0))

  test('an unmuted tab plays the sound, flashes the title, shows the notice, tells the screen reader', async () => {
    const { notifyMention, fired } = load({ channels: [tab()] })
    notifyMention(line)
    await settle()
    expect(fired).toEqual({ sound: 1, flash: 1, notice: 1, sr: 1 })
  })
  test('a muted tab plays no sound, flashes nothing, shows no notice (the screen-reader mode still says it)', async () => {
    const { notifyMention, fired } = load({ channels: [tab({ pingMuted: true })] })
    notifyMention(line)
    await settle()
    expect(fired).toEqual({ sound: 0, flash: 0, notice: 0, sr: 1 })
  })
  test("a merged tab's kick line, and a youtube line by its tab id, are muted too", async () => {
    const { notifyMention, fired } = load({ channels: [tab({ kick: 'alicek', youtube: '@aliceyt', pingMuted: true })] })
    notifyMention({ ...line, platform: 'kick', channel: 'alicek' })
    notifyMention({ ...line, platform: 'youtube', channel: 'youtube' }, false, 'a')
    await settle()
    expect(fired).toEqual({ sound: 0, flash: 0, notice: 0, sr: 2 })
  })
  test('a line from an unmuted tab still pings while another tab is muted', async () => {
    const { notifyMention, fired } = load({ channels: [tab({ pingMuted: true }), tab({ id: 'b', twitch: 'bob2' })] })
    notifyMention({ ...line, channel: 'bob2' })
    await settle()
    expect(fired.sound).toBe(1)
  })
  test('streamer mode on: an unmuted tab makes no sound and its popup has no body', async () => {
    const { notifyMention, fired, seen } = load({ channels: [tab()] }, { streamerMode: true })
    notifyMention(line)
    await settle()
    expect(seen.audio).toBe(0)
    expect(fired.notice).toBe(1)
    expect(seen.body).toBe('')
  })
  test('streamer mode off: the same mention reaches the audio engine and its popup carries the words', async () => {
    const { notifyMention, seen } = load({ channels: [tab()] })
    notifyMention(line)
    await settle()
    expect(seen.audio).toBe(1)
    expect(seen.body).toBe('hi @me')
  })
})

describe('the edit panel row and keeping it', () => {
  function row(ch) {
    const saved = []
    const el = () => {
      const e = { style: {}, children: [], listeners: {}, attrs: {} }
      e.appendChild = (c) => e.children.push(c)
      e.addEventListener = (n, f) => (e.listeners[n] = f)
      e.setAttribute = (k, v) => (e.attrs[k] = v)
      return e
    }
    const g = {
      document: { createElement: el },
      t: (k) => k,
      makeMcBtn: (text) => ({ ...el(), textContent: text }),
      saveConfig: () => saved.push(JSON.stringify(ch)),
    }
    const names = Object.keys(g)
    const make = new Function(...names, `${slice(MGMT, 'makePingMuteRow')}\nreturn makePingMuteRow`)(
      ...names.map((n) => g[n]),
    )
    const r = make(ch)
    return { btn: r.children[1], label: r.children[0], saved }
  }
  test('one row, worded like the site, off until pressed', () => {
    const ch = tab()
    const { btn, label } = row(ch)
    expect(label.textContent).toBe('mc_cfg_ping_mute')
    expect(btn.textContent).toBe('mc_cm_off')
  })
  test('the button has a name of its own and says whether it is pressed', () => {
    const ch = tab()
    const { btn } = row(ch)
    expect(btn.attrs['aria-label']).toBe('mc_cfg_ping_mute')
    expect(btn.attrs['aria-pressed']).toBe('false')
    btn.listeners.click()
    expect(btn.attrs['aria-pressed']).toBe('true')
  })
  test('pressing it saves the tab muted, again unmuted (false is kept so an unmute beats a stale copy)', () => {
    const ch = tab()
    const { btn, saved } = row(ch)
    btn.listeners.click()
    expect(ch.pingMuted).toBe(true)
    expect(btn.textContent).toBe('mc_cm_on')
    btn.listeners.click()
    expect(ch.pingMuted).toBe(false)
    expect(saved.length).toBe(2)
  })
  test('it survives a reload: the saved tab list says muted, and the matcher reads it', () => {
    const ch = tab()
    const { btn, saved } = row(ch)
    btn.listeners.click()
    const reloaded = { channels: [JSON.parse(saved[0])] }
    expect(muted(reloaded, { platform: 'twitch', channel: 'alice' })).toBe(true)
  })
  test('the tab edit form carries the row, and the tab menu does not', () => {
    expect(slice(MGMT, 'showEditChannelForm')).toContain('makePingMuteRow(ch)')
    expect(MGMT.match(/makePingMuteRow\(/g).length).toBe(2)
  })
})

describe('every ping path asks the one question', () => {
  test('the rule sounds, on twitch, kick and youtube', () => {
    const main = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main.js'), 'utf8')
    const social = read('social.js')
    expect(main).toMatch(/_frTw\?\.sound &&\s+senderMayPing\(msg\) &&\s+!isPingMuted\(\{ platform: 'twitch'/)
    expect(main).toMatch(/_frKi\?\.sound &&\s+senderMayPing\(msg\) &&\s+!isPingMuted\(\{ platform: 'kick'/)
    expect(social).toMatch(/_frYt\?\.sound &&\s+senderMayPing\(ytMsg\) &&\s+!isPingMuted\(\{ tabId: targetChannelId/)
  })
  test('the youtube handler hands notifyMention its tab', () => {
    expect(read('social.js')).toContain('notifyMention(ytMsg, _mentRule, targetChannelId)')
  })
})
