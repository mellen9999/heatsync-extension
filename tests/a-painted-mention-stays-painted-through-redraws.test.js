/**
 * A chatter named in a line is drawn painted, then the line is drawn again (an emote list or a pick
 * landing, a paint answer, a row rebuilt from its kept html). Whatever order those come in, the name
 * ends painted when the paint is known. The paint cache holds 500 chatters, oldest out first, so on a
 * busy chat a name on screen outlives its entry: the rebuilt row used to strip a paint that was only
 * missing from the cache and never asked for it again (the sender's own name already did).
 *
 * Runs the real mention pass, the real line text (computeMessageText over the real processEmotes),
 * the real in-place emote repaint, the real mention index and the real in-place paint pass over a
 * happy-dom row, with the paints cache of paints.js.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import * as mods from '../src/lib/modifiers.js'
import { CONTRAST_EPS, UNDERLAY_NAME_MIN_LUM } from '../src/lib/paint-core.js'
import * as PS from '../src/lib/paint-spec.js'
import { userKey } from '../src/lib/user-key.js'
import {
  EMOTE_TIER_ORDER,
  escapeHtml,
  outsideTags,
  resolveEmoteProviderWinner,
  unescapeHtml,
} from '../src/lib/utils.js'
import './emote-rungs-globals.js'
import { hsCutReplyMention } from './helpers/reply-mention.js'
import { mainSource } from './main-src.js'

const SPEC = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures', 'hs-paint-diorama-solid-amber.json'), 'utf8'))
const SRC = mainSource()
const COSM = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'cosmetics.js'), 'utf8')
const slice = (src, from, to) => {
  const s = src.indexOf(from)
  if (s === -1) throw new Error(`not found: ${from}`)
  const e = src.indexOf(to, s)
  if (e === -1) throw new Error(`not found: ${to}`)
  return src.slice(s, e)
}
const fn = (src, name) => `${slice(src, `function ${name}(`, '\n}\n')}\n}\n`

// emotes.js and paints.js read these as bundle globals while they load; they go in before the imports
const early = {
  ...mods,
  HS_MOD_C_HEX_RE: /^c!#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/,
  cleanup: {
    setTimeout: () => 0,
    setPageTimeout: () => 0,
    raf: () => 0,
    setIntervalIfVisible: () => {},
    persistInterval: () => {},
  },
  escapeHtml,
  unescapeHtml,
  outsideTags,
  UNDERLAY_NAME_MIN_LUM,
  CONTRAST_EPS,
  currentTab: 'chan',
  getCurrentChannel: () => 'chan',
  getLiveChannel: () => 'chan',
  getSetting: () => undefined,
  linksEnabled: false,
  evictChannelEmoteCaches: () => {},
  resolveEmoteProviderWinner,
  EMOTE_TIER_ORDER,
  compilePaintCss: PS.compilePaintCss,
  hashPaintSpec: PS.hashPaintSpec,
  paintNeedsSpans: PS.paintNeedsSpans,
  paintMarkupMode: PS.paintMarkupMode,
  paintNameHtmlFor: PS.paintNameHtmlFor,
  NAME_BOX_CLASS: PS.NAME_BOX_CLASS,
  paintPhaseNow: PS.paintPhaseNow,
}
Object.assign(globalThis, early)
const P = await import('../src/multichat/paints.js')
const E = await import('../src/multichat/emotes.js')

const UID = '37005319'
const saved = new Map()
const setGlobal = (k, v) => {
  if (!saved.has(k)) saved.set(k, Object.hasOwn(globalThis, k) ? { v: globalThis[k] } : null)
  globalThis[k] = v
}

let doc
let rig
beforeEach(async () => {
  const win = new Window()
  doc = win.document
  for (const [k, v] of Object.entries({
    document: doc,
    window: win,
    CSS: { escape: (s) => String(s).replace(/["\\]/g, '\\$&') },
    escapeHtml,
    unescapeHtml,
    outsideTags,
    UNDERLAY_NAME_MIN_LUM,
    CONTRAST_EPS,
    compilePaintCss: PS.compilePaintCss,
    hashPaintSpec: PS.hashPaintSpec,
    paintNeedsSpans: PS.paintNeedsSpans,
    paintMarkupMode: PS.paintMarkupMode,
    paintNameHtmlFor: PS.paintNameHtmlFor,
    NAME_BOX_CLASS: PS.NAME_BOX_CLASS,
    paintPhaseNow: PS.paintPhaseNow,
    cleanup: {
      setTimeout: () => 0,
      setPageTimeout: () => 0,
      raf: () => 0,
      setIntervalIfVisible: () => {},
      persistInterval: () => {},
    },
    log: () => {},
    evictChannelEmoteCaches: () => {},
    resolveEmoteProviderWinner,
    EMOTE_TIER_ORDER,
    currentTab: 'chan',
    getCurrentChannel: () => 'chan',
    getLiveChannel: () => 'chan',
    linksEnabled: false,
    getSetting: () => undefined,
    knownColors: new Map([['ennortix', '#ff4444']]),
    _ucDisplay: new Map([['ennortix', 'ennortix']]),
    _spokeIn: new Map(),
    knownUserIds: new Map([[userKey('ennortix', 'twitch'), UID]]),
    userKey,
    taggedName: (n) => n,
    BARE_MENTION_STOPWORDS: new Set(),
    sanitizeColor: (c) => c || '#fff',
    mentionColor: (l) => globalThis.knownColors.get(l) || '#fff',
    resolveMentionColor: () => {},
    mcCosmeticsNeedLookup: () => false,
    queueMcCosmeticsLookup: () => {},
    getMcPaintStyle: () => '',
    hsGuard: P.hsGuard,
    hsPaintRender: P.hsPaintRender,
    hsNameColourDecl: P.hsNameColourDecl,
    hasResolvedHsPaint: P.hasResolvedHsPaint,
    hsPaintLeftCache: P.hsPaintLeftCache,
    queuePaintLookup: () => {},
    getHsPaintClass: P.getHsPaintClass,
    getHsPaintSpec: P.getHsPaintSpec,
    applyHsPaintToElement: P.applyHsPaintToElement,
    clearHsPaintFromElement: P.clearHsPaintFromElement,
    hsNameSweep: () => {},
    pinAfterInPlaceUpdate: () => {},
    processEmotes: E.processEmotes,
    processYtEmotes: (h) => h,
    viewerBadgesPerChannel: new Map(),
    lookupEmote: () => null,
    resolveSenderEmoteKey: () => null,
    hsSenderKeys: null,
    getSenderEmotes: () => null,
    queueSenderEmoteFetch: () => {},
    warnIdentityMismatch: () => {},
    viewerPersonalEmotes: E.viewerPersonalEmotes,
    ytEmoteUrls: () => new Map(),
    hsBigLine: () => false,
    hsMsgRefsMap: () => null,
    highlightHashtagsInHtml: (h) => h,
    highlightThreadRefsInHtml: (h) => h,
    linkifyPartialLinks: (h) => h,
    renderCheermotesInText: (h) => h,
    legBadgesOf: () => null,
    hsCutReplyMention,
    isSelf: () => true,
    hsBigRowOk: () => false,
    hsMarkBigRow: () => {},
    reconcileHeatsyncEmoteStates: () => {},
    dmBodyHtml: () => '',
    streamerHidesWords: () => false,
    isScrolledUp: false,
    scrollMsgsToBottom: () => {},
    rafOrTimeout: (f) => f(),
    _renderEpoch: 0,
    _dropAllTabCaches: () => {},
    irc: null,
    kickChat: null,
    mentionsBuffer: [],
    channelYtMessages: new Map(),
  }))
    setGlobal(k, v)
  for (const k of Object.keys(E.channelEmoteCaches)) delete E.channelEmoteCaches[k]
  P.setHsPaintEntry(UID, null)
  const code = [
    'const _uidIndex = new Map()',
    'const _mentionIndex = new Map()',
    'const _msgKeyIndex = new Set()',
    'const _modNoticeIndex = new Map()',
    'const MOD_NOTICE_INDEX_MAX = 50',
    fn(SRC, '_indexMessageDiv'),
    fn(SRC, '_unindexMessageDiv'),
    fn(SRC, 'computeMessageText'),
    fn(SRC, 'highlightMentionsInHtml'),
    fn(SRC, 'reconcileMentionNames'),
    fn(SRC, 'reprocessEmoteTextInPlace'),
    fn(COSM, 'updateHsPaintsInPlace'),
    fn(COSM, '_repaintHsPaintUid'),
    'globalThis.highlightMentionsInHtml = highlightMentionsInHtml',
    'return { _indexMessageDiv, computeMessageText, reconcileMentionNames, reprocessEmoteTextInPlace, updateHsPaintsInPlace }',
  ].join('\n')
  rig = new Function(code)()
  setGlobal('computeMessageText', rig.computeMessageText)
})
afterEach(() => {
  for (const [k, was] of saved) {
    if (was) globalThis[k] = was.v
    else delete globalThis[k]
  }
  saved.clear()
  for (const g of Object.keys(globalThis)) if (g.startsWith('__hs')) delete globalThis[g]
})

/** a row the way buildMessageDiv leaves one: the name, then the line's text span, indexed */
function drawRow(m) {
  const msgs = doc.createElement('div')
  msgs.id = 'hs-mc-messages'
  doc.body.appendChild(msgs)
  const div = doc.createElement('div')
  div.className = 'hs-mc-msg'
  div.dataset.msgKey = 'k1'
  div._hsMsg = m
  const html = rig.computeMessageText(m)
  div._hsAppliedText = html
  div.innerHTML = `<a class="hs-mc-user">mellen</a>: <span class="hs-mc-text">${html}</span>`
  msgs.appendChild(div)
  rig._indexMessageDiv(div, 'k1')
  return div
}
const mention = (div) => div.querySelector('a.hs-mc-mention')
const painted = (a) => a.className.includes(`${P.getHsPaintClass(UID)}`) && !!a.querySelector(`.${PS.NAME_BOX_CLASS}`)
const TUCKK = {
  name: 'tuckk',
  url: 'https://cdn.7tv.app/emote/01ABCDEFGHJKMNPQRSTVWXYZ00/2x.webp',
  source: '7tv',
  hash: '01ABCDEFGHJKMNPQRSTVWXYZ00',
}
/** the channel's emote list lands, and the rows on screen are redrawn in place */
const emotesLand = () => {
  E._buildChannelEmoteCache('chan', [TUCKK], 'twitch')
  rig.reprocessEmoteTextInPlace()
}
const line = () => ({ platform: undefined, user: 'mellen', channel: 'chan', text: 'tuckk ennortix', time: 1 })

