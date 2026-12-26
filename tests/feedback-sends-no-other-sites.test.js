/** a feedback report names the page it was written on only when that page is a chat site, and never its query or hash */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const POPUP = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'popup.js'), 'utf8')
const start = POPUP.indexOf("  fbSend.addEventListener('click'")
const HANDLER = POPUP.slice(start, POPUP.indexOf('  // Lite mode removed', start))

async function sendFrom(tabUrl) {
  let press
  let sent
  const fbSend = {
    addEventListener: (_, f) => {
      press = f
    },
  }
  const browser = {
    tabs: { query: async () => [{ url: tabUrl }] },
    runtime: {
      sendMessage: async (m) => {
        sent = m
        return { ok: false }
      },
    },
  }
  new Function('fbSend', 'fbText', 'fbStatus', 'fbPane', 'fbKind', 't', 'browser', 'chrome', 'navigator', HANDLER)(
    fbSend,
    { value: 'it broke' },
    {},
    {},
    'bug',
    (k) => k,
    browser,
    { runtime: { getManifest: () => ({ version: '1.0.0' }) } },
    { userAgent: 'agent' },
  )
  await press()
  return sent.context
}

describe('the page address on a feedback report', () => {
  const none = { version: '1.0.0', ua: 'agent' }

  test('another site sends no address and no platform', async () => {
    for (const url of [
      'https://bank.example/account?id=1',
      'https://example.org/?ref=twitch.tv',
      'https://nottwitch.tv/somebody',
      'https://twitch.tv.example.org/somebody',
      'chrome://settings/',
      undefined,
    ]) {
      expect(await sendFrom(url)).toEqual(none)
    }
  })

  test('a chat site sends origin and path only, with its platform', async () => {
    for (const [from, url, platform] of [
      ['https://www.twitch.tv/somebody?referrer=x#top', 'https://www.twitch.tv/somebody', 'twitch'],
      ['https://kick.com/somebody?t=1', 'https://kick.com/somebody', 'kick'],
      ['https://www.youtube.com/watch?v=abc123&t=9#c', 'https://www.youtube.com/watch', 'youtube'],
      ['https://dashboard.twitch.tv/u/somebody/home', 'https://dashboard.twitch.tv/u/somebody/home', 'twitch'],
    ]) {
      expect(await sendFrom(from)).toEqual({ ...none, url, platform })
    }
  })
})
