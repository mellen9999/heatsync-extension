// the stream's title on a went-live row draws the streamer's own emotes and the globals, at chat size, in
// whichever tab the row sits. no set yet: the words, one ask a window, and a redraw when the set lands.
import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as mods from '../src/lib/modifiers.js'
import { EMOTE_TIER_ORDER, escapeHtml, resolveEmoteProviderWinner, unescapeHtml } from '../src/lib/utils.js'
import './emote-rungs-globals.js'
import { mainSource } from './main-src.js'

globalThis.escapeHtml = escapeHtml
globalThis.unescapeHtml = unescapeHtml
globalThis.evictChannelEmoteCaches = () => {}
globalThis.cleanup = { setIntervalIfVisible: () => {}, persistInterval: () => {} }
globalThis.HS_MOD_TOKENS = mods.HS_MOD_TOKENS
globalThis.hsModClassify = mods.hsModClassify
globalThis.hsModBuildStyleAttr = mods.hsModBuildStyleAttr
globalThis.hsModInjectWrapperStyle = mods.hsModInjectWrapperStyle
globalThis.hsModComposeFilter = mods.hsModComposeFilter
globalThis.hsModHexToHue = mods.hsModHexToHue
globalThis.hsModPeelChain = mods.hsModPeelChain
globalThis.HS_MOD_C_HEX_RE = /^c!#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
globalThis.currentTab = 'other'
globalThis.getCurrentChannel = () => 'other'
globalThis.getLiveChannel = () => 'other'
globalThis.linksEnabled = false
globalThis.getSetting = () => undefined
globalThis.resolveEmoteProviderWinner = resolveEmoteProviderWinner
globalThis.EMOTE_TIER_ORDER = EMOTE_TIER_ORDER

const {
  _buildChannelEmoteCache: build,
  channelEmoteCaches,
  emoteCache,
  inventoryEmotes,
  processEmotes,
  viewerPersonalEmotes,
} = await import('../src/multichat/emotes.js')

const read = (...p) => readFileSync(join(import.meta.dir, '..', ...p), 'utf8')
const sent = []
let hold = false // a background that has not answered yet
let scrolled = 0
const box = { scrollHeight: 100, scrollTop: 0 }
// a span is a few text nodes; a template keeps the html it is given, and a node replaced by it becomes that html
// the mention pass chat rows use: the stub wraps each @name the way highlightMentionsInHtml does (an anchor with
// hs-mc-mention), so the title's call into it, and its hand-off to the real hsCutMentions, is what is under test
const mentionCalls = []
const stubMentions = (html, platform, room) => {
  mentionCalls.push({ platform, room })
  return html.replace(
    /(^|\s)@([A-Za-z0-9_]{3,25})/g,
    '$1<a class="hs-mc-user hs-mc-mention hs-mention" data-username="$2">@$2</a>',
  )
}
const cutStart = mainSource().indexOf('function hsCutMentions(')
const realCut = new Function(
  `${mainSource().slice(cutStart, mainSource().indexOf('\n}\n', cutStart) + 2)}\nreturn hsCutMentions`,
)()
const doc = {
  getElementById: () => box,
  createElement: () => ({
    set innerHTML(h) {
      this.content = { html: h }
    },
  }),
}
const textNode = (v) => ({
  nodeType: 3,
  nodeValue: v,
  replaceWith(f) {
    this.html = f.html
  },
})
const linkNode = () => ({ nodeType: 1 })
const spanOf = (...nodes) => ({ dataset: {}, childNodes: nodes, textContent: 'x', closest: () => null })
const filledSpan = (...nodes) => ({ ...spanOf(...nodes), closest: (sel) => (sel === '.hs-filled' ? {} : null) })
const drawn = (span) => span.childNodes.map((n) => n.html ?? n.nodeValue ?? '<a>').join('')
const mod = new Function(
  'escapeHtml',
  'processEmotes',
  'channelEmoteCaches',
  'safeSendMessage',
  'document',
  'scrollMsgsToBottom',
  'isScrolledUp',
  'channelLegHeld',
  'appendTextWithHashtags',
  'highlightMentionsInHtml',
  'hsCutMentions',
  `${read('src', 'multichat', 'stream-title-emotes.js')}\n` +
    'return { streamTitleFresh, streamTitleRoom, streamTitleHtml, streamTitleDraw, streamTitlesRepaint, streamTitleAsk, titleAsked, titleQueue }',
)(
  escapeHtml,
  processEmotes,
  channelEmoteCaches,
  (m) => {
    sent.push(m)
    return hold ? new Promise(() => {}) : Promise.resolve({ ok: true })
  },
  doc,
  () => scrolled++,
  false,
  globalThis.channelLegHeld, // emote-rooms.js, preloaded as the bundle global it is
  (span, text) => span.childNodes.push(textNode(text)), // the one DOM hashtag builder: a run of words, here one
  (html, platform, room) => stubMentions(html, platform, room),
  realCut,
)
const stv = (name, id) => ({ name, url: `https://cdn.7tv.app/emote/${id}/2x.webp`, source: '7tv', hash: id })
const wait = () => new Promise((r) => setTimeout(r, 0))