describe('a named chatter stays painted', () => {
  test('drawn painted, then an emote list lands', () => {
    P.setHsPaintEntry(UID, SPEC)
    const div = drawRow(line())
    expect(painted(mention(div))).toBe(true)
    emotesLand()
    expect(painted(mention(div))).toBe(true)
    expect(mention(div).textContent).toBe('ennortix')
  })

  test('drawn plain, the paint lands, then an emote list lands', () => {
    const div = drawRow(line())
    expect(mention(div).className).not.toContain('hsp-')
    P.setHsPaintEntry(UID, SPEC)
    rig.updateHsPaintsInPlace([UID])
    expect(painted(mention(div))).toBe(true)
    emotesLand()
    expect(painted(mention(div))).toBe(true)
  })

  test('drawn painted, then redrawn from its kept html', () => {
    P.setHsPaintEntry(UID, SPEC)
    const div = drawRow(line())
    rig.reconcileMentionNames(div)
    expect(painted(mention(div))).toBe(true)
    expect(mention(div).textContent).toBe('ennortix')
  })
})

const SPECS = {
  solid: { base: { stops: [{ color: '#ff8700', pos: 0 }] } },
  gradient: {
    base: {
      stops: [
        { color: '#ff8700', pos: 0 },
        { color: '#ffffff', pos: 100 },
      ],
    },
  },
  letters: { base: { stops: [{ color: '#ff8700', pos: 0 }] }, effects: [{ id: 'wave' }] },
  diorama: SPEC,
}
describe('every kind of paint survives every redraw', () => {
  for (const [kind, spec] of Object.entries(SPECS)) {
    test(`${kind}: painted, rebuilt, the emote list lands, the paint answer comes again`, () => {
      P.setHsPaintEntry(UID, spec)
      const div = drawRow(line())
      const shape = () => mention(div).innerHTML
      const first = shape()
      rig.reconcileMentionNames(div)
      expect(painted(mention(div))).toBe(true)
      expect(mention(div).textContent).toBe('ennortix')
      emotesLand()
      expect(div.querySelector('.hs-mc-emote-wrapper')).not.toBeNull()
      expect(painted(mention(div))).toBe(true)
      rig.updateHsPaintsInPlace([UID])
      expect(painted(mention(div))).toBe(true)
      expect(mention(div).textContent).toBe('ennortix')
      expect(shape()).toBe(first)
    })
  }
})

