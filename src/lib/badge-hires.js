// Hi-res badge preview, shared by the native tooltip (content.js) and the
// overlay's (multichat/tooltips.js). Inline badges render at 18px (1x); the
// tooltip shows them at 72px, so we want the CDN's largest variant. Only
// 7TV/FFZ/twitch expose size variants and their max differs (7TV 3x-4x, FFZ 4,
// twitch 3), so candidates are listed descending and probed in turn. BTTV and
// Chatterino are single-resolution: nothing to upgrade. Heatsync's sub badge
// art (heatsync.org/assets/badges/sub/sub-NNN-18.png|webp) has a 72px and a
// 36px of the same file, the moving webp too.
// Every badge is drawn 18 CSS px, but each provider's answer is its smallest file (18px). On any screen above
// 1x (a laptop, browser zoom, a --force-device-scale-factor=1.25 window) that stretches 18 real pixels over 22
// or more and blurs. The same badge also lives at bigger sizes under a rewritable name, so every badge img
// offers its files as 1x/2x/4x (3x too for 7tv, which makes 18/36/54/72) and the browser takes the one at least
// as dense as the screen, at the same layout size. Each provider's rule, with the pixel height of each file
// (src/images/url.rs badge_rung in the desktop app is the same table):
//   twitch      static-cdn.jtvnw.net/badges/v1/<uuid>/1|2|3       18 36 72
//   ffz         cdn.frankerfacez.com/badge/<id>/1|2|4             18 36 72   (a room's mod/vip badge: /room/.../1|2|4)
//   7tv         cdn.7tv.app/badge/<id>/1x|2x|3x|4x.<ext>          18 36 54 72
//   chatterino  fourtf.com/chatterino/badges/<name>[2x|3x].png    18 36 72
//   heatsync    lib/sub-badge.js builds its own set (18, 36, 72, png and webp)
// '' for any other address (bttv has one file, kick's art is vector).
const BADGE_ART = [
  { re: /^(https:\/\/static-cdn\.jtvnw\.net\/badges\/v1\/[0-9a-f-]{36}\/)[1-3]$/i, ext: false, names: ['1', '2', '3'] },
  {
    re: /^(https:\/\/cdn\.frankerfacez\.com\/(?:badge\/\d+|room\/[\w-]+(?:\/[\w-]+)*)\/)[124]$/,
    ext: false,
    names: ['1', '2', '4'],
  },
  {
    re: /^(https:\/\/cdn\.7tv\.app\/badge\/[0-9A-Za-z]+\/)[1-4]x(\.(?:webp|avif|png|gif))$/,
    ext: true,
    names: ['1x', '2x', '3x', '4x'],
  },
  { re: /^(https:\/\/fourtf\.com\/chatterino\/badges\/[\w-]+?)(?:[23]x)?(\.png)$/, ext: true, names: ['', '2x', '3x'] },
]
// `ext`: the address ends in a file extension to keep. The density of file i is 1, 2, 4 (7tv: 1, 2, 3, 4).
/** @param {unknown} src */
function badgeSrcset(src) {
  if (typeof src !== 'string') return ''
  for (const { re, ext, names } of BADGE_ART) {
    const m = re.exec(src)
    if (!m) continue
    const dens = names.length === 4 ? [1, 2, 3, 4] : [1, 2, 4]
    const end = ext ? m[2] : ''
    return names.map((n, i) => `${m[1]}${n}${end} ${dens[i]}x`).join(', ')
  }
  return ''
}

function hiResBadgeCandidates(src) {
  if (!src) return []
  if (/\/assets\/badges\/sub\/sub-\d{3}-18\.(png|webp)$/.test(src))
    return ['72', '36'].map((s) => src.replace(/-18\.(png|webp)$/, `-${s}.$1`))
  if (src.includes('7tv'))
    return ['4x', '3x', '2x'].map((s) =>
      src.replace(/\/[1-4]x(\.\w+)?(\?.*)?$/i, (_m, ext, q) => `/${s}${ext || ''}${q || ''}`),
    )
  if (src.includes('frankerfacez'))
    return ['4', '2'].map((s) => src.replace(/\/[1-4](\?.*)?$/, (_m, q) => `/${s}${q || ''}`))
  // Twitch native badges (sub/bits/mod/vip) — URLs end in /1, /2, /3 (max 3, no 4x)
  if (src.includes('jtvnw')) return ['3', '2'].map((s) => src.replace(/\/[1-3](\?.*)?$/, (_m, q) => `/${s}${q || ''}`))
  return []
}

// Keep the 1x showing, probe each hi-res candidate, swap img.src to the first
// that loads. No blank flash, no broken-image icon when a variant 404s.
function upgradeBadgeImg(img, src) {
  const cands = hiResBadgeCandidates(src).filter((u) => u && u !== src)
  let i = 0
  const tryNext = () => {
    if (i >= cands.length || !img.isConnected) return
    const url = cands[i++]
    const probe = new Image()
    probe.onload = () => {
      if (img.isConnected && img.dataset.hsBadgeOrig === src) img.src = url
    }
    probe.onerror = tryNext
    probe.src = url
  }
  tryNext()
}