beforeEach(async () => {
  for (const k of Object.keys(channelEmoteCaches)) delete channelEmoteCaches[k]
  inventoryEmotes.clear()
  viewerPersonalEmotes.clear()
  emoteCache.clear()
  mod.titleAsked.clear()
  mod.titleQueue.length = 0
  mentionCalls.length = 0
  sent.length = 0
  hold = false
  scrolled = 0
  await wait()
})

describe('the room a title reads', () => {
  test('twitch and kick channel names; youtube and junk have none', () => {
    expect(mod.streamTitleRoom('Cyr_7', 'twitch')).toEqual({
      platform: 'twitch',
      channel: 'cyr_7',
      key: 'twitch/cyr_7',
    })
    expect(mod.streamTitleRoom('cyr-7', 'kick')?.platform).toBe('kick')
    expect(mod.streamTitleRoom('cyr', undefined)?.platform).toBe('twitch')
    expect(mod.streamTitleRoom('cyr', 'youtube')).toBeNull()
    expect(mod.streamTitleRoom('a b', 'twitch')).toBeNull()
    expect(mod.streamTitleRoom('', 'twitch')).toBeNull()
  })
})

describe('a title draws the streamers own set, whatever tab the row sits in', () => {
  test("the streamer's emote is a picture, the words around it stay words", () => {
    build('cyr', [stv('PogU', 'AAA')], 'twitch')
    const html = mod.streamTitleHtml('hype PogU day', 'cyr', 'twitch')
    expect(html).toContain('AAA')
    expect(html).toContain('hype')
    expect(html).toContain('day')
    expect(html).not.toContain('>PogU<')
  })
  test("another room's emote of the same word is never borrowed: the tab you sit in does not decide", () => {
    build('other', [stv('PogU', 'OTHER')], 'twitch')
    build('cyr', [stv('Kappa', 'KKK')], 'twitch')
    const html = mod.streamTitleHtml('PogU Kappa', 'cyr', 'twitch')
    expect(html).not.toContain('OTHER')
    expect(html).toContain('KKK')
    expect(html).toContain('PogU')
  })
  test('a global draws', () => {
    build('cyr', [stv('PogU', 'AAA')], 'twitch')
    emoteCache.set('GLOBALWORD', { url: 'https://cdn.7tv.app/emote/GGG/2x.webp', source: '7tv', hash: 'GGG' })
    expect(mod.streamTitleHtml('GLOBALWORD', 'cyr', 'twitch')).toContain('GGG')
  })
  test('a kick row reads the kick list, never the twitch list of the same name', () => {
    build('cyr', [stv('PogU', 'TWITCHSIDE')], 'twitch')
    build('cyr', [stv('PogU', 'KICKSIDE')], 'kick')
    expect(mod.streamTitleHtml('PogU', 'cyr', 'kick')).toContain('KICKSIDE')
    expect(mod.streamTitleHtml('PogU', 'cyr', 'kick')).not.toContain('TWITCHSIDE')
  })
  test('a sub emote the pool holds back stays its word (a title carries no platform tag)', () => {
    build(
      'cyr',
      [
        stv('PogU', 'AAA'),
        {
          name: 'cyr3Feets',
          url: 'https://static-cdn.jtvnw.net/emoticons/v2/9/default/dark/3.0',
          source: 'twitch',
          tier: 1,
        },
      ],
      'twitch',
    )
    const html = mod.streamTitleHtml('cyr3Feets', 'cyr', 'twitch')
    expect(html).toBe('cyr3Feets')
  })
  test('hostile words stay escaped', () => {
    build('cyr', [stv('PogU', 'AAA')], 'twitch')
    const html = mod.streamTitleHtml('<img src=x onerror=1> PogU @bob', 'cyr', 'twitch')
    expect(html).not.toContain('<img src=x')
    expect(html).toContain('&lt;img')
    expect(html).not.toContain('hs-mention')
  })
})