describe('a paint that left the cache while its mention was on screen', () => {
  // the cache holds 500 chatters, oldest out first: on a busy chat a name on screen outlives its entry
  const crowd = () => {
    for (let i = 0; i < 500; i++) P.setHsPaintEntry(`crowd-${i}`, null)
  }
  const asked = []
  beforeEach(() => {
    asked.length = 0
    setGlobal('queuePaintLookup', (uid) => asked.push(uid))
  })

  test('a row rebuilt from its kept html keeps the paint it wears and asks for it again', () => {
    P.setHsPaintEntry(UID, SPEC)
    const div = drawRow(line())
    const wore = mention(div).className
    asked.length = 0
    crowd()
    expect(P.hasResolvedHsPaint(UID)).toBe(false)
    rig.reconcileMentionNames(div)
    expect(mention(div).className).toBe(wore)
    expect(mention(div).textContent).toBe('ennortix')
    expect(asked).toEqual([UID])
  })

  test('the answer, when it lands, paints the kept name as ever', () => {
    P.setHsPaintEntry(UID, SPEC)
    const div = drawRow(line())
    crowd()
    rig.reconcileMentionNames(div)
    P.setHsPaintEntry(UID, SPEC)
    rig.updateHsPaintsInPlace([UID])
    expect(painted(mention(div))).toBe(true)
  })

  test('a paint its owner no longer has still comes off (the cache says so, it is not just missing)', () => {
    P.setHsPaintEntry(UID, SPEC)
    const div = drawRow(line())
    asked.length = 0
    P.setHsPaintEntry(UID, null)
    rig.reconcileMentionNames(div)
    expect(mention(div).className).not.toContain('hsp-')
    expect(asked).toEqual([])
  })

  test('a mention drawn while the paint is not cached asks for it, whatever 7tv has answered', () => {
    const div = drawRow(line())
    expect(mention(div).className).not.toContain('hsp-')
    expect(asked).toEqual([UID])
  })
})
