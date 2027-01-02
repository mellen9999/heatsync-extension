// emote-own-size.js — an emote draws at its own 1x size, 32px at most, never stretched up (the site's rule).
//
// The chat row forced every emote to the row's 32px, so a 20px peepoPls drew 1.6x its size and twitch's 28px art
// 1.14x, where heatsync.org and the phone site draw them as they are. A third-party emote's record carries no
// size, so it is read off the file that loaded: its height over the rung it came from. The answer is a share of
// the row (--hs-nat, 0..1, set on the emote's wrapper; 10-emotes.css multiplies it into the picture's height,
// 10-emote-sprite.css pulls the animated window in to match), learned once per file, saved beside the box widths
// (emotes.js) and put on a returning emote's wrapper at render, so it draws at its size from the first paint. The
// row and the hover plate keep the row's height: only the picture is smaller, centred in them.

/**
 * How much of the row's emote height an emote's OWN 1x draws, as 0..1, read off a loaded picture: the site's
 * rule is the emote's own size, 32px at most, never stretched up (a 20px emote is 20px, twitch's 28 stays 28).
 * `src` is the file the picture loaded, `naturalH` its height, so the rung it came from (its multiple of the
 * logical 1x, as hsRungUrl reads it) tells what the 1x is. 0 = draw the full row height: an emote at 32px or
 * more (a taller one is the bttv oversize ratio's business), a file off a cdn whose rungs are not known, or
 * a picture with no height yet. Integers first: the 1x height is what a provider publishes, so the quotient
 * is rounded to whole pixels before it is a ratio.
 */
/** @type {Array<[RegExp, Record<string, number>]>} */
const HS_NAT_RUNGS = [
  [/^https:\/\/cdn\.7tv\.app\/emote\/[^/]+\/([1-4])x(?:_static)?(?:\.[a-z0-9]+)?$/, { 1: 1, 2: 2, 3: 3, 4: 4 }],
  // bttv's 3x and twitch's 3.0 are the 4x rung (hsRungUrl)
  [/^https:\/\/cdn\.betterttv\.net\/emote\/[^/]+\/([1-3])x(?:\.[a-z0-9]+)?$/, { 1: 1, 2: 2, 3: 4 }],
  [/^https:\/\/cdn\.frankerfacez\.com\/emote\/\d+\/([124])(?:\.[a-z0-9]+)?$/, { 1: 1, 2: 2, 4: 4 }],
  [/^https:\/\/static-cdn\.jtvnw\.net\/emoticons\/v2\/[^/]+\/[^/]+\/[^/]+\/([1-3])\.0$/, { 1: 1, 2: 2, 3: 4 }],
]
function hsEmoteNat(src, naturalH) {
  if (typeof src !== 'string' || !(naturalH > 0)) return 0
  for (const [re, rung] of HS_NAT_RUNGS) {
    const f = rung[re.exec(src)?.[1] ?? '']
    if (!f) continue
    const h = Math.round(naturalH / f)
    return h >= 1 && h < 32 ? +(h / 32).toFixed(4) : 0
  }
  return 0
}

// chat url -> how much of the row's emote height its own 1x draws (0..1); only an emote under 32px has one
const _hsEmoteNat = new Map()

// a wrapper's style attribute with the emote's learned own size added (` style="width:36px"` or ''), so a
// returning emote is drawn at its own size from its first paint
function hsNatStyle(style, key) {
  const n = _hsEmoteNat.get(key)
  if (!n) return style
  return style ? style.replace(/"$/, `;--hs-nat:${n}"`) : ` style="--hs-nat:${n}"`
}

/**
 * Learn a loaded chat picture's own size and put it on its wrapper. Run for the whole batch BEFORE the box widths are
 * read, so what is pinned after is the picture's final width. Only a chat row's picture (never a composer chip, so
 * nothing runs on the keystroke path), and not a bttv oversize one (--hs-os has its own ratio). True when a newly
 * learned size needs saving.
 * @param {HTMLImageElement} im
 */
function hsNatLearn(im) {
  const mw =
    im.classList.contains('hs-mc-emote') && im.complete && !im.style.getPropertyValue('--hs-os')
      ? /** @type {HTMLElement | null} */ (im.closest('.hs-mc-emote-wrapper'))
      : null
  const key = mw?.dataset.emoteUrl
  const nat = key && hsEmoteNat(im.currentSrc || im.src, im.naturalHeight)
  if (!mw || !key || !nat) return false
  const fresh = _hsEmoteNat.get(key) !== nat
  if (fresh) {
    _hsEmoteNat.set(key, nat)
    if (_hsEmoteNat.size > 2000) _hsEmoteNat.delete(_hsEmoteNat.keys().next().value)
  }
  if (mw.style.getPropertyValue('--hs-nat') !== String(nat)) mw.style.setProperty('--hs-nat', String(nat))
  return fresh
}