describe('no set yet', () => {
  test('the plain words, and the background is asked once per window', async () => {
    expect(mod.streamTitleHtml('hello PogU', 'cyr', 'twitch')).toBe('hello PogU')
    expect(mod.streamTitleHtml('hello PogU', 'cyr', 'twitch')).toBe('hello PogU')
    await wait()
    expect(sent).toEqual([{ type: 'stream_title_emotes', channel: 'cyr', platform: 'twitch' }])
    expect(mod.streamTitleAsk(mod.streamTitleRoom('cyr', 'twitch'), Date.now() + 11 * 60_000)).toBe(true)
  })
  test('a line from history never asks and never waits: it draws what is held, else its words', async () => {
    const old = Date.now() - 11 * 60_000
    expect(mod.streamTitleFresh(old)).toBe(false)
    expect(mod.streamTitleFresh(Date.now() - 60_000)).toBe(true)
    expect(mod.streamTitleFresh(0)).toBe(false)
    expect(mod.streamTitleFresh(undefined)).toBe(false)
    expect(mod.streamTitleHtml('hello PogU', 'cyr', 'twitch', false)).toBe('hello PogU')
    await wait()
    expect(sent).toEqual([])
    const hist = spanOf(textNode('hello PogU'))
    mod.streamTitleDraw(hist, 'hello PogU', 'cyr', 'twitch', false)
    expect(hist.dataset.hsTdone).toBe('1')
    await wait()
    expect(sent).toEqual([])
    build('cyr', [stv('PogU', 'AAA')], 'twitch')
    expect(mod.streamTitleHtml('hello PogU', 'cyr', 'twitch', false)).toContain('AAA')
  })
  test('a set already held is never asked', async () => {
    build('cyr', [stv('PogU', 'AAA')], 'twitch')
    mod.streamTitleHtml('PogU', 'cyr', 'twitch')
    await wait()
    expect(sent).toEqual([])
  })
  test('a twitch list does not answer for a kick row: kick is asked', async () => {
    build('cyr', [stv('PogU', 'AAA')], 'twitch')
    expect(mod.streamTitleHtml('PogU', 'cyr', 'kick')).toBe('PogU')
    await wait()
    expect(sent.map((m) => m.platform)).toEqual(['kick'])
  })
  test('youtube rows and rows with no title ask nothing', async () => {
    mod.streamTitleHtml('PogU', 'cyr', 'youtube')
    mod.streamTitleHtml('', 'cyr', 'twitch')
    await wait()
    expect(sent).toEqual([])
  })
  test('a burst of go-lives is bounded: the line and the memory both', async () => {
    hold = true
    for (let i = 0; i < 100; i++) mod.streamTitleHtml('x', `chan${i}`, 'twitch')
    expect(mod.titleQueue.length).toBeLessThanOrEqual(12)
    expect(mod.titleAsked.size).toBeLessThanOrEqual(40)
    await wait()
    expect(sent.length).toBe(1) // one at a time: the next waits for the background's answer
  })
})

