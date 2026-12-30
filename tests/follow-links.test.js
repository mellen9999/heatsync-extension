// "follow on twitch" / "follow on kick" / "subscribe on youtube": a link to the streamer's own page, shown only for a
// platform the card knows, built only from a name that is a real name on that platform. nothing is sent anywhere.
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const SRC = (f) => readFileSync(join(ROOT, 'src', f), 'utf8')
const EN = JSON.parse(SRC('_locales/en/messages.json'))
const t = (k) => EN[k]?.message ?? k

const el = { dataset: {} }
const doc = { createElement: (tag) => (tag === 'a' ? el : null) }
const L = new Function(
  't',
  'document',
  `${SRC('multichat/follow-links.js')}\nreturn { followLinkUrl, followLinksOf, followLinkForRoom, followLinkEl, followersRefusedNote, followLinkOfSend }`,
)(t, doc)

const urls = (p) => L.followLinksOf(p).map((l) => `${l.platform} ${l.label} ${l.url}`)

describe('the links a card offers', () => {
  test('only the platforms the streamer has, in the card order', () => {
    expect(urls({ twitch_username: 'zq7', kick_username: 'zq_7', youtube_channel_id: `UC${'a'.repeat(22)}` })).toEqual([
      'twitch follow on twitch https://www.twitch.tv/zq7',
      'kick follow on kick https://kick.com/zq_7',
      `youtube subscribe on youtube https://www.youtube.com/channel/UC${'a'.repeat(22)}?sub_confirmation=1`,
    ])
    expect(urls({ kick_username: 'zq7' })).toEqual(['kick follow on kick https://kick.com/zq7'])
    expect(urls({ twitch_username: 'zq7' })).toEqual(['twitch follow on twitch https://www.twitch.tv/zq7'])
    expect(urls({ youtube_username: '@zq7' })).toEqual([
      'youtube subscribe on youtube https://www.youtube.com/@zq7?sub_confirmation=1',
    ])
    expect(urls({})).toEqual([])
    expect(urls(null)).toEqual([])
    expect(urls({ error: 'x', twitch_username: 'zq7' })).toEqual([])
  })

  test('the name the card was opened on counts for its own platform, a twitch or kick chatter has a channel there', () => {
    const own = (platform, username) => L.followLinksOf(null, { platform, username }).map((l) => l.url)
    expect(own('twitch', 'zq7')).toEqual(['https://www.twitch.tv/zq7'])
    expect(own('kick', 'zq-7')).toEqual(['https://kick.com/zq-7'])
    expect(own('yt', 'Some Display Name')).toEqual([]) // a youtube chatter's name is not a channel
    expect(own('twitch', 'not a login')).toEqual([])
    // the profile's own channel wins over the name it was opened on, and the other platforms still come
    expect(
      L.followLinksOf({ twitch_username: 'real', kick_username: 'k' }, { platform: 'twitch', username: 'zq7' }).map(
        (l) => l.url,
      ),
    ).toEqual(['https://www.twitch.tv/real', 'https://kick.com/k'])
    // an error profile has no channels of its own, only the opened name
    expect(
      L.followLinksOf({ error: true, twitch_username: 'x' }, { platform: 'kick', username: 'zq7' }).map((l) => l.url),
    ).toEqual(['https://kick.com/zq7'])
  })

  test('the card’s display identity wins, like the card’s own address row', () => {
    expect(urls({ twitch_username: 'old', display_identity: { twitch: 'new' } })).toEqual([
      'twitch follow on twitch https://www.twitch.tv/new',
    ])
  })

  test('a youtube channel id is the stable page; a kick profile’s listed youtube address is read back, not copied', () => {
    expect(urls({ youtube_channel_id: `UC${'b'.repeat(22)}`, youtube_username: 'x' })[0]).toContain('/channel/UC')
    expect(urls({ _kick_socials: { youtube: 'https://www.youtube.com/@zq7' } })).toEqual([
      'youtube subscribe on youtube https://www.youtube.com/@zq7?sub_confirmation=1',
    ])
    expect(urls({ _kick_socials: { youtube: `https://youtube.com/channel/UC${'c'.repeat(22)}/` } })[0]).toContain(
      '/channel/UC',
    )
    for (const bad of [
      'https://evil.example/@zq7',
      'javascript:alert(1)',
      'https://www.youtube.com/watch?v=x',
      'https://www.youtube.com/@a/b',
      'zq7',
    ])
      expect(urls({ _kick_socials: { youtube: bad } })).toEqual([])
  })

  test('a name that is not a name on that platform is no link, never a link built from raw text', () => {
    for (const bad of ['', ' ', 'a b', 'a/b', '../x', 'a?x=1', 'a#x', '<script>', 'x'.repeat(26), 'a\nb', '"><a'])
      expect(L.followLinkUrl('twitch', bad)).toBe('')
    for (const bad of ['', 'a/b', '-lead', 'a b', '..', 'x'.repeat(61), 'a?b', 'a%2Fb'])
      expect(L.followLinkUrl('kick', bad)).toBe('')
    for (const bad of ['', 'a/b', '@', '@@x', 'a b', '<x>', 'x'.repeat(61)])
      expect(L.followLinkUrl('youtube', bad)).toBe('')
    expect(L.followLinkUrl('twitter', 'zq7')).toBe('')
    expect(L.followLinkUrl('twitch', 42)).toBe('')
    // a handle with a letter outside ascii is still a handle, and is encoded
    expect(L.followLinkUrl('youtube', 'zé')).toBe('https://www.youtube.com/@z%C3%A9?sub_confirmation=1')
  })
})

