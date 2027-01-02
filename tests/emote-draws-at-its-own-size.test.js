/**
 * AN EMOTE DRAWS AT ITS OWN 1x SIZE, 32px AT MOST, NEVER STRETCHED UP (the site's rule).
 *
 * The chat row forced every emote to the row's 32px, so a 20px peepoPls drew 1.6x its size and twitch's
 * 28px art 1.14x, where heatsync.org (and the phone site) draw them as they are. The records carry no size
 * for a third-party emote, so the size is read off the file that loaded: its height over the rung it came
 * from. These run the real helper and read the real css, so a rule changed back fails here.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { _hsEmoteNat, hsEmoteNat, hsNatLearn, hsNatStyle } from './emote-own-size-src.js'

const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')

describe('hsEmoteNat: the share of the row an emote draws, read off the file that loaded', () => {
  test('a 20px 7tv emote, at any rung, is 20/32', () => {
    expect(hsEmoteNat('https://cdn.7tv.app/emote/01H235P268/1x.webp', 20)).toBe(0.625)
    expect(hsEmoteNat('https://cdn.7tv.app/emote/01H235P268/2x.webp', 40)).toBe(0.625)
    expect(hsEmoteNat('https://cdn.7tv.app/emote/01H235P268/4x.avif', 80)).toBe(0.625)
    expect(hsEmoteNat('https://cdn.7tv.app/emote/01H235P268/2x_static.webp', 40)).toBe(0.625)
  })

  test('twitch 28px art stays 28, on its 1.0, 2.0 and 3.0 (the 4x) files', () => {
    const u = (r) => `https://static-cdn.jtvnw.net/emoticons/v2/25/static/dark/${r}`
    expect(hsEmoteNat(u('1.0'), 28)).toBe(0.875)
    expect(hsEmoteNat(u('2.0'), 56)).toBe(0.875)
    expect(hsEmoteNat(u('3.0'), 112)).toBe(0.875)
  })

  test('bttv 3x and ffz 4 are the 4x rung', () => {
    expect(hsEmoteNat('https://cdn.betterttv.net/emote/5f1b/3x.webp', 112)).toBe(0.875)
    expect(hsEmoteNat('https://cdn.betterttv.net/emote/5f1b/2x', 56)).toBe(0.875)
    expect(hsEmoteNat('https://cdn.frankerfacez.com/emote/540081/4', 112)).toBe(0.875)
    expect(hsEmoteNat('https://cdn.frankerfacez.com/emote/540081/1', 28)).toBe(0.875)
  })

  test('a full-size emote, an unknown file and a picture with no height are the full row (0)', () => {
    expect(hsEmoteNat('https://cdn.7tv.app/emote/a/1x.webp', 32)).toBe(0)
    expect(hsEmoteNat('https://cdn.7tv.app/emote/a/4x.webp', 256)).toBe(0)
    expect(hsEmoteNat('https://cdn.heatsync.org/uploads/abc.webp', 20)).toBe(0)
    expect(hsEmoteNat('https://files.kick.com/emotes/777/fullsize', 20)).toBe(0)
    expect(hsEmoteNat('https://cdn.7tv.app/emote/a/1x.webp', 0)).toBe(0)
    expect(hsEmoteNat(undefined, 20)).toBe(0)
    expect(hsEmoteNat('data:image/gif;base64,AAAA', 1)).toBe(0)
  })

  test('a rung that does not divide evenly is whole pixels first', () => {
    // a 7tv 20x19 emote: 2x is 40x38
    expect(hsEmoteNat('https://cdn.7tv.app/emote/a/2x.webp', 38)).toBe(0.5938)
  })
})

describe('the row keeps its height and the picture follows --hs-nat', () => {
  const css = read('styles/10-emotes.css')
  const rule = (sel) => css.slice(css.indexOf(sel), css.indexOf('}', css.indexOf(sel)))

  test('the emote box height multiplies in --hs-nat, and the cap stays the full row', () => {
    const r = rule('.hs-mc-emote {')
    expect(r).toMatch(
      /height: calc\(var\(--hs-emote-size, 32px\) \* var\(--hs-os, 1\) \* var\(--hs-big, 1\) \* var\(--hs-nat, 1\)\)/,
    )
    expect(r).toMatch(/max-height: calc\(var\(--hs-emote-size, 32px\) \* var\(--hs-os, 1\) \* var\(--hs-big, 1\)\);/)
  })

  test('the wrapper still reserves the whole row (--hs-eh has no --hs-nat)', () => {
    expect(rule('.hs-mc-msg {')).not.toContain('--hs-nat')
    expect(rule('.hs-mc-msg .hs-mc-emote-wrapper {')).toContain('min-height: var(--hs-eh)')
  })

  test('the animated strip window is pulled in to the picture', () => {
    expect(read('styles/10-emote-sprite.css')).toMatch(/inset: calc\(2px \+ .*--hs-nat, 1\)\) \/ 2\) 2px/)
  })

  test('the stale "fill the line" comment is gone', () => {
    expect(css).not.toMatch(/Fill the line like the site does/)
  })
})

describe('a returning emote is drawn at its size from its first paint', () => {
  const k = 'https://cdn.7tv.app/emote/a/1x.webp'

  test('the wrapper style gains the var, keeping a width pin', () => {
    _hsEmoteNat.set(k, 0.625)
    expect(hsNatStyle('', k)).toBe(' style="--hs-nat:0.625"')
    expect(hsNatStyle(' style="width:36px"', k)).toBe(' style="width:36px;--hs-nat:0.625"')
    // nothing learned: the style is untouched
    expect(hsNatStyle(' style="width:36px"', 'https://x/y/1x.webp')).toBe(' style="width:36px"')
    expect(hsNatStyle('', 'https://x/y/1x.webp')).toBe('')
    _hsEmoteNat.clear()
  })

  // a picture and its wrapper, as far as hsNatLearn reads them
  const pic = ({ src, h, cls = 'hs-mc-emote', os = '', complete = true }) => {
    const wrap = {
      dataset: { emoteUrl: k },
      style: {
        set: {},
        getPropertyValue: (n) => wrap.style.set[n] ?? '',
        setProperty: (n, v) => {
          wrap.style.set[n] = v
        },
      },
    }
    const im = {
      classList: { contains: (c) => cls.split(' ').includes(c) },
      complete,
      currentSrc: src,
      src,
      naturalHeight: h,
      style: { getPropertyValue: () => os },
      closest: () => wrap,
    }
    return { im, wrap }
  }

  test('a chat picture learns its size off the file it loaded, sets it on the wrapper and asks for a save once', () => {
    _hsEmoteNat.clear()
    const a = pic({ src: 'https://cdn.7tv.app/emote/a/2x.webp', h: 40 })
    expect(hsNatLearn(a.im)).toBe(true)
    expect(a.wrap.style.set['--hs-nat']).toBe('0.625')
    expect(_hsEmoteNat.get(k)).toBe(0.625)
    const b = pic({ src: 'https://cdn.7tv.app/emote/a/2x.webp', h: 40 })
    expect(hsNatLearn(b.im)).toBe(false)
    expect(b.wrap.style.set['--hs-nat']).toBe('0.625')
    _hsEmoteNat.clear()
  })

  test('a composer chip, a bttv oversize picture, a full-size emote and a picture not yet loaded are left alone', () => {
    _hsEmoteNat.clear()
    for (const p of [
      pic({ src: 'https://cdn.7tv.app/emote/a/1x.webp', h: 20, cls: 'hs-input-emote' }),
      pic({ src: 'https://cdn.7tv.app/emote/a/1x.webp', h: 20, os: '1.4' }),
      pic({ src: 'https://cdn.7tv.app/emote/a/1x.webp', h: 32 }),
      pic({ src: 'https://cdn.7tv.app/emote/a/1x.webp', h: 20, complete: false }),
    ]) {
      expect(hsNatLearn(p.im)).toBe(false)
      expect(p.wrap.style.set['--hs-nat']).toBeUndefined()
    }
    expect(_hsEmoteNat.size).toBe(0)
  })

  test('the snap learns before it reads widths', () => {
    const src = read('emotes.js')
    const snap = src.slice(src.indexOf('function hsSnapEmoteBox'), src.indexOf('if (fitBox) hsFitComposerChips'))
    expect(snap.indexOf('hsNatLearn(')).toBeGreaterThan(0)
    expect(snap.indexOf('hsNatLearn(')).toBeLessThan(snap.indexOf('hsEmoteBoxWidth(it.box'))
  })
})