describe('a span is drawn, and drawn again when the set lands', () => {
  const root = (spans) => ({
    querySelectorAll: (sel) => {
      expect(sel).toBe('.hs-evt-title[data-hs-tch]:not([data-hs-tdone])')
      return spans.filter((s) => !s.dataset.hsTdone)
    },
  })
  test('a set in hand draws the span at once and marks it done', () => {
    build('cyr', [stv('PogU', 'AAA')], 'twitch')
    const s = spanOf(textNode('PogU time'))
    mod.streamTitleDraw(s, 'PogU time', 'cyr', 'twitch')
    expect(drawn(s)).toContain('AAA')
    expect(s.dataset.hsTdone).toBe('1')
  })
  test('a #tag link beside the words is left alone, only the words around it are drawn', () => {
    build('cyr', [stv('PogU', 'AAA')], 'twitch')
    const s = spanOf(textNode('PogU '), linkNode(), textNode(' PogU'))
    mod.streamTitleDraw(s, 'PogU #tag PogU', 'cyr', 'twitch')
    const out = s.childNodes
    expect(out[1].nodeType).toBe(1)
    expect(out[0].html).toContain('AAA')
    expect(out[2].html).toContain('AAA')
  })
  test('a title that waited draws its pictures, once', () => {
    const s = spanOf(textNode('PogU time'))
    mod.streamTitleDraw(s, 'PogU time', 'cyr', 'twitch')
    expect(s.dataset.hsTdone).toBeUndefined()
    expect(s.dataset.hsTtext).toBe('PogU time')
    build('cyr', [stv('PogU', 'AAA')], 'twitch')
    mod.streamTitlesRepaint(root([s]))
    expect(drawn(s)).toContain('AAA')
    expect(s.dataset.hsTdone).toBe('1')
    expect(scrolled).toBe(1)
    s.childNodes = [textNode('sentinel')]
    mod.streamTitlesRepaint(root([s]))
    expect(drawn(s)).toBe('sentinel') // history is sacred: drawn once with its set, never again
  })
  test('a title whose set has not landed stays words and keeps waiting', () => {
    const s = spanOf(textNode('PogU'))
    mod.streamTitleDraw(s, 'PogU', 'cyr', 'twitch')
    mod.streamTitlesRepaint(root([s]))
    expect(drawn(s)).toBe('PogU')
    expect(s.dataset.hsTdone).toBeUndefined()
    expect(scrolled).toBe(0)
  })
  test('youtube and a row with no title carry no room at all', () => {
    const s = spanOf(textNode('x'))
    mod.streamTitleDraw(s, 'x', 'cyr', 'youtube')
    mod.streamTitleDraw(s, '', 'cyr', 'twitch')
    expect(s.dataset).toEqual({})
  })
  test('the words go in as text: a title with markup is never html', () => {
    build('cyr', [stv('PogU', 'AAA')], 'twitch')
    const s = spanOf(textNode('<img src=x onerror=1> PogU'))
    mod.streamTitleDraw(s, '<img src=x onerror=1> PogU', 'cyr', 'twitch')
    expect(drawn(s)).not.toContain('<img src=x')
    expect(drawn(s)).toContain('&lt;img')
  })
})

describe('an @name in a title is a mention as in chat, cut out on black on a filled row', () => {
  test('on a filled row the @name is a mention anchor inside .hs-name-cut, the words around it stay plain', () => {
    const s = filledSpan(textNode('come see @asmongold247 play'))
    mod.streamTitleDraw(s, 'come see @asmongold247 play', 'zackrawrr', 'twitch', false)
    const html = drawn(s)
    expect(html).toBe(
      'come see <span class="hs-name-cut"><a class="hs-mc-user hs-mc-mention hs-mention" data-username="asmongold247">@asmongold247</a></span> play',
    )
    expect(mentionCalls).toEqual([{ platform: 'twitch', room: 'zackrawrr' }])
  })
  test('a kick title asks the mention pass as kick, a youtube title as youtube, and both draw it', () => {
    const k = filledSpan(textNode('hi @asmongold247'))
    mod.streamTitleDraw(k, 'hi @asmongold247', 'asmongold', 'kick', false)
    const y = filledSpan(textNode('hi @asmongold247'))
    mod.streamTitleDraw(y, 'hi @asmongold247', 'someone', 'youtube', false)
    expect(mentionCalls.map((c) => c.platform)).toEqual(['kick', 'youtube'])
    expect(drawn(k)).toContain('hs-name-cut')
    expect(drawn(y)).toContain('hs-name-cut')
  })
  test('a row that is not filled keeps the bare mention, no cutout', () => {
    const s = spanOf(textNode('hi @bob_1'))
    mod.streamTitleDraw(s, 'hi @bob_1', 'cyr', 'twitch', false)
    expect(drawn(s)).toContain('hs-mc-mention')
    expect(drawn(s)).not.toContain('hs-name-cut')
  })
  test('a title with no @name is left as it was: no node replaced', () => {
    const n = textNode('plain words')
    const s = filledSpan(n)
    mod.streamTitleDraw(s, 'plain words', 'cyr', 'twitch', false)
    expect(n.html).toBeUndefined()
  })
  test('a mention and a streamer emote in one title: both drawn, the emote a picture', () => {
    build('cyr', [stv('PogU', 'AAA')], 'twitch')
    const s = filledSpan(textNode('PogU with @bob_1'))
    mod.streamTitleDraw(s, 'PogU with @bob_1', 'cyr', 'twitch', false)
    expect(drawn(s)).toContain('AAA')
    expect(drawn(s)).toContain('<span class="hs-name-cut"><a ')
  })
  test('a set that lands later redraws the title from its words, the mention drawn again beside the picture', () => {
    const s = filledSpan(textNode('PogU @bob_1'))
    mod.streamTitleDraw(s, 'PogU @bob_1', 'cyr', 'twitch')
    expect(drawn(s)).toContain('hs-name-cut')
    expect(s.dataset.hsTdone).toBeUndefined()
  })
  test('hostile words are still escaped around a mention', () => {
    const s = filledSpan(textNode('<img src=x onerror=1> @bob_1'))
    mod.streamTitleDraw(s, '<img src=x onerror=1> @bob_1', 'cyr', 'twitch', false)
    expect(drawn(s)).not.toContain('<img src=x')
    expect(drawn(s)).toContain('&lt;img')
  })
  test('one copy: the title uses chat rows own highlighter and cutout, and carries no mention pattern of its own', () => {
    const src = read('src', 'multichat', 'stream-title-emotes.js')
    expect(src).toContain('highlightMentionsInHtml(')
    expect(src).toContain('hsCutMentions(')
    expect(src).not.toContain('hs-mc-mention')
    expect(src).not.toMatch(/\[A-Za-z0-9_\]\{3,25\}/)
  })
})