describe('the link element', () => {
  test('a normal anchor, a new tab, no handle back to this page', () => {
    L.followLinkEl(L.followLinksOf({ twitch_username: 'zq7' })[0], 'hs-card-action')
    expect(el.href).toBe('https://www.twitch.tv/zq7')
    expect(el.target).toBe('_blank')
    expect(el.rel).toBe('noopener noreferrer')
    expect(el.textContent).toBe('follow on twitch')
    expect(el.className).toBe('hs-card-action')
    expect(el.dataset.hsFollowLink).toBe('twitch')
  })
})

describe('a followers-only refusal', () => {
  test('a room names its own page', () => {
    expect(L.followLinkForRoom('twitch', '#ZQ7')?.url).toBe('https://www.twitch.tv/zq7') // a room name, any case
    expect(L.followLinkForRoom('twitch', 'zq7')?.url).toBe('https://www.twitch.tv/zq7')
    expect(L.followLinkForRoom('kick', 'zq-7')?.url).toBe('https://kick.com/zq-7')
    expect(L.followLinkForRoom('kick', '')).toBeNull()
  })

  test('a failed line kick refused remembers the room it was for, by its send id', () => {
    L.followersRefusedNote('send-1', 'zq7')
    expect(L.followLinkOfSend('send-1')?.url).toBe('https://kick.com/zq7')
    expect(L.followLinkOfSend('send-2')).toBeNull()
    L.followersRefusedNote('send-3', 'a/b') // not a slug: nothing remembered
    expect(L.followLinkOfSend('send-3')).toBeNull()
    for (let i = 0; i < 80; i++) L.followersRefusedNote(`bulk-${i}`, 'zq7')
    expect(L.followLinkOfSend('send-1')).toBeNull() // bounded
  })
})

describe('where it is wired', () => {
  const CARD = SRC('multichat/profile-card.js')
  const NOTIFS = SRC('multichat/notifs.js')
  test('the card puts the links in its action row, as links', () => {
    expect(CARD).toContain('followLinksOf(data, activeProfileCard)')
    expect(CARD).toContain("followLinkEl(link, 'hs-card-action')")
    // a plain anchor has no data-hs-card-action, so the card's own click handler never takes it
    expect(SRC('multichat/follow-links.js')).not.toContain('hsCardAction')
  })
  test('twitch’s followers-only notices carry the link, with the toast’s own words', () => {
    const irc = SRC('multichat/auth-irc.js')
    expect(irc).toContain("msgId.startsWith('msg_followersonly')")
    expect(irc).toContain("showToast(t(TWITCH_SEND_REJECT_NOTICES.get(msgId)), 'error', follow)")
    expect(SRC('multichat/tooltips.js')).toContain("HsNotifs.emit('follow-needed'")
    expect(NOTIFS).toContain("registerType('follow-needed'")
  })
  test('kick’s followers-only refusal marks the line, and the failed-send toast and row carry the link', () => {
    expect(SRC('multichat/kick-send.js')).toContain("lock.cause === 'followers'")
    expect(NOTIFS).toContain('followLinkOfSend(globalThis.__hsPendingSends?.get(data.synthId)?.sendId)')
    expect(SRC('multichat/send-mark.js')).toContain('followLinkOfSend(entry.sendId)')
  })
  test('nothing here asks the account or the network', () => {
    const own = SRC('multichat/follow-links.js')
    expect(own).not.toMatch(/fetch|apiFetch|sendMessage|storage|permissions/)
  })
})

describe('the words', () => {
  const LOCALES = ['content_card_follow_twitch', 'content_card_follow_kick', 'content_card_subscribe_youtube']
  const dirs = readdirSync(join(ROOT, 'src', '_locales'))
  test('all 34 locales carry all three, with the platform name left as it is', () => {
    expect(dirs.length).toBe(34)
    const plat = {
      content_card_follow_twitch: 'twitch',
      content_card_follow_kick: 'kick',
      content_card_subscribe_youtube: 'youtube',
    }
    for (const d of dirs) {
      const m = JSON.parse(SRC(`_locales/${d}/messages.json`))
      for (const k of LOCALES) {
        expect(m[k]?.message, `${d} ${k}`).toBeTruthy()
        expect(m[k].message, `${d} ${k}`).toContain(plat[k])
      }
    }
  })
  test('english is the house copy, lowercase', () => {
    expect(EN.content_card_follow_twitch.message).toBe('follow on twitch')
    expect(EN.content_card_follow_kick.message).toBe('follow on kick')
    expect(EN.content_card_subscribe_youtube.message).toBe('subscribe on youtube')
  })
})
