/**
 * A youtube super sticker's address is checked before it goes into the page.
 *
 * The row wrote `<img src="${escapeHtml(m.sticker.url)}">` for whatever address the line carried: escaping keeps
 * the quote shut but not the address honest, so a hostile payload could point the image at a tracker or another
 * site's file. Only https on google's image hosts is drawn now (the site's rule, client/chat/notice-kind.js
 * ytStickerSrc); any other address leaves the row without a sticker, and the row stays.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-messages.js'), 'utf8')
const a = SRC.indexOf('const YT_STICKER_HOST')
const b = SRC.indexOf('function scheduleRenderMessages() {')
const ytStickerSrc = new Function(`${SRC.slice(a, b)}\nreturn ytStickerSrc`)()

describe('ytStickerSrc', () => {
  test('google image hosts over https are drawn, protocol-relative included', () => {
    for (const ok of [
      'https://lh3.googleusercontent.com/abc=s96',
      '//lh3.googleusercontent.com/abc=s96',
      'https://yt3.ggpht.com/x',
      'https://i.ytimg.com/s.png',
      'https://www.gstatic.com/s.png',
      'https://googleusercontent.com/x',
    ]) {
      expect(ytStickerSrc(ok), ok).toMatch(/^https:\/\//)
    }
    expect(ytStickerSrc('//lh3.googleusercontent.com/abc=s96')).toBe('https://lh3.googleusercontent.com/abc=s96')
  })

  test('every other address draws nothing', () => {
    for (const bad of [
      'http://lh3.googleusercontent.com/x',
      'javascript:alert(1)',
      'data:image/svg+xml,<svg onload=alert(1)>',
      'https://evil.example/x.png',
      'https://googleusercontent.com.evil.example/x',
      'https://evilgoogleusercontent.com/x',
      'https://lh3.googleusercontent.com@evil.example/x',
      'https://user:pw@lh3.googleusercontent.com/x',
      'https://evil.example/?u=lh3.googleusercontent.com',
      'ftp://lh3.googleusercontent.com/x',
      '/relative/path.png',
      'https://',
      '',
      '   ',
      null,
      undefined,
      42,
      { toString: () => 'https://lh3.googleusercontent.com/x' },
    ]) {
      expect(ytStickerSrc(bad), String(bad)).toBe('')
    }
  })

  test('the row builds the image only from the checked address', () => {
    expect(SRC).toMatch(
      /const stickerSrc = ytStickerSrc\(m\.sticker\?\.url\)\s*if \(stickerSrc\) \{\s*stickerHtml = ` <img src="\$\{escapeHtml\(stickerSrc\)\}"/,
    )
    expect(SRC).not.toMatch(/escapeHtml\(m\.sticker\.url\)/)
  })
})