describe('wired in', () => {
  const MAIN = mainSource()
  test('the went-live row draws its title through the streamers room and repaints on a landed set', () => {
    expect(MAIN).toContain('streamTitleDraw(titleSpan, rawTitle, chLc, evtPlat, streamTitleFresh(m.time))')
    expect(MAIN).toContain('streamTitlesRepaint()')
  })
  test('the background reads the set the way a joined room does, for a twitch or kick name only', () => {
    const bg = read('src', 'background', '07-handle-message.js')
    const h = bg.slice(
      bg.indexOf("message.type === 'stream_title_emotes'"),
      bg.indexOf("message.type === 'get_picker_emotes'"),
    )
    expect(h).toContain('fetchChannelOwnerEmotes(channel, null, platform)')
    expect(h).toContain("message.platform === 'kick'")
    expect(h).toContain('^[a-z0-9_-]{1,64}$')
  })
  test('the module is in the bundle list, after the emote modules', () => {
    const b = read('build.js')
    expect(b.indexOf("'stream-title-emotes.js'")).toBeGreaterThan(b.indexOf("'emote-rooms.js'"))
  })
})

// the stopwatch (HS_BENCH=1 bun test tests/stream-title-emotes.test.js): what drawing one title costs, the room's set held
// (its emotes found, each a picture) against the plain words
describe.skipIf(!process.env.HS_BENCH)('what a title costs to draw', () => {
  test('microseconds per title', () => {
    build(
      'cyr',
      [stv('PogU', 'AAA'), stv('KEKW', 'BBB'), ...Array.from({ length: 990 }, (_, i) => stv(`Po${i}Room`, `R${i}`))],
      'twitch',
    )
    const title = 'hello PogU big stream today KEKW come say hi PogU'
    const time = (f) => {
      const us = Array.from({ length: 3000 }, () => {
        const t0 = performance.now()
        f()
        return (performance.now() - t0) * 1000
      }).sort((a, b) => a - b)
      return `median ${us[1500].toFixed(1)}  p95 ${us[2850].toFixed(1)} us`
    }
    console.log(`title, plain words (escape only)  ${time(() => escapeHtml(title))}`)
    console.log(`title, room held (emotes drawn)   ${time(() => mod.streamTitleHtml(title, 'cyr', 'twitch', false))}`)
    console.log(
      `title, no set yet (words)         ${time(() => mod.streamTitleHtml(title, 'nobody', 'twitch', false))}`,
    )
  })
})
