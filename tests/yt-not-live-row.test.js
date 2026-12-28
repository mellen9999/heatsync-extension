/**
 * "youtube: not live right now" is a dim gray row in the tab, no fill, the [Y] mark kept, said once: the desktop
 * app's look (net_events.rs YtStatus). A repeated not-live answer adds nothing; another status clears it.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { platformMarkHtml } from '../src/lib/palette.js'

const SOCIAL = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'social.js'), 'utf8')
const EN = JSON.parse(readFileSync(join(import.meta.dir, '..', 'src', '_locales', 'en', 'messages.json'), 'utf8'))
const win = new Window()
const doc = win.document
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const at = SOCIAL.indexOf('function ytNotLiveRow(')
const ytNotLiveRow = new Function(
  'document',
  'escapeHtml',
  `${SOCIAL.slice(at, SOCIAL.indexOf('\n}\n', at) + 3)}; return ytNotLiveRow`,
)(doc, escapeHtml)
const mark = platformMarkHtml('youtube', { enabled: true, host: 'twitch' })

test('the copy is the desktop app\'s words, lowercase', () => {
  expect(EN.mc_social_yt_not_live.message).toBe('youtube: not live right now')
})

test('a not-live row reads [Y] then the words, in the dim gray token, with no fill', () => {
  const box = doc.createElement('div')
  const row = ytNotLiveRow(box, 'yt1', mark, EN.mc_social_yt_not_live.message)
  expect(row.textContent).toBe('[Y]youtube: not live right now')
  expect(row.style.color).toBe('var(--hs-dim)')
  expect(row.style.background).toBe('')
  expect(row.style.backgroundColor).toBe('')
  expect(row.className).toBe('hs-mc-empty')
  expect(row.className).not.toMatch(/hs-fill|hs-filled/)
  expect(row.querySelector('.hs-mc-pb-yt')).not.toBeNull()
})

test('it shows once: a second not-live adds nothing, another status lets it come back', () => {
  const box = doc.createElement('div')
  const words = EN.mc_social_yt_not_live.message
  expect(ytNotLiveRow(box, 'yt1', mark, words)).not.toBeNull()
  expect(ytNotLiveRow(box, 'yt1', mark, words)).toBeNull()
  expect(ytNotLiveRow(box, 'yt1', mark, words)).toBeNull()
  expect(box.querySelectorAll('[data-hs-yt-state="not-live"]').length).toBe(1)
  box.querySelector('[data-hs-yt-status]').remove() // connected / ended clears the row
  expect(ytNotLiveRow(box, 'yt1', mark, words)).not.toBeNull()
})

test('it takes the place of an older yt-status row, and the answer is wired to it', () => {
  const box = doc.createElement('div')
  const old = doc.createElement('div')
  old.className = 'hs-mc-empty'
  old.dataset.hsYtStatus = '1'
  old.textContent = 'youtube: relay is full, retrying later'
  box.appendChild(old)
  ytNotLiveRow(box, 'yt1', mark, 'youtube: not live right now')
  expect(box.querySelectorAll('[data-hs-yt-status]').length).toBe(1)
  expect(box.textContent).not.toContain('relay is full')
  expect(SOCIAL).toContain("if (msg.status === 'not-live') {")
  expect(SOCIAL).toContain("ytNotLiveRow(msgsEl, targetChannelId, mark, t('mc_social_yt_not_live'))")
})

