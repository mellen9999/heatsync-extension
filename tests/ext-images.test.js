/**
 * External images: which image and video links draw as pictures in chat and the feed. Off, none do;
 * trusted, only the site's well-known hosts; all, any (how the extension always drew them, so the
 * default). The real feed-embed.js link builders run on the real ext-images.js; the trusted list is
 * held to the site's own (client/utils/trusted-image-hosts.js, HS_SITE_DIR).
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import utils from '../src/lib/utils.js'
import { siteDir } from './site-dir.js'

const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const EXT_IMAGES = read('src', 'multichat', 'ext-images.js')
const EMBED = read('src', 'multichat', 'feed-embed.js')
const sliceFn = (name) => {
  const s = EMBED.indexOf(`function ${name}(`)
  if (s === -1) throw new Error(`function not found: ${name}`)
  return EMBED.slice(s, EMBED.indexOf('\n}\n', s) + 3)
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function world(mode) {
  const env = { mode }
  const fns = new Function(
    'env',
    'safeUrl',
    'escapeHtml',
    `const getSetting = (k) => (k === 'hs_ext_images' ? env.mode : undefined)
    const logPermalinkParts = () => null
    const kickClipOf = () => null
    const hsChannelCardOf = () => null
    const chatUrlPlayable = () => false
    const t = (k) => k
    ${EXT_IMAGES}
    ${EMBED.slice(EMBED.indexOf('const HS_IMG_DIRECT_HOSTS = new Set(['), EMBED.indexOf('\n])\n', EMBED.indexOf('const HS_IMG_DIRECT_HOSTS')) + 4)}
    ${['attr', 'sanitizeEmbedId', 'hsProxyImg', 'chatEmbedForUrl', 'parseFeedEmbed'].map(sliceFn).join('\n')}
    return { extImagesMode, extMediaAllowed, chatEmbedForUrl, parseFeedEmbed, HS_TRUSTED_IMG_HOSTS }`,
  )(env, utils.safeUrl, esc)
  return { ...fns, set: (m) => (env.mode = m) }
}

const IMG_TRUSTED = 'https://i.imgur.com/abc123.png'
const IMG_STRANGER = 'https://stranger.example/pic.jpg'
const VID_TRUSTED = 'https://video.twimg.com/clip.mp4'
const VID_STRANGER = 'https://stranger.example/clip.mp4'

describe('chat', () => {
  test('all (the default, and what an unset or unknown value reads as): every direct image and video draws', () => {
    for (const mode of ['all', undefined, 'nonsense']) {
      const w = world(mode)
      expect(w.extImagesMode()).toBe('all')
      expect(w.chatEmbedForUrl(IMG_TRUSTED)).toContain('<img')
      expect(w.chatEmbedForUrl(IMG_STRANGER)).toContain('<img')
      expect(w.chatEmbedForUrl(VID_STRANGER)).toContain('<video')
    }
  })

  test('a picture from a stranger goes through heatsync.org, never straight from its host', () => {
    const html = world('all').chatEmbedForUrl(IMG_STRANGER)
    expect(html).toContain('https://heatsync.org/api/img?url=')
    expect(html).not.toContain('src="https://stranger.example')
  })

  test('trusted: a well-known host draws, a stranger stays a link', () => {
    const w = world('trusted')
    expect(w.chatEmbedForUrl(IMG_TRUSTED)).toContain('<img')
    expect(w.chatEmbedForUrl(VID_TRUSTED)).toContain('<video')
    expect(w.chatEmbedForUrl(IMG_STRANGER)).toBe('')
    expect(w.chatEmbedForUrl(VID_STRANGER)).toBe('')
  })

  test('trusted: a host that only looks like a trusted one is a stranger', () => {
    const w = world('trusted')
    for (const u of [
      'https://i.imgur.com.evil.example/a.png',
      'https://evil.example/i.imgur.com/a.png',
      'https://imgur.com@evil.example/a.png',
      'https://notimgur.com/a.png',
    ])
      expect(w.chatEmbedForUrl(u), u).toBe('')
  })

  test('off: no direct image or video draws, trusted host or not', () => {
    const w = world('off')
    for (const u of [IMG_TRUSTED, IMG_STRANGER, VID_TRUSTED, VID_STRANGER]) expect(w.chatEmbedForUrl(u), u).toBe('')
  })

  test('a rich card is its own provider and is not held to the setting', () => {
    const w = world('off')
    expect(w.chatEmbedForUrl('https://youtu.be/dQw4w9WgXcQ')).toContain('hs-feed-embed-yt-thumb')
  })

  test('a switch while chat is open: the next row reads the new value', () => {
    const w = world('all')
    expect(w.chatEmbedForUrl(IMG_STRANGER)).not.toBe('')
    w.set('off')
    expect(w.chatEmbedForUrl(IMG_STRANGER)).toBe('')
  })
})

describe('the feed', () => {
  test('follows the same rule: off and a stranger under trusted leave the link a link', () => {
    expect(world('all').parseFeedEmbed(IMG_STRANGER)).toContain('hs-feed-media-direct')
    expect(world('trusted').parseFeedEmbed(IMG_STRANGER)).toBe('')
    expect(world('trusted').parseFeedEmbed(VID_STRANGER)).toBe('')
    expect(world('off').parseFeedEmbed('https://media.giphy.com/media/x/giphy.gif')).toBe('')
    expect(world('trusted').parseFeedEmbed('https://media.giphy.com/media/x/giphy.gif')).toContain(
      'hs-feed-media-direct',
    )
  })
})

describe('the trusted list', () => {
  test("is the site's own, host for host", () => {
    const SITE = siteDir('client/utils/trusted-image-hosts.js')
    if (!SITE) return // no sibling checkout: the contract tests that require one say so
    const site = readFileSync(join(SITE, 'client/utils/trusted-image-hosts.js'), 'utf8')
    const body = site.slice(site.indexOf('new Set(['), site.indexOf('\n])', site.indexOf('new Set([')))
    const theirs = [...body.matchAll(/^\s*'([^']+)'/gm)].map((m) => m[1]).sort()
    const mine = [...world('all').HS_TRUSTED_IMG_HOSTS].sort()
    expect(theirs.length).toBeGreaterThan(30)
    expect(mine).toEqual(theirs)
  })
})

describe('wired into the page', () => {
  test('the module is in the build before the link builders, and the row redraws when the setting changes', () => {
    const build = read('build.js')
    expect(build.indexOf("'ext-images.js',")).toBeGreaterThan(-1)
    expect(build.indexOf("'ext-images.js',")).toBeLessThan(build.indexOf("'feed-embed.js',"))
    const schema = read('src', 'lib', 'settings-schema.js')
    expect(schema).toMatch(/key: 'hs_ext_images',\s+type: 'enum',\s+default: 'all',\s+scope: 'local'/)
    expect(schema).toContain("dependsOn: { key: 'mediaEmbedsEnabled' }")
    expect(
      schema.slice(schema.indexOf("key: 'hs_ext_images'"), schema.indexOf("key: 'hs_ext_images'") + 900),
    ).toContain('rerender: true')
  })

  test('every new word is in all 34 catalogs', () => {
    const dirs = readdirSync(join(ROOT, 'src', '_locales'))
    expect(dirs.length).toBe(34)
    for (const d of dirs) {
      const cat = JSON.parse(read('src', '_locales', d, 'messages.json'))
      for (const k of [
        'mc_settings_ext_images',
        'mc_settings_ext_images_desc',
        'lib_opt_ext_images_trusted',
        'lib_opt_ext_images_all',
        'mc_cm_off',
      ])
        expect(cat[k]?.message, `${d}.${k}`).toBeTruthy()
    }
  })
})
