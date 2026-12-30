// Tooltips - toast, emote tooltip, user profile card, link preview
// Note: all innerHTML usage passes content through escapeHtml() first (see src/lib/utils.js)

// module scope resets on re-injection, so a fresh instance re-registers
// after the old one's teardown; window-scope survives takeover and leaves
// handlers dead until hard refresh
const _onceGuardsTooltips = {}

// Command-receipt capture stack — the slash-command dispatcher wrapper
// (runSlashCommandWithReceipt, src/multichat/input.js) pushes a frame here
// while a handler runs, so an 'error' toast fired mid-command attaches its
// text to that command's inline receipt instead of just scrolling past as a
// toast. A stack, not one slot, so nothing breaks if a handler's own await
// chain re-enters this (each frame only ever reads/writes itself). Empty the
// overwhelming rest of the time — the check below is a length read.
const _cmdReceiptStack = []
/**
 * @param {string} msg
 * @param {string} [type]
 * @param {{platform: string, channel: string}} [follow] a followers-only refusal: the toast carries the link to follow
 */
function showToast(msg, type, follow) {
  if (type === 'error' && _cmdReceiptStack.length) {
    const top = _cmdReceiptStack[_cmdReceiptStack.length - 1]
    if (!top.reason) top.reason = msg // first error wins — usually the root cause
  }
  // Routed through HsNotifs (notifs.js) — single source of truth for layers,
  // dedup, lifecycle. Adding/removing notif types happens there.
  try {
    if (follow)
      HsNotifs.emit('follow-needed', { text: msg, platform: follow.platform, channel: follow.channel.toLowerCase() })
    else HsNotifs.emit('toast', { text: msg, level: type })
  } catch (_) {
    // Fallback if manager somehow unavailable (shouldn't happen — same IIFE)
    console.warn('[heatsync-mc]', type || 'info', msg)
  }
}

// Badge hover tooltip (4x preview with name)
let badgeTooltip = null

function ensureBadgeTooltip() {
  if (!badgeTooltip || !document.contains(badgeTooltip)) {
    badgeTooltip = document.createElement('div')
    badgeTooltip.id = 'hs-badge-tooltip'
    const img = document.createElement('img')
    const name = document.createElement('span')
    name.className = 'tooltip-name'
    const source = document.createElement('span')
    source.className = 'tooltip-source'
    badgeTooltip.appendChild(img)
    badgeTooltip.appendChild(name)
    badgeTooltip.appendChild(source)
    document.body.appendChild(cleanup.trackNode(badgeTooltip))
  }
  return badgeTooltip
}

/** a badge picture the 4x preview opens on: a chat badge, or the img of heatsync's sub badge <picture> */
function isBadgeImg(el) {
  return (
    el?.tagName === 'IMG' &&
    (el.classList?.contains('hs-mc-badge-img') || el.parentElement?.classList?.contains('hs-sub-badge') === true)
  )
}

function showBadgeTooltip(badgeImg, badgeName) {
  const tooltip = ensureBadgeTooltip()
  hsAppendLastIfNeeded(tooltip)
  const img = tooltip.querySelector('img')
  // currentSrc: the file a <picture> chose (the sub badge's moving webp unless motion is reduced)
  const shown = badgeImg.currentSrc || badgeImg.src
  img.dataset.hsBadgeOrig = shown
  img.src = shown
  upgradeBadgeImg(img, shown)
  img.alt = badgeName
  img.style.width = '72px'
  img.style.height = '72px'
  const nameEl = tooltip.querySelector('.tooltip-name')
  if (nameEl) nameEl.textContent = badgeName
  // Detect source from URL
  const src = shown
  const sourceLabel = src.includes('betterttv')
    ? 'BTTV'
    : src.includes('frankerfacez')
      ? 'FFZ'
      : src.includes('7tv')
        ? '7TV'
        : src.includes('jtvnw.net')
          ? 'Twitch'
          : src.includes('kick')
            ? 'Kick'
            : src.includes('googleusercontent') || src.includes('ggpht')
              ? 'YouTube'
              : ''
  const sourceEl = tooltip.querySelector('.tooltip-source')
  if (sourceEl) {
    sourceEl.textContent = sourceLabel
    sourceEl.className = 'tooltip-source'
  }

  tooltip.style.left = '-9999px'
  tooltip.style.top = '-9999px'
  tooltip.classList.add('visible')
  positionTooltipAtElement(tooltip, badgeImg)
  requestAnimationFrame(() => positionTooltipAtElement(tooltip, badgeImg))
}

function hideBadgeTooltip() {
  if (badgeTooltip) badgeTooltip.classList.remove('visible')
}

// Emote hover tooltip (4x preview with source color)
let emoteTooltip = null

function ensureEmoteTooltip() {
  if (!emoteTooltip || !document.contains(emoteTooltip)) {
    emoteTooltip = document.createElement('div')
    emoteTooltip.id = 'hs-emote-tooltip'
    emoteTooltip.innerHTML = `
        <img src="" alt="">
        <span class="tooltip-name"></span>
        <span class="tooltip-source"></span>
      `
    // Composite-stack preview container (scaled base+overlays for emote nests).
    // Built via DOM, inserted before the name so it occupies the thumbnail slot.
    const stackBox = document.createElement('span')
    stackBox.className = 'tooltip-stack'
    emoteTooltip.insertBefore(stackBox, emoteTooltip.querySelector('.tooltip-name'))
    document.body.appendChild(cleanup.trackNode(emoteTooltip))
  }
  return emoteTooltip
}

// Set of hi-res URLs we've successfully preloaded. Once an emote is in here,
// skip the 1x→4x swap entirely on next hover (no flicker, no re-fetch).
const _hiResLoaded = new Set()

// Clone a collapsed stack's composited emotes into the tooltip and blow it up
// SCALE×. transform: scale keeps base+overlay grid alignment intact; the outer
// box is sized to the scaled footprint so the tooltip lays out around it.
const STACK_PREVIEW_SCALE = 4
// Largest scale ≤ 4× whose footprint still fits the viewport, so a wide/tall
// composite (a 384×128 overlay → 1536×512 at 4×, or a 50-deep nest) is shown
// WHOLE instead of clipping off-screen — positioning only clamps placement,
// never size. 4× when it fits; auto-fits down when it doesn't. baseW/H are the
// UNSCALED footprint; reserve room for the name + source chip rendered below.
const PREVIEW_VIEWPORT_MARGIN = 12 // edge breathing room
const PREVIEW_RESERVE_V = 96 // tooltip padding + name + source chip
const PREVIEW_RESERVE_H = 16 // tooltip L/R padding
function fitPreviewScale(baseW, baseH) {
  if (!baseW || !baseH) return STACK_PREVIEW_SCALE
  const availW = window.innerWidth - PREVIEW_VIEWPORT_MARGIN * 2 - PREVIEW_RESERVE_H
  const availH = window.innerHeight - PREVIEW_VIEWPORT_MARGIN * 2 - PREVIEW_RESERVE_V
  return Math.min(STACK_PREVIEW_SCALE, availW / baseW, availH / baseH)
}
function buildStackPreview(box, stackEmotes, onResize) {
  const liveImgs = [...stackEmotes.querySelectorAll('img')]
  const clone = stackEmotes.cloneNode(true)
  const imgs = [...clone.querySelectorAll('img')]
  imgs.forEach((im, i) => {
    // Blocked pieces stay hidden in the preview too — recovering hsOrigSrc or
    // hi-res-upgrading them would repaint an asset the viewer blocked.
    if (im.closest('.hs-state-blocked') || im.dataset.hsInputBlocked === '1') {
      im.src = HS_TRANSPARENT_PX
      im.style.setProperty('visibility', 'hidden', 'important')
      return
    }
    const orig = im.dataset.hsOrigSrc || im.src
    // Overlay emotes render at native intrinsic size (width:auto +
    // object-fit:none), so swapping their src to the 4x hi-res asset balloons
    // that box 4x — and the stack's own scale(4) below then multiplies it to
    // 16x (the giant tooltip). Pin each overlay to the size it renders at in
    // chat and switch to object-fit:contain so the hi-res asset scales DOWN
    // into that box (sharp, not huge); scale(4) supplies the 4x preview.
    let pinned = true
    if (im.classList.contains('hs-mc-overlay-emote')) {
      // Only a LOADED live img has a real box: a lazy one that never reached the
      // viewport collapses to a few px, and pinning to that shrank the overlay to
      // a sliver until the next hover (when it had loaded). Unloaded overlays keep
      // their 1x asset instead, whose intrinsic size is what chat renders.
      const live = liveImgs[i]
      const lw = live?.naturalWidth ? live.offsetWidth : 0,
        lh = live?.naturalWidth ? live.offsetHeight : 0
      if (lw && lh) {
        im.style.setProperty('width', `${lw}px`, 'important')
        im.style.setProperty('height', `${lh}px`, 'important')
        im.style.setProperty('object-fit', 'contain', 'important')
      } else {
        pinned = false
      }
    }
    const hi = pinned ? getHighResUrl(orig) : null
    if (hi) im.src = hi
    im.removeAttribute('loading') // force eager — see sizeBox note below
    im.style.filter = ''
  })
  clone.style.transformOrigin = 'top left'
  // Initial 4× guess for first-paint positioning; sizeBox (rAF, below) recomputes
  // the viewport-fit scale once the clone's real footprint is measurable.
  clone.style.transform = `scale(${STACK_PREVIEW_SCALE})`
  box.style.display = 'block'
  box.replaceChildren(clone)
  // Size the box to the clone's OWN footprint, never the live in-chat rect: a
  // stacked emote in a scrolled-off row is a loading="lazy" img that never
  // entered the viewport (naturalWidth 0, the grid collapses it to ~4px), so
  // the old rect was a sliver — the box came out tiny while the now-eager
  // clone loaded full-size and spilled out past it (.tooltip-stack is
  // overflow:visible). offsetWidth/Height ignore the transform, giving the
  // unscaled layout box. Measure in rAF (the tooltip is display:none until
  // .visible is added right after this returns) and re-measure as each lazy /
  // hi-res image finishes loading so the box grows to the real composite.
  const sizeBox = () => {
    const baseW = clone.offsetWidth,
      baseH = clone.offsetHeight
    const scale = fitPreviewScale(baseW, baseH)
    clone.style.transform = `scale(${scale})`
    box.style.width = `${baseW * scale}px`
    box.style.height = `${baseH * scale}px`
    // The tooltip is placed from its size, and this box changes size when the
    // hi-res images land: re-place it, or a first hover stays mis-anchored
    // until the pointer leaves and returns (when the images are cached).
    onResize?.()
  }
  requestAnimationFrame(sizeBox)
  imgs.forEach((im) => {
    if (!im.complete) im.addEventListener('load', sizeBox, { once: true })
  })
}

// ─── Composition line ────────────────────────────────────────────────────────
// A stacked/modified emote is a recipe, and the tooltip used to show only a
// flat "A + B + C" of names with no indication of which modifiers were applied,
// in what order, or which provider each piece came from. Render the whole
// composition instead, colour-coded, base → overlays → effects in order.
//
// Provider is inferred from the token SHAPE: "ffz*" is FrankerFaceZ, anything
// ending in "!" is BetterTTV. Brand colours match the source chips already used
// elsewhere in this tooltip.
const HS_TT_PROVIDER_COLOR = {
  '7tv': 'var(--hs-cyan)',
  bttv: 'var(--hs-red)',
  ffz: 'var(--hs-fg)',
  twitch: HS_PLAT_COLORS.twitch,
  kick: 'var(--hs-green)',
}

function hsTtModProvider(tok) {
  if (/^ffz/i.test(tok)) return 'ffz'
  if (tok.endsWith('!') || /^c!#/i.test(tok)) return 'bttv'
  return null
}

/** One coloured chip. `dim` renders the connector glyphs, not a value. */
function hsTtChip(text, color, cls) {
  const el = document.createElement('span')
  el.className = `tooltip-piece${cls ? ` ${cls}` : ''}`
  if (color) el.style.color = color
  el.textContent = text
  return el
}

/**
 * Build "BASE + OVERLAY + OVERLAY  ·  w! c!" into nameEl.
 * `pieces` = [{name, source}] in stack order; `mods` = ordered token strings.
 */
function hsTtRenderComposition(nameEl, pieces, mods) {
  nameEl.replaceChildren()
  const MAX = 8
  const shown = pieces.slice(0, MAX)
  shown.forEach((p, i) => {
    if (i) nameEl.appendChild(hsTtChip(' + ', null, 'tooltip-join'))
    nameEl.appendChild(hsTtChip(p.name, HS_TT_PROVIDER_COLOR[p.source] || null, i ? 'tooltip-overlay' : 'tooltip-base'))
  })
  if (pieces.length > MAX) nameEl.appendChild(hsTtChip(` +${pieces.length - MAX} more`, null, 'tooltip-join'))
  if (mods?.length) {
    // Effects are ordered — "w! c!" reads left-to-right as applied.
    nameEl.appendChild(hsTtChip('  ·  ', null, 'tooltip-join'))
    mods.forEach((m, i) => {
      if (i) nameEl.appendChild(hsTtChip(' ', null, 'tooltip-join'))
      const prov = hsTtModProvider(m)
      const chip = hsTtChip(m, HS_TT_PROVIDER_COLOR[prov] || 'var(--hs-fg)', 'tooltip-mod')
      // c!#rrggbb tints — show the actual colour as the chip's own colour.
      const hex = m.match(/^c!#?([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/)
      if (hex) chip.style.color = `#${hex[1]}`
      nameEl.appendChild(chip)
    })
  }
}

/**
 * Park a popover last in <body> — the DOM-order tiebreak that puts it above
 * other max-int siblings — without re-parenting it when it is already there.
 *
 * Moving a connected node is never free: it invalidates style and layout for
 * the document, and Twitch/Kick/YouTube documents are not small. The show*
 * paths run on mouseover, which re-fires whenever chat rebuilds the row under
 * a stationary cursor, so on a busy channel the unconditional append was doing
 * that repeatedly per second for no change in outcome.
 *
 * Counted when hs_tip_debug is set (see hsTipStats) so the cost is measurable
 * rather than argued about.
 */
function hsAppendLastIfNeeded(node) {
  if (node.parentNode === document.body && document.body.lastElementChild === node) {
    hsTipStats.appendSkipped++
    return
  }
  hsTipStats.appendMoved++
  document.body.appendChild(cleanup.trackNode(node))
}

/**
 * Hover-path counters. Free when unused (four integer bumps); `hs_tip_debug` in
 * localStorage additionally installs a longtask observer, so a report of "the
 * whole machine stutters while I hover" can be answered with numbers instead of
 * a third theory. Read it with `window.__hsTipStats` from the page console.
 */
const hsTipStats = { emoteShow: 0, userShow: 0, appendMoved: 0, appendSkipped: 0, longTasks: 0, longestMs: 0 }
try {
  if (typeof window !== 'undefined') {
    window.__hsTipStats = hsTipStats
    if (localStorage.getItem('hs_tip_debug')) {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          hsTipStats.longTasks++
          if (entry.duration > hsTipStats.longestMs) hsTipStats.longestMs = Math.round(entry.duration)
        }
      }).observe({ entryTypes: ['longtask'] })
    }
  }
} catch (_) {
  /* no window (tests) or longtask unsupported — counters still work */
}

/** Ordered effect tokens stamped on a wrapper by _hsMcApplyMods. */
function hsTtModsOf(el) {
  const raw = el?.dataset?.hsMods || el?.closest?.('[data-hs-mods]')?.dataset?.hsMods || ''
  return raw ? raw.split(/\s+/).filter(Boolean) : []
}

/**
 * What an emote's hover label says about where it really comes from: its provider, and its scope ("7tv
 * channel", "twitch follower", "7tv personal") when the emote carries one (data-scope, stamped where the global and channel sets are built;
 * shared/emote-source-label.ts decides which). The scope word is translated, the provider's name is not.
 * "heatsync" only for a file heatsync itself hosts (an upload); a saved copy of a 7tv emote, a sender's inventory
 * row and a ticket's pick say 7tv, because the address they draw from does. An origin nothing says = no words:
 * the card shows the name alone, never a guess and never "heatsync".
 * @returns {{provider: string, words: string}}
 */
function hsTipSourceWords(source, scope, url) {
  const named = hsEmoteLaw.emoteSourceLabel({ provider: source, scope, url })
  const provider = named.provider
  if (!provider) return { provider: '', words: '' }
  const words = named.scope ? t(`mc_tip_src_${named.scope}`, [provider]) : provider
  return { provider, words }
}

function showEmoteTooltip(e, emoteName, emoteUrl, state, source, hoveredImg, owner) {
  // A blocked emote's real asset must never paint here — the 4x preview would
  // defeat the chat-side hiding (and hsOrigSrc exists precisely to recover the
  // hidden url). Name + "blocked" label still show; the image slot stays empty.
  if (state === 'blocked') emoteUrl = HS_TRANSPARENT_PX
  hsTipStats.emoteShow++
  const tooltip = ensureEmoteTooltip()
  // Re-append to body so DOM order tiebreaks above other max-int siblings
  // (reply-stack overlay sits at the same z-index). Only when it isn't already
  // last: chat rebuilds rows constantly, so the cursor sitting still still
  // re-fires mouseover, and re-parenting a live node dirties style+layout for
  // the whole document every time. Being last child is the entire point of the
  // move, so when that already holds there is nothing to do.
  hsAppendLastIfNeeded(tooltip)
  // A fresh <img> for every hover. A reused one keeps painting the PREVIOUS emote's picture under this
  // emote's name until the new picture arrives (firefox does exactly that), and the previous hover's
  // hi-res upgrade lands on the element it was started for, which is now detached.
  const img = document.createElement('img')
  img.alt = ''
  tooltip.querySelector('img').replaceWith(img)
  const stackBox = tooltip.querySelector('.tooltip-stack')
  const nameEl = tooltip.querySelector('.tooltip-name')
  const stateEl = tooltip.querySelector('.tooltip-source')

  // Emote nest (collapsed stack): preview the whole composite — base + every
  // zero-width overlay — scaled up together, instead of just the one img the
  // cursor happened to land on. Uniform 4× keeps the in-chat overlay alignment.
  const stackEmotes = hoveredImg
    ?.closest?.('.hs-mc-emote-stack:not(.expanded)')
    ?.querySelector(':scope > .hs-mc-emote-stack-emotes')
  if (stackEmotes && stackEmotes.children.length > 1) {
    img.style.display = 'none'
    buildStackPreview(stackBox, stackEmotes, () => {
      if (tooltip.classList.contains('visible')) positionTooltipAtElement(tooltip, hoveredImg || e.target)
    })
    // Name lists the emotes in the nest, base first. A deep nest (50 overlays)
    // would otherwise join into a 500-char label that blows the tooltip past the
    // viewport — the composite IMAGE already shows every overlay, so the label
    // only needs to identify them: cap to the first few + a "+N more" tail.
    // Every piece of the nest, colour-coded by provider, plus the ordered
    // effect list gathered from each piece's data-hs-mods.
    const pieces = [...stackEmotes.children]
      .map((w) => ({
        name: w.dataset?.emoteName || w.querySelector('img')?.alt || '',
        source: w.dataset?.source || w.querySelector('img')?.dataset?.source || '',
      }))
      .filter((p) => p.name)
    const stackMods = []
    for (const w of stackEmotes.children) for (const m of hsTtModsOf(w)) stackMods.push(m)
    if (pieces.length) hsTtRenderComposition(nameEl, pieces, stackMods)
    else nameEl.textContent = emoteName
  } else if (state === 'cw') {
    // A censored emote has no image to enlarge — preview the same category box
    // the chat line shows, never a broken <img> for the withheld url.
    const cwCat = (hoveredImg || e.target)?.closest?.('.hs-mc-emote-cw')?.dataset.cw || ''
    const box = document.createElement('span')
    box.className = 'hs-mc-emote-wrapper hs-mc-emote-cw'
    box.dataset.cw = cwCat
    box.textContent = cwCat
    img.style.display = 'none'
    stackBox.style.display = 'block'
    stackBox.replaceChildren(box)
    nameEl.textContent = emoteName
  } else {
    stackBox.style.display = 'none'
    stackBox.replaceChildren()
    img.style.display = ''
    // Same fit-to-viewport cap as the composite path: a lone wide/tall emote
    // (up to 384×128) blown to 4× is 1536×512 — scale down if it would clip.
    // Use the VISUAL (transformed) size so a w!/ffzW/h!-modified emote previews at
    // its modified proportions. offsetWidth ignores the CSS transform, so a wide
    // emote's hover preview would otherwise shrink back to the un-modified base
    // square while the in-chat copies stay wide (reported "shows the base image").
    const _vRect = hoveredImg?.getBoundingClientRect()
    const baseW = _vRect?.width || hoveredImg?.offsetWidth || 28
    const baseH = _vRect?.height || hoveredImg?.offsetHeight || 28
    const scale = fitPreviewScale(baseW, baseH)
    img.style.width = `${baseW * scale}px`
    img.style.height = `${baseH * scale}px`
    // A w!/ffzW/h! emote is stretched by its transform, and we sized the box to
    // that stretched footprint above — so FILL it. The CSS default is
    // object-fit:contain, which would letterbox the base-aspect image inside the
    // wide/tall box (the reported "small version inside the hovered one"). Plain
    // emotes keep contain.
    img.style.objectFit = hoveredImg?.closest?.('.hs-mc-emote-wrapper')?.dataset?.hsModSx ? 'fill' : ''
    img.alt = emoteName
    const hiResUrl = getHighResUrl(emoteUrl)
    if (hiResUrl !== emoteUrl && _hiResLoaded.has(hiResUrl)) {
      // Already preloaded — go straight to hi-res, no swap-flicker.
      img.src = hiResUrl
    } else {
      // First time: show 1x immediately, upgrade in background. The hi-res URL
      // is cached after first load so subsequent hovers are flicker-free.
      img.src = emoteUrl
      if (hiResUrl !== emoteUrl) {
        const hiRes = new Image()
        hiRes.onload = () => {
          _hiResLoaded.add(hiResUrl)
          if (_hiResLoaded.size > 2000) _hiResLoaded.delete(_hiResLoaded.values().next().value)
          if (img.alt === emoteName) img.src = hiResUrl
        }
        hiRes.src = hiResUrl
      }
    }
    // A lone emote can still carry effects ("Kappa w! c!") — show them in the
    // order applied, same colour coding as the stack path.
    const soloMods = hsTtModsOf(hoveredImg)
    if (soloMods.length) hsTtRenderComposition(nameEl, [{ name: emoteName, source }], soloMods)
    else nameEl.textContent = emoteName
  }

  // Show state with source for globals. 2-state model: 'unadded' is no
  // longer a user-facing tier (click pastes, doesn't add — auto-add fires
  // at send time silently), so fall it through to the source-label branch.
  // The VIEWER-relative label is "saved" only when it's in YOUR set (state
  // 'owned'). Any other emote says where it really comes from: its provider,
  // and its scope ("7tv channel") when the emote carries one (data-scope,
  // stamped where the global and channel sets are built;
  // shared/emote-source-label.ts decides the words). Where an inventory kept
  // it (data-inv) is no origin: "heatsync" only for a file heatsync hosts, a
  // saved copy of a 7tv emote says 7tv, and an unplaceable one says nothing.
  const wrapper = (hoveredImg || e.target)?.closest?.('.hs-mc-emote-wrapper')
  const scope = wrapper?.dataset.scope || hoveredImg?.dataset?.scope || ''
  const { provider, words: providerWords } = hsTipSourceWords(source, scope, emoteUrl)
  let label
  if (state === 'owned') {
    label = t('mc_emote_in_set')
  } else if (state === 'blocked') {
    label = t('mc_emote_blocked')
  } else if (state === 'cw') {
    label = (hoveredImg || e.target)?.closest?.('.hs-mc-emote-cw')?.dataset.cw || t('mc_tip_hidden')
  } else {
    // Global / channel / sub - show source with appropriate scope; no known origin = no provider word
    const sourceName = providerWords
    if (state === 'sub') {
      // Twitch sub emote — show broadcaster as scope so it's specific
      label = owner && sourceName ? t('mc_tip_owner_sub', [owner, sourceName]) : sourceName
    } else {
      label = sourceName
    }
  }
  // Stale-emote ghost hint: append "· removed by @actor" if the hovered
  // wrapper carries data-stale-actor (set by main.js channel_emote_removed).
  const staleActor = wrapper?.dataset.staleActor || ''
  const isStale = wrapper?.classList.contains('hs-state-stale')
  if (isStale) {
    label = staleActor ? t('mc_tip_removed_by', [label, staleActor]) : t('mc_tip_removed_from_channel', [label])
  }
  // v1.6 NSFW — flagged emotes get an explicit suffix so viewers who
  // opted in know which emotes are filtered for everyone else.
  const pickerWrap = (hoveredImg || e.target)?.closest?.('.hs-mc-picker-emote-wrap')
  const isNsfw =
    wrapper?.classList.contains('hs-state-nsfw') ||
    pickerWrap?.classList.contains('hs-state-nsfw') ||
    hoveredImg?.classList?.contains?.('hs-state-nsfw')
  if (isNsfw) label = t('mc_tip_nsfw', [label])
  stateEl.textContent = label
  // the fill follows the provider the label names; no provider named = no fill (never the raw source word)
  const fillKey = provider ? hsEmoteLaw.emoteSourceClass(provider) : ''
  const srcClass = state !== 'owned' && state !== 'blocked' && fillKey ? ` ${fillKey}` : ''
  stateEl.className = `tooltip-source ${state || 'global'}${srcClass}${isStale ? ' stale' : ''}${isNsfw ? ' nsfw' : ''}`

  // Position: anchor above the emote element
  const anchorEl = hoveredImg || e.target
  tooltip.style.left = '-9999px'
  tooltip.style.top = '-9999px'
  tooltip.classList.add('visible')
  // Double-position: first pass gets approximate, rAF gets exact after layout
  positionTooltipAtElement(tooltip, anchorEl)
  requestAnimationFrame(() => positionTooltipAtElement(tooltip, anchorEl))
}

function showEmojiTooltip(targetEl, emoji, name) {
  const tooltip = ensureEmoteTooltip()
  hsAppendLastIfNeeded(tooltip)
  const img = tooltip.querySelector('img')
  const nameEl = tooltip.querySelector('.tooltip-name')
  const stateEl = tooltip.querySelector('.tooltip-source')

  // Hide the image, show emoji character at 4x instead
  img.style.display = 'none'
  const stackBox = tooltip.querySelector('.tooltip-stack')
  if (stackBox) {
    stackBox.style.display = 'none'
    stackBox.replaceChildren()
  }

  // Build emoji preview using safe DOM methods
  nameEl.textContent = ''
  const emojiChar = document.createElement('span')
  Object.assign(emojiChar.style, {
    fontSize: '64px',
    lineHeight: '1',
    fontVariantEmoji: 'emoji',
    display: 'block',
    textAlign: 'center',
  })
  emojiChar.textContent = emoji
  const label = document.createElement('span')
  Object.assign(label.style, { display: 'block', marginTop: '4px' })
  label.textContent = `:${name}:`
  nameEl.appendChild(emojiChar)
  nameEl.appendChild(label)

  stateEl.textContent = t('mc_tip_emoji')
  stateEl.className = 'tooltip-source'

  tooltip.style.left = '-9999px'
  tooltip.style.top = '-9999px'
  tooltip.classList.add('visible')
  positionTooltipAtElement(tooltip, targetEl)
  requestAnimationFrame(() => positionTooltipAtElement(tooltip, targetEl))
}

// Refresh tooltip text/color if it's currently showing the given emote
function refreshEmoteTooltip(emoteName, newState) {
  if (!emoteTooltip?.classList.contains('visible')) return
  const nameEl = emoteTooltip.querySelector('.tooltip-name')
  if (nameEl?.textContent !== emoteName) return
  const stateEl = emoteTooltip.querySelector('.tooltip-source')
  if (!stateEl) return
  const labels = { owned: t('mc_emote_in_set'), blocked: t('mc_emote_blocked') }
  stateEl.textContent = labels[newState] || newState
  stateEl.className = `tooltip-source ${newState || 'global'}`
  // 2-state model: cross-highlight is white for everything except blocked
  // (red). No orange middle tier exists anymore, so the live-resync that
  // used to chase unadded→owned ladder transitions collapses to a single
  // blocked-vs-not check.
  const hl = newState === 'blocked' ? 'var(--hs-danger)' : 'var(--hs-fg)'
  _hlColor = hl
  for (const el of document.querySelectorAll('.hs-emote-highlight, .hs-stack-hl'))
    el.style.setProperty('--hs-highlight-color', hl)
}

function hideEmoteTooltip() {
  if (emoteTooltip) {
    emoteTooltip.classList.remove('visible')
    // Reset img display for next emote hover
    const img = emoteTooltip.querySelector('img')
    if (img) img.style.display = ''
    // Clear any stack composite so the next plain hover isn't oversized
    const stackBox = emoteTooltip.querySelector('.tooltip-stack')
    if (stackBox) {
      stackBox.style.display = 'none'
      stackBox.replaceChildren()
    }
  }
}

// Emotes a logs surface draws itself (server-rendered archive lines, the chat
// logs panel, a card's recent lines) are bare <img>s with no .hs-mc-emote class
// and no wrapper, so the hover preview never saw them.
function isLogEmoteImg(el) {
  return (
    el?.tagName === 'IMG' &&
    (el.classList.contains('hs-archive-emote') ||
      el.classList.contains('hs-cl-emote') ||
      (el.classList.contains('emote') && !!el.closest('.hs-card-log-body')))
  )
}

function setupEmoteTooltipHandlers() {
  if (_onceGuardsTooltips.emoteTooltipSetup) return
  _onceGuardsTooltips.emoteTooltipSetup = true

  cleanup.addEventListener(
    document,
    'mouseover',
    (e) => {
      const target = e.target

      // Badge hover: show 4x preview with name
      const badgeImg = isBadgeImg(target) ? target : null
      if (badgeImg) {
        const badgeName = badgeImg.title || badgeImg.alt || ''
        if (badgeName) {
          showBadgeTooltip(badgeImg, badgeName)
        }
        return
      }

      // Emoji hover: show 4x preview
      const emojiSpan = target.closest('.hs-mc-emoji')
      if (emojiSpan) {
        const name = emojiSpan.dataset.emojiName || emojiSpan.title?.replace(/:/g, '') || ''
        showEmojiTooltip(emojiSpan, emojiSpan.textContent, name)
        return
      }

      // Check wrapper first, then IMG. Input chips (.hs-input-emote) also
      // surface the tooltip so users can read name + state without leaving
      // the input box.
      // Picker emotes hide their <img> on hover (green/orange overlay) and
      // blocked picker emotes hide it permanently, so the steady hover target
      // is the .hs-mc-picker-emote-wrap span, not the img. Resolve to the inner
      // img — mirrors findEmoteTarget so the 4x tooltip + name show in-picker.
      const wrapper = target.closest('.hs-mc-emote-wrapper')
      const pickerWrap = !wrapper ? target.closest('.hs-mc-picker-emote-wrap') : null
      // Picker search/discover rows live in .hs-discover-item with an
      // .hs-discover-thumb img — different DOM structure than the grid
      // (.hs-mc-picker-emote-wrap) but the same intent: hover should
      // surface the 4x preview + name + state.
      const discoverItem = !wrapper && !pickerWrap ? target.closest('.hs-discover-item') : null
      const img = wrapper
        ? wrapper.querySelector('img')
        : pickerWrap
          ? pickerWrap.querySelector('img')
          : discoverItem
            ? discoverItem.querySelector('img.hs-discover-thumb')
            : target.tagName === 'IMG' &&
                (target.classList.contains('hs-mc-emote') ||
                  target.classList.contains('hs-mc-picker-emote') ||
                  target.classList.contains('hs-input-emote') ||
                  target.classList.contains('hs-discover-thumb') ||
                  isLogEmoteImg(target))
              ? target
              : null
      if (!img && !wrapper && !pickerWrap && !discoverItem) return

      const emoteName =
        wrapper?.dataset.emoteName ||
        pickerWrap?.dataset.name ||
        img?.alt ||
        img?.dataset.emoteName ||
        img?.title?.split(' ')[0]
      if (!emoteName) return

      // For blocked input chips, dataset.hsOrigSrc holds the real image URL
      // (src has been swapped to a 1×1 transparent placeholder).
      const emoteUrl = wrapper?.dataset.emoteUrl || img?.dataset.hsOrigSrc || img?.src
      const state = wrapper?.dataset.state || img?.dataset.state || 'global'
      const source = wrapper?.dataset.source || img?.dataset.source || detectEmoteSource(emoteUrl)
      const owner = wrapper?.dataset.owner || img?.dataset.owner || ''

      showEmoteTooltip(e, emoteName, emoteUrl, state, source, img, owner)

      // Cross-highlight: add highlight to all wrappers with same emote name.
      // For wrappers in collapsed stacks, derive color from the stack's worst
      // state (blocked > unadded > normal) so the same nest always shows the
      // same hover color regardless of which emote inside you happen to land on.
      // 2-state cross-highlight: stack tints red iff ANY emote inside is
      // blocked, else white. Dropped the unadded/orange middle tier with
      // the ladder.
      const stack = wrapper?.closest?.('.hs-mc-emote-stack:not(.expanded)')
      let effectiveState = state
      if (stack) {
        effectiveState = stack.querySelector('.hs-mc-emote-wrapper.hs-state-blocked') ? 'blocked' : 'normal'
      }
      const sourceColor = effectiveState === 'blocked' ? 'var(--hs-danger)' : 'var(--hs-fg)'
      _hlColor = sourceColor
      hsOnScreen(queryEmoteWrappers(emoteName)).forEach((w) => hsSetEmoteHighlight(w, true))
    },
    'mc-emote-tooltip-mouseover',
  )

  cleanup.addEventListener(
    document,
    'mouseout',
    (e) => {
      const target = e.target

      // Badge mouseout
      if (isBadgeImg(target)) {
        hideBadgeTooltip()
        return
      }

      const wrapper = target.closest('.hs-mc-emote-wrapper')
      const pickerWrap = !wrapper ? target.closest('.hs-mc-picker-emote-wrap') : null
      const img = wrapper
        ? wrapper.querySelector('img')
        : pickerWrap
          ? pickerWrap.querySelector('img')
          : target.tagName === 'IMG' &&
              (target.classList.contains('hs-mc-emote') ||
                target.classList.contains('hs-mc-picker-emote') ||
                target.classList.contains('hs-input-emote') ||
                isLogEmoteImg(target))
            ? target
            : null
      if (!img && !wrapper && !pickerWrap) return

      hideEmoteTooltip()

      // Remove cross-highlight from all wrappers
      const emoteName = wrapper?.dataset.emoteName || img?.alt || img?.dataset.emoteName
      if (emoteName) hsClearEmoteHighlights()
    },
    'mc-emote-tooltip-mouseout',
  )

  // Hide tooltip+highlight on any scroll (wheel/trackpad/drag — mouseout doesn't fire when elements scroll away)
  let _dismissRafPending = false
  function dismissAllTooltips() {
    if (_dismissRafPending) return
    _dismissRafPending = true
    requestAnimationFrame(() => {
      _dismissRafPending = false
      if (emoteTooltip?.classList.contains('visible')) {
        hideEmoteTooltip()
        hsClearEmoteHighlights()
      }
      hideBadgeTooltip()
      // Skip link tooltip — mouse is still on the link, scroll-driven hides
      // would race with the og fetch and leave the user with nothing.
      if (linkTooltip?.classList.contains('visible') && !_linkHoverUrl) hideLinkTooltip()
      if (userTooltip?.classList.contains('visible')) hideUserTooltip()
    })
  }
  // Wheel dismiss is fine (deliberate user input). Skip the capture-phase
  // scroll listener: capture:true here means a fast auto-scrolling chat fires scroll continuously,
  // dismissing picker tooltips ~1 frame after they show. Wheel covers the
  // intentional case (user scrolls); auto-scroll no longer kills hovers.
  cleanup.addEventListener(document, 'wheel', dismissAllTooltips, { passive: true })

  let _tooltipRafPending = false
  cleanup.addEventListener(
    document,
    'mousemove',
    (e) => {
      // RAF-batch tooltip position updates to avoid per-mousemove style writes
      if (_tooltipRafPending) return
      _tooltipRafPending = true
      const target = e.target
      requestAnimationFrame(() => {
        _tooltipRafPending = false
        // This handler only ever HIDES tooltips (show/reposition lives in the
        // mouseover handlers). When nothing is visible — the common state while
        // the cursor sweeps over chat — skip the closest() ancestor walks below.
        if (
          !(
            emoteTooltip?.classList.contains('visible') ||
            badgeTooltip?.classList.contains('visible') ||
            userTooltip?.classList.contains('visible') ||
            linkTooltip?.classList.contains('visible')
          )
        )
          return
        const onEmote =
          target?.closest?.('.hs-mc-emote-wrapper') ||
          target?.closest?.('.hs-mc-picker-emote-wrap') ||
          target?.closest?.('.hs-discover-item') ||
          (target?.tagName === 'IMG' &&
            (target.classList?.contains('hs-mc-emote') ||
              target.classList?.contains('hs-mc-picker-emote') ||
              target.classList?.contains('hs-input-emote') ||
              target.classList?.contains('hs-discover-thumb') ||
              // log-line emotes too: without this the first mousemove after the
              // preview opened dismissed it, so they could never be hovered
              isLogEmoteImg(target)))
        const onUser = target?.closest?.('.hs-mc-user') || target?.closest?.('.hs-hashtag')
        const onBadge = isBadgeImg(target)

        // Kill badge tooltip if not on a badge (or the tooltip itself).
        // The 4x tooltip lands under the cursor on small badges; without the
        // tooltip-self check the very next mousemove sees target=tooltip,
        // dismisses, and the user sees a 1-frame flicker.
        if (badgeTooltip?.classList.contains('visible') && !onBadge && !target?.closest?.('#hs-badge-tooltip')) {
          hideBadgeTooltip()
        }

        // Kill emote tooltip instantly if not on an emote (or the tooltip
        // itself). Same self-overlap fix — picker search 4x tooltips covered
        // the cursor and were dismissing on first post-show mousemove.
        if (emoteTooltip?.classList.contains('visible')) {
          if (!onEmote && !target?.closest?.('#hs-emote-tooltip')) {
            hideEmoteTooltip()
            hsClearEmoteHighlights()
          }
          // Don't reposition — stays anchored to element
        }

        // Kill user tooltip instantly if not on a username
        if (userTooltip?.classList.contains('visible')) {
          if (!onUser && !target?.closest?.('#hs-user-tooltip')) {
            hideUserTooltip()
          }
          // Don't reposition — stays anchored to element like website
        }

        // Kill link tooltip if not on a link
        const onLink = target?.closest?.('.hs-mc-link')
        if (linkTooltip?.classList.contains('visible')) {
          if (!onLink) {
            hideLinkTooltip()
          }
          // Don't reposition — stays anchored to element
        }
      })
    },
    'mc-tooltip-mousemove',
  )
}

// Sub tenure tracking — populated from IRC badge-info (subscriber/N = cumulative months)
const subTenureMap = new Map() // channel -> Map<usernameLC, months>
function trackSubTenure(channel, username, months) {
  if (!channel || !username || !months) return
  let channelMap = subTenureMap.get(channel)
  if (!channelMap) {
    channelMap = new Map()
    subTenureMap.set(channel, channelMap)
    // Cap distinct channels — re-derived from IRC badge-info on next message, so
    // evicting a cold channel is loss-free. Inner map stays capped at 500 below.
    while (subTenureMap.size > 64) subTenureMap.delete(subTenureMap.keys().next().value)
  }
  channelMap.set(username.toLowerCase(), months)
  while (channelMap.size > 500) channelMap.delete(channelMap.keys().next().value)
}
// User hover tooltip (profile preview)
let userTooltip = null
const _profileCache = new Map() // platform:username -> { profile, ts }
const _profileInflight = new Map() // cacheKey -> Promise dedup for concurrent hover+ctx-menu+card opens
// 5min TTL: relationship state is patched in-place by pcToggleFollow/Block so
// long-lived cache doesn't make the follow label go stale. Prevents
// /api/profile from being re-hit on every menu open after a single session
// hover. Also raises cache cap from 100 → 500.
const PROFILE_CACHE_TTL = 5 * 60 * 1000
const PROFILE_CACHE_MAX = 500
let _profileGen = 0 // generation counter to prevent stale renders

// Centralized cross-platform identity resolver. ALL identity lookups should go
// through this. Wraps _profileCache + /api/profile, returns a unified shape.
// Used by: pcAddAsChannel, renderAddChannelForm autofill, auto-multichat banner,
// any future awareness feature.
function shapeIdentity(profile) {
  if (!profile) return { ok: false }
  const identity = {
    heatsync: profile.username || null,
    twitch: profile.twitch_username || null,
    kick: profile.kick_username || null,
    youtube: profile.youtube_username || profile.youtube_channel_id || null,
  }
  const linked = [identity.twitch, identity.kick, identity.youtube].filter(Boolean)
  const liveOn = []
  if (profile.twitch_is_live) liveOn.push('twitch')
  if (profile.kick_is_live) liveOn.push('kick')
  if (profile.youtube_is_live) liveOn.push('youtube')
  return {
    ok: true,
    profile,
    identity,
    linkedCount: linked.length,
    isLinked: linked.length >= 2,
    liveOn,
  }
}

async function resolveIdentity(name, opts = {}) {
  if (!name) return { ok: false, error: 'no name' }
  const platform = opts.platform || null
  const cacheKey = `${platform || 'unknown'}:${String(name).toLowerCase()}`
  if (!opts.bust) {
    const cached = _profileCache.get(cacheKey)
    if (cached && Date.now() - cached.ts < PROFILE_CACHE_TTL) {
      return shapeIdentity(cached.profile)
    }
  }
  // Dedup concurrent lookups so hover + ctx-menu + card-open don't burn 3
  // tokens against the per-user rate limit. Also covers the case where the
  // user rapid-right-clicks while a prior fetch is in flight.
  if (_profileInflight.has(cacheKey)) return _profileInflight.get(cacheKey)
  const p = (async () => {
    try {
      const platParam = platform ? `?platform=${encodeURIComponent(canonPlatform(platform))}` : ''
      const resp = await apiFetch(`/api/profile/${encodeURIComponent(name)}${platParam}`)
      if (!resp?.ok || !resp.data?.profile) {
        // On 429 / transient error, fall back to stale cache (any age) so
        // the UI keeps the last-known follow/block state instead of flipping
        // back to default ("follow" label) on every menu open.
        const stale = _profileCache.get(cacheKey)
        if (stale) return shapeIdentity(stale.profile)
        // Only flag as truly "not on heatsync" when server returned 404 or
        // 400. Anything else (429, 5xx, network, timeout) is transient — let
        // callers differentiate via `status`/`transient` so they can show
        // "try again" instead of "user isn't on heatsync".
        const status = resp?.status || 0
        const transient = status !== 404 && status !== 400
        return { ok: false, error: resp?.error || 'not found', notFound: !transient, transient, status }
      }
      const profile = hsLocalFollowOverlay(resp.data.profile)
      _profileCache.set(cacheKey, { profile, ts: Date.now() })
      while (_profileCache.size > PROFILE_CACHE_MAX) _profileCache.delete(_profileCache.keys().next().value)
      return shapeIdentity(profile)
    } catch (e) {
      const stale = _profileCache.get(cacheKey)
      if (stale) return shapeIdentity(stale.profile)
      return { ok: false, error: e.message || 'fetch failed' }
    } finally {
      _profileInflight.delete(cacheKey)
    }
  })()
  _profileInflight.set(cacheKey, p)
  return p
}

let _userTooltipTarget = null
let _userTooltipResizeObs = null
let _userTooltipMutObs = null

const TOOLTIP_BADGE_LEAFS = new Set([
  'hs-pc-platform',
  'hs-pc-name',
  'hs-pc-age',
  'hs-pc-role',
  'hs-pc-sub-tenure',
  'hs-pc-followage',
  'hs-pc-channel-follows',
  'hs-pc-rel-badge',
  'hs-pc-stat',
  'hs-pc-num',
  'hs-pc-loading',
  'hs-heat-num',
])
function roundTooltipBadgeWidths(tooltip) {
  if (!tooltip) return
  const els = tooltip.querySelectorAll('[class*="hs-pc-"], .hs-heat-num')
  // Three passes, not write-then-read per badge: that was one forced layout for
  // every badge on the card. Clear all, read all (one layout), write all.
  const leafs = []
  for (const el of els) {
    let isBadge = false
    for (const c of el.classList)
      if (TOOLTIP_BADGE_LEAFS.has(c)) {
        isBadge = true
        break
      }
    if (!isBadge) continue
    if (!el.textContent?.trim()) continue
    el.style.width = ''
    leafs.push(el)
  }
  const widths = leafs.map((el) => el.getBoundingClientRect().width)
  leafs.forEach((el, i) => {
    const rounded = Math.ceil(widths[i])
    if (Math.abs(widths[i] - rounded) > 0.01) el.style.width = `${rounded}px`
  })
}

function ensureUserTooltip() {
  if (!userTooltip || !document.contains(userTooltip)) {
    // Disconnect observers bound to the prior (now-detached) tooltip before
    // recreating, or each SPA reparent leaks a live ResizeObserver +
    // MutationObserver still firing against the stale node. untrackObserver
    // null-guards, so this is a no-op on first run.
    cleanup.untrackObserver(_userTooltipResizeObs)
    _userTooltipResizeObs = null
    cleanup.untrackObserver(_userTooltipMutObs)
    _userTooltipMutObs = null
    userTooltip = document.createElement('div')
    userTooltip.id = 'hs-user-tooltip'
    document.body.appendChild(cleanup.trackNode(userTooltip))
    // Keep tooltip away from the hovered username even as content fills in
    // async (followage badge, sub tenure badge, lazy-loaded data — all
    // change height). Observes the SHELL, which only usefully resizes during
    // the loading state — once a real .hs-card child mounts, it's
    // position:fixed (card.css) and takes itself out of the shell's flow, so
    // the shell stops tracking its growth. The MutationObserver below covers
    // that case instead (it fires on every DOM change, which is every case
    // this comment originally cared about); this one stays for the rarer
    // non-mutation resize (e.g. a webfont finishing load mid-loading-state).
    if (typeof ResizeObserver !== 'undefined') {
      _userTooltipResizeObs = new ResizeObserver(() => {
        if (_userTooltipTarget && userTooltip.classList.contains('visible') && document.contains(_userTooltipTarget)) {
          positionTooltipAtElement(hsExtTooltipPositionTarget(userTooltip), _userTooltipTarget)
        }
      })
      cleanup.trackObserver(_userTooltipResizeObs)
      _userTooltipResizeObs.observe(userTooltip)
    }
    // MutationObserver — rounds badge widths AND repositions (see above)
    // whenever the tooltip's subtree changes (sync renderProfileCard + async
    // sub-tenure + followage/pronoun/banner all add/change children at
    // different times; this catches every path, including growth inside the
    // now out-of-flow .hs-card that ResizeObserver on the shell can't see).
    if (typeof MutationObserver !== 'undefined') {
      _userTooltipMutObs = new MutationObserver(() => {
        roundTooltipBadgeWidths(userTooltip)
        if (_userTooltipTarget && userTooltip.classList.contains('visible') && document.contains(_userTooltipTarget)) {
          positionTooltipAtElement(hsExtTooltipPositionTarget(userTooltip), _userTooltipTarget)
        }
      })
      cleanup.trackObserver(_userTooltipMutObs)
      _userTooltipMutObs.observe(userTooltip, { childList: true, subtree: true })
    }
  }
  return userTooltip
}

function formatCompact(n) {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}M`
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`
  return String(n)
}

// Bio autolinker — @mention/#tag as trusted HTML for hsCardHtml's renderBio
// dependency. hs-card-bio-mention reuses the existing .hs-mc-user click
// handler (profile-card.js); hs-card-bio-tag is a plain external link.
function hsExtRenderBio(text) {
  return String(text || '')
    .split(/(@[A-Za-z0-9_]{3,25}|#[A-Za-z0-9]{1,30})/g)
    .map((s) => {
      if (!s) return ''
      if (s[0] === '@' && s.length >= 4) {
        return `<span class="hs-mc-user hs-card-bio-mention" data-username="${escapeHtml(s.slice(1))}">@${escapeHtml(s.slice(1))}</span>`
      }
      if (s[0] === '#' && s.length >= 2) {
        return `<a class="hs-card-bio-tag" href="https://heatsync.org/feed/tags/${encodeURIComponent(s.slice(1).toLowerCase())}" target="_blank" rel="noopener noreferrer">#${escapeHtml(s.slice(1))}</a>`
      }
      return escapeHtml(s)
    })
    .join('')
}

// ── POST /api/card — the one card-fetch, shared by peek and panel/full ─────
// Used to be up to two separate round trips per open (GET /api/profile, then
// GET /api/twitch/followage) with no corpus/recent/note at all — this is the
// site's own `_fetchCardPayload` (client/events/hover-previews.js), ported.
// A 60s LRU + in-flight dedupe means a hover immediately followed by a click
// on the same identity is ONE request, not two, and a repeat hover/reopen
// within the window is zero. Keyed exactly like `_profileCache` above
// (`platform:username`) so `_patchProfileCacheRel`/`_pcKnownCrossLinks`
// (profile-card.js) can patch this cache too after a follow/block toggle.
const _cardCache = new Map() // platform:username -> { payload, ts }
const _cardInflight = new Map() // platform:username -> Promise
let _cardSeq = 0 // which request was sent first: an older answer never replaces a newer one in the cache
const CARD_CACHE_TTL = 60 * 1000

// Every channel this session has open, as `platform:channel` tokens — the
// server's "also in #channel" corpus scoping (openChannels body param,
// resolveChatterOverlap server-side). Mirrors the site's own
// _viewerChannelTokens, off the extension's own multi-channel config instead
// of the site's channelBuffer.
function cardOpenChannels() {
  const out = new Set()
  for (const c of config.channels || []) {
    if (c.twitch) out.add(`twitch:${String(c.twitch).toLowerCase()}`)
    if (c.kick) out.add(`kick:${String(c.kick).toLowerCase()}`)
  }
  return [...out]
}

async function fetchCardPayload(platform, login, channel) {
  const key = `${String(platform || 'twitch').toLowerCase()}:${String(login).toLowerCase()}`
  const cached = _cardCache.get(key)
  if (cached && Date.now() - cached.ts < CARD_CACHE_TTL) return cached.payload
  const flying = _cardInflight.get(key)
  if (flying) return flying
  const body = {
    // the card route's zod enum is strict: rows say 'yt', the wire says 'youtube'
    platform: canonPlatform(platform || 'twitch'),
    login,
    channel: channel || undefined,
    openChannels: cardOpenChannels(),
  }
  const sent = ++_cardSeq
  const p = apiFetch('/api/card', { method: 'POST', body })
    // A stale heatsync login (token the server no longer accepts, cookie as stale
    // as the stored token) answers 401 — and a card is public data, so it is shown
    // anonymously (minus the viewer's own note) instead of "couldn't load".
    .then((resp) => (resp?.status === 401 ? apiFetch('/api/card', { method: 'POST', body, auth: false }) : resp))
    .then((resp) => {
      if (!(resp?.ok && resp.data)) {
        // A failed request (timeout, 5xx, rate limit) is not "no such person".
        // Flag it and keep it OUT of the 60s cache, so the next open asks again
        // instead of replaying an empty card for a minute.
        return { profile: null, followage: null, corpus: null, note: null, recent: null, failed: true }
      }
      const payload = resp.data
      hsLocalFollowOverlay(payload.profile)
      // an answer older than one already held (a re-read sent after a change overtook it) never replaces it
      if (!(_cardCache.get(key)?.sent > sent)) _cardCache.set(key, { payload, ts: Date.now(), sent })
      if (_cardCache.size > 300) _cardCache.delete(_cardCache.keys().next().value)
      return payload
    })
    .finally(() => {
      _cardInflight.delete(key)
    })
  _cardInflight.set(key, p)
  return p
}

// The shared card model + renderer (src/lib/card-{time,model,render}.js,
// mirrored byte-for-byte from the site — scripts/sync-site-copies.sh) is now
// the ONE "which platform/login", heat-tier and relative-time rule for the
// hover tooltip, replacing this file's own copies (see card-model.js's own
// header for the exact bugs that duplication caused). `capabilities: {}` and
// the omitted `ctx.viewerId` are deliberate: the 'peek' variant never renders
// actions/notes/footer regardless, and the extension has no reliable
// heatsync-account viewer id to compare against here.
//
// The ext-only enhancements the site doesn't have — live Twitch followage,
// IRC-observed sub tenure, pronoundb pronouns — go through the shared
// model's own host hooks (ctx.extraSheet, ctx.pronouns), same as the site
// would use for its own host-only data. `extras` are whatever's resolved so
// far; showUserTooltip re-calls this (a cheap pure function) and replaces
// the tooltip's innerHTML each time a fetch resolves — see `paint()` there.
// Only the channel banner image + its resolved accent color stay a
// post-render DOM patch (applyTooltipBanner below): the banner is its own
// cached fetch outside this payload entirely, by design (see the plan's
// architecture note — "banner stays its own cached request").
function renderProfileCard(p, platform, extras = {}) {
  const uname = (p.username || p.twitch_username || p.kick_username || p.youtube_username || '').toLowerCase()
  const model = hsCardModel(
    { profile: p },
    {
      hint: { platform: platform || undefined, login: uname || undefined },
      viewerId: typeof hsCurrentUserId === 'string' ? hsCurrentUserId : null,
      capabilities: {},
      pronouns: extras.pronouns || null,
      extraSheet: extras.sheetRows || [],
    },
    { formatCompactNumber: formatCompact },
  )
  return hsCardHtmlL10n(model, {
    variant: 'peek',
    escapeHtml,
    renderBio: hsExtRenderBio,
    renderPlusBadge: typeof subBadgeHtml === 'function' ? subBadgeHtml : () => '',
    renderBadge: typeof renderHsBadgeToken === 'function' ? renderHsBadgeToken : undefined,
    paintColor: typeof sanitizeColor === 'function' ? sanitizeColor : undefined,
    timeFormat: getSetting('timestampFormat') === '12h' ? '12h' : '24h', // the clock pick, in the recent-logs strip too
  })
}

// Sync (no fetch) sub-tenure row, from the local IRC-observed subTenureMap —
// shared by both the real-profile path (folded into hsCardModel's
// ctx.extraSheet, via renderProfileCard above) and the no-heatsync-account
// fallback below (which has no model to feed, so it DOM-patches instead via
// hsExtUpsertSheetRow). Same {k,label,value,tone} shape hsCardModel's own
// `row()` helper produces.
function computeSubTenureRow(username, msgChannel) {
  const channelLogin = msgChannel || getTooltipChannelContext()
  if (!channelLogin) return null
  const channelMap = subTenureMap.get(channelLogin)
  const months = channelMap?.get(username.toLowerCase())
  if (!months) return null
  const isSelfChannel = isSelf({ user: channelLogin, platform: 'twitch' })
  const tenure = hsCardTenureMonths(months) || `${months}mo`
  return isSelfChannel
    ? { k: 'sub-tenure', label: t('mc_tip_row_they'), value: t('mc_tip_sub_to_you', [tenure]), tone: 'they-sub' }
    : { k: 'sub-tenure', label: t('mc_tip_row_ch_sub'), value: `${channelLogin} ${tenure}`, tone: 'ch' }
}

// Live Twitch followage rows from a resolved followage result (payload.followage
// off /api/card, or the degraded-fallback gqlFollowageDirect) — same
// dual-use shape as computeSubTenureRow above (feeds ctx.extraSheet for the
// real-profile path, hsExtUpsertSheetRow for the fallback path). When the
// channel context IS the viewer (hovering a chatter in your own channel
// tab), the literal "ch follow" row would duplicate the heatsync "they → you"
// rel-row from the model's own sheet, so it's skipped; channelFollowedAt
// still fills the you-follow row's age in that case.
function computeFollowageRows(channelLogin, isSelfChannel, result) {
  const rows = []
  if (!isSelfChannel) {
    rows.push(
      result.followedAt
        ? {
            k: 'ch-follow',
            label: t('mc_tip_row_ch_follow'),
            value: `${channelLogin} ${hsCardRelativeTime(result.followedAt)}`,
            tone: 'ch',
          }
        : {
            k: 'ch-follow',
            label: t('mc_tip_row_ch_follow'),
            value: t('mc_input_not_following', [channelLogin]),
            tone: 'dim',
          },
    )
    if (result.channelFollowedAt)
      rows.push({ k: 'ch-follows', label: t('mc_tip_row_follower'), value: channelLogin, tone: 'ch' })
  } else if (result.channelFollowedAt) {
    rows.push({
      k: 'you-follow',
      label: t('mc_tip_row_you'),
      value: t('mc_tip_follow_ago', [hsCardRelativeTime(result.channelFollowedAt)]),
      tone: 'you-follow',
    })
  }
  if (result.followerCount != null) {
    rows.push({
      k: 'followers',
      label: t('mc_tip_row_followers'),
      value: formatCompact(result.followerCount),
      tone: 'followers',
    })
  }
  return rows
}

// `/api/card`'s corpus part (msg count/first-seen/"also in") as one sheet
// row, for the no-heatsync-account fallback below — same text card-model.js's
// own buildCorpusRow produces for the panel's `full`/`panel` variants
// (renderChatter/renderCorpusRow), flattened into hsExtUpsertSheetRow's plain
// dt/dd shape since this path DOM-patches instead of going through the model.
function cardCorpusSheetRow(corpus, skipChannel) {
  if (!corpus) return null
  const parts = []
  if (corpus.messages > 0) parts.push(t('mc_tip_corpus_msgs', [formatCompact(corpus.messages)]))
  if (corpus.firstDay)
    parts.push(
      corpus.firstChannel
        ? t('mc_tip_corpus_since_ch', [corpus.firstDay, corpus.firstChannel])
        : t('mc_tip_corpus_since', [corpus.firstDay]),
    )
  const skip = skipChannel ? String(skipChannel).toLowerCase() : null
  const also = (corpus.also || []).filter((c) => c.toLowerCase() !== skip)
  if (also.length) {
    const shown = also
      .slice(0, 3)
      .map((c) => `#${c}`)
      .join(' ')
    parts.push(also.length > 3 ? `${shown} +${also.length - 3}` : shown)
  }
  if (!parts.length) return null
  return { k: 'corpus', label: t('mc_tip_row_logs'), value: parts.join(' · '), tone: '' }
}

// Ext-only sheet-row DOM patch — used ONLY by the no-heatsync-account
// fallback below, which has no hsCardModel to feed (renderChatter's minimal
// shape would drop the native badges/paint that fallback path exists for).
// The real-profile path (renderProfileCard) goes through ctx.extraSheet
// instead. Row shape matches card-render.js's own renderSheet output
// exactly, so card.css's tone styling applies unmodified either way.
function hsExtUpsertSheetRow(sheetEl, key, label, value, tone) {
  if (!sheetEl) return
  const existingDd = sheetEl.querySelector(`.hs-card-sheet-row dd[data-k="${key}"]`)
  if (existingDd) {
    existingDd.textContent = value
    if (tone) existingDd.closest('.hs-card-sheet-row').dataset.tone = tone
    return
  }
  const row = document.createElement('div')
  row.className = 'hs-card-sheet-row'
  if (tone) row.dataset.tone = tone
  const dt = document.createElement('dt')
  dt.textContent = label
  const dd = document.createElement('dd')
  dd.dataset.k = key
  dd.textContent = value
  row.appendChild(dt)
  row.appendChild(dd)
  sheetEl.appendChild(row)
}

// Async banner fetch + apply for the hover tooltip. Mirrors pcApplyBanner in
// profile-card.js but targets #hs-user-tooltip's hero element. Bails if the
// tooltip moved to a different user/profile while we were fetching.
// Walks the platform chain (twitch > kick > youtube, context-prioritized).
async function applyTooltipBanner(tooltip, profile, platform, username, gen) {
  if (typeof fetchBannerChain !== 'function' || typeof pickBannerChain !== 'function') return
  const chain = pickBannerChain(profile || {}, platform, username)
  if (!chain.length) return
  const banner = await fetchBannerChain(chain)
  if (!banner) return
  if (gen !== _profileGen) return
  // The hover card does NOT paint the banner. It is a 48px crop of art made for
  // a wide page header, so it showed a slice of whatever the streamer put there
  // (often their own name in a logo, doubled over the name right under it). The
  // hero stays collapsed (card.css: height 0 until .hs-card-hero-loaded); the
  // full card keeps the banner. The accent colour below still comes from it.
  // Fallback path leaves the avatar as anon.webp — fill it from the banner
  // fetch's profile_pic (kick api hands this back next to the banner URL).
  // Skip if a real avatar is already in place (success path uses heatsync data).
  if (banner.profileUrl) {
    const avatar = tooltip.querySelector('.hs-card-avatar')
    if (avatar && (avatar.src || '').includes('anon.webp')) {
      // safeUrl-gate like every other avatar path (social.js/main.js) — profileUrl
      // comes from Kick v2 / YT HTML extraction, neither URL-validated by the BG.
      const safeAv = safeUrl(banner.profileUrl)
      if (safeAv) avatar.src = safeAv
    }
  }
  // Same CSSOM-at-mount discipline as data-color/data-accent — card.css's
  // .hs-card-avatar border reads var(--hs-card-accent, var(--hs-card-border)),
  // so setting the property is the whole "apply" step.
  if (banner.accent) hsExtApplyAccent(tooltip, banner.accent)
}

// Applies a resolved accent hex the same CSSOM-at-mount way every other
// per-user color in this app uses under CSP — never inline style= on a
// template. Shared by the tooltip and the overlay panel (pcApplyBanner).
function hsExtApplyAccent(root, hex) {
  const card = root.querySelector('.hs-card') || root
  card.style.setProperty('--hs-card-accent', hex)
}

// Async pronoun fetch + apply for the hover tooltip — mirrors
// applyTooltipBanner's fire-and-forget shape. Twitch-only (pronoundb has no
// Kick/YouTube platform). Appends a .hs-card-pronouns chip into
// .hs-card-identity, right after the name — the same slot hsCardHtml would
// have filled synchronously had model.pronouns been known at render time.
// Bails if the tooltip moved to a different user while the fetch was in
// flight (gen check, same pattern as the rest of this file).
async function applyTooltipPronouns(tooltip, twitchUserId, gen) {
  if (!twitchUserId || typeof fetchPronouns !== 'function') return
  const data = await fetchPronouns('twitch', twitchUserId)
  if (gen !== _profileGen) return
  const words = data?.pronouns
  if (!words?.length) return
  const identity = tooltip.querySelector('.hs-card-identity')
  if (!identity || identity.querySelector('.hs-card-pronouns')) return
  const chip = document.createElement('span')
  chip.className = 'hs-card-pronouns'
  chip.textContent = words.join('/').toLowerCase()
  const name = identity.querySelector('.hs-card-name')
  if (name?.nextSibling) identity.insertBefore(chip, name.nextSibling)
  else identity.appendChild(chip)
}

// Determine Twitch channel context for followage lookups
// userPlatform: the platform of the user being looked up (from data-platform)
function getTooltipChannelContext(userPlatform) {
  // If looking up a Twitch user, always resolve to the Twitch channel name
  const wantTwitch = !userPlatform || userPlatform === 'twitch'
  // Live tab → current channel from URL or override
  if (currentTab === 'live') {
    if (wantTwitch && location.hostname.includes('kick.com')) {
      // On Kick live tab but need Twitch channel — find from config
      const liveCh = getLiveChannel()
      const ch = config.channels.find((c) => c.kick === liveCh || c.id === liveCh)
      if (ch?.twitch) return ch.twitch
    }
    return getLiveChannel()
  }
  // Channel tab → look up from config
  const ch = config.channels.find((c) => c.id === currentTab)
  if (ch) {
    // For Twitch users, always return Twitch channel; for Kick users, Kick channel
    if (wantTwitch) return ch.twitch || ch.kick
    return ch.kick || ch.twitch
  }
  return getLiveChannel()
}

// Renders whatever followage rows are available right now — from
// `payload.followage` when /api/card resolved it cleanly, or (only when that
// part came back degraded/absent, and only for twitch) the in-page GQL
// fallback (gqlFollowageDirect, twitch-api.js). Shared by both the
// real-profile paint() and the no-account fallback below; the caller decides
// where the rows land (extraSheet array vs a DOM-patched sheet element).
// `onRows` always fires on a LATER microtask, never in the same call stack
// as this call — a caller invoked from inside its own render pass (the
// panel's renderProfileCardView does exactly this) would otherwise recurse
// into itself synchronously the moment `followage` is already known
// (non-degraded, the common case since /api/card resolves it up front), and
// the recursive render can detach/replace the DOM nodes the outer call is
// still mid-way through touching. Callers own their own staleness check
// inside `onRows` (tooltip: `gen !== _profileGen`; panel:
// `activeProfileCard !== openedFor` — two different signals, so that check
// can't live in here).
function resolveFollowageRows(username, channelLogin, followage, onRows) {
  if (!channelLogin) return
  const isSelfChannel = isSelf({ user: channelLogin, platform: 'twitch' })
  if (followage && !followage.degraded) {
    Promise.resolve().then(() => onRows(computeFollowageRows(channelLogin, isSelfChannel, followage)))
    return
  }
  if (typeof gqlFollowageDirect !== 'function') return
  gqlFollowageDirect(username, channelLogin).then((result) => {
    if (!result) return
    onRows(computeFollowageRows(channelLogin, isSelfChannel, result))
  })
}

// No-heatsync-account hover card — populated from client-only signals so
// kick/yt chatters with no linked profile still get a real card: chat badges
// from recent msgs, platform-link row, color-tinted name. Not on the shared
// card model (renderChatter's minimal shape would drop the badges/paint this
// path exists for) — hand-built HTML, enhanced the old DOM-patch way.
// `payload` is still whatever /api/card returned (a no-account chatter still
// gets a real corpus/followage — the server's resolveCardCorpus/Followage
// key off platform+login, not a matched profile row).
function renderTooltipFallback(tooltip, username, platform, color, gen, msgChannel, payload) {
  const safeName = escapeHtml(username)
  const safeColor = sanitizeColor(color || '#fff')
  let nativeBadges = ''
  try {
    const recent = typeof getRecentMessagesFromUser === 'function' ? getRecentMessagesFromUser(username) : []
    const rTwitch = recent.find((m) => (m.platform || 'twitch') === 'twitch' && m.badges)
    if (rTwitch && typeof renderBadges === 'function') nativeBadges += renderBadges(rTwitch.badges, rTwitch.channel)
    const rKick = recent.find((m) => m.platform === 'kick' && m.badges)
    if (rKick && typeof renderBadges === 'function') nativeBadges += renderBadges(rKick.badges, rKick.channel, 'kick')
    const rYt = recent.find((m) => m.platform === 'youtube' && m.badges)
    if (rYt && typeof renderBadges === 'function') nativeBadges += renderBadges(rYt.badges, rYt.channel, 'youtube')
  } catch {}
  const platTone = platform === 'kick' ? 'kick' : platform === 'youtube' || platform === 'yt' ? 'yt' : 'ttv'
  const platLabel = platTone === 'ttv' ? 'ttv' : platTone
  // No brand-color class here (val-ttv/val-kick/val-yt are gone with the old
  // card's CSS) — card.css's own tone vocabulary has no platform-brand entry
  // to borrow (see its data-tone list), so this is plain text, same as any
  // other sheet value with no tone.
  const platRow = `<div class="hs-card-sheet-row"><dt>${platLabel}</dt><dd data-k="${platTone}">${safeName}</dd></div>`
  // Resolve the twitch-space uid the same way userPaintStyle does internally,
  // so HeatSync-paint precedence (which needs the uid) can win over 7TV — same
  // rule as the live sender row (see hsPaintRender in paints.js).
  const fbLower = username.toLowerCase()
  const fbUid =
    platform === 'twitch' && typeof knownUserIds !== 'undefined' && typeof userKey === 'function'
      ? knownUserIds.get(userKey(fbLower, 'twitch')) || ''
      : ''
  const namePaint = platform === 'twitch' ? userPaintStyle(fbUid, fbLower, 'twitch') : ''
  const nameHsPaint = fbUid ? hsPaintRender(fbUid, username) : null
  const header = nativeBadges
    ? nativeBadges
    : `<strong class="hs-card-name${nameHsPaint ? ` ${nameHsPaint.cls}` : ''}"${nameHsPaint ? nameHsPaint.splitAttr : ''} style="${escapeHtml(nameHsPaint ? hsNameColourDecl(safeColor) : namePaint || `color:${safeColor}`)}">${nameHsPaint ? nameHsPaint.html : safeName}</strong>`
  // NOTE: innerHTML XSS-safe — username via escapeHtml, color via sanitizeColor (hex-only),
  // nativeBadges from renderBadges which emits escaped <img> markup
  tooltip.innerHTML = `<div class="hs-card hs-card-peek"><div class="hs-card-hero"><div class="hs-card-hero-img"></div><div class="hs-card-hero-scrim"></div></div><div class="hs-card-body"><div class="hs-card-identity"><img class="hs-card-avatar" src="https://heatsync.org/anon.webp" alt="">${header}</div><dl class="hs-card-sheet">${platRow}</dl></div></div>`
  if (_userTooltipTarget) positionTooltipAtElement(hsExtTooltipPositionTarget(tooltip), _userTooltipTarget)
  const subRow = computeSubTenureRow(username, msgChannel)
  if (subRow)
    hsExtUpsertSheetRow(tooltip.querySelector('.hs-card-sheet'), subRow.k, subRow.label, subRow.value, subRow.tone)
  const corpusRow = cardCorpusSheetRow(payload?.corpus, getTooltipChannelContext(platform))
  if (corpusRow)
    hsExtUpsertSheetRow(
      tooltip.querySelector('.hs-card-sheet'),
      corpusRow.k,
      corpusRow.label,
      corpusRow.value,
      corpusRow.tone,
    )
  if (!platform || platform === 'twitch') {
    const channelLogin = getTooltipChannelContext(platform)
    resolveFollowageRows(username, channelLogin, payload?.followage, (rows) => {
      if (gen !== _profileGen) return
      const sheetEl = tooltip.querySelector('.hs-card-sheet')
      if (!sheetEl) return
      for (const r of rows) hsExtUpsertSheetRow(sheetEl, r.k, r.label, r.value, r.tone)
    })
  }
  applyTooltipBanner(tooltip, null, platform, username, gen)
  applyTooltipPronouns(tooltip, fbUid, gen)
}

// NOTE: innerHTML usage is XSS-safe — all user content goes through escapeHtml() in renderProfileCard
// (escapeHtml converts &, <, >, ", ' to HTML entities before any innerHTML assignment)
async function showUserTooltip(targetEl, username, color, platform) {
  // not under an open menu: the card takes clicks, and the menu's items are what is being aimed at
  if (typeof hsCtxOpen !== 'undefined' && hsCtxOpen) return
  hsTipStats.userShow++
  const tooltip = ensureUserTooltip()
  // Re-append only when it isn't already last — see hsAppendLastIfNeeded.
  hsAppendLastIfNeeded(tooltip)
  const gen = ++_profileGen
  _userTooltipTarget = targetEl

  // Get channel from the message element for sub tenure lookup
  const msgChannel = targetEl.closest?.('.hs-mc-msg')?.dataset?.msgChannel

  // Show loading state immediately (username is escaped via escapeHtml)
  tooltip.innerHTML = `<div class="hs-pc-loading" style="color:${sanitizeColor(color || '#fff')}">${escapeHtml(username)}...</div>`
  tooltip.classList.add('visible')
  positionTooltipAtElement(tooltip, targetEl)

  // One POST /api/card — profile, corpus, server-recent, followage and (when
  // logged in) the note, all in the one round trip. 60s LRU + in-flight
  // dedupe (fetchCardPayload above) means a click right after this hover
  // reuses the same payload instead of firing a second request.
  const channelLogin = getTooltipChannelContext(platform)
  const payload = await fetchCardPayload(platform || 'twitch', username, channelLogin)
  if (gen !== _profileGen) return // user moved away
  const profile = payload.profile

  if (!profile) {
    renderTooltipFallback(tooltip, username, platform, color, gen, msgChannel, payload)
    return
  }

  // The real-profile path: sub tenure is sync (no fetch, already known), so
  // it's in the model from the very first paint. Followage (already in
  // `payload`, or the degraded-fallback gql lookup) and pronouns resolve
  // async and re-call paint() with the model fed through ctx.extraSheet/
  // ctx.pronouns — a cheap full re-render (pure functions, no DOM diffing),
  // not a DOM patch, per the same discipline the site's own host uses.
  // applyTooltipBanner is idempotent (its own local cache resolves instantly
  // on repeat calls) so it's safe to re-run after every paint() — a re-render
  // wipes the hero's background-image, which only a fresh apply restores.
  const subRow = computeSubTenureRow(username, msgChannel)
  let followageRows = []
  let pronouns = null
  const paint = () => {
    // NOTE: innerHTML XSS-safe — renderProfileCard escapes everything
    tooltip.innerHTML = renderProfileCard(profile, platform, {
      pronouns,
      sheetRows: [subRow, ...followageRows].filter(Boolean),
    })
    // the card only stamps who the name is; this paints it (colour + paints)
    hsNameCardsIn(tooltip)
    positionTooltipAtElement(hsExtTooltipPositionTarget(tooltip), targetEl)
    applyTooltipBanner(tooltip, profile, platform, username, gen)
  }
  paint()

  if (!platform || platform === 'twitch') {
    resolveFollowageRows(username, channelLogin, payload.followage, (rows) => {
      if (gen !== _profileGen) return
      followageRows = rows
      paint()
    })
  }
  const twitchUid = profile.twitch_user_id || profile.twitch_id
  if (twitchUid && typeof fetchPronouns === 'function') {
    fetchPronouns('twitch', twitchUid).then((data) => {
      if (gen !== _profileGen) return
      if (data?.pronouns?.length) {
        pronouns = data.pronouns.join('/').toLowerCase()
        paint()
      }
    })
  }
}

// The shared card (card-render.js's .hs-card-peek output) is mounted AS A
// CHILD of #hs-user-tooltip, and card.css gives it its own position:fixed —
// nested inside #hs-user-tooltip's own position:fixed shell (09-tooltips-
// menus.css). Positioning the outer shell would do nothing useful once the
// inner card exists (position:fixed always resolves against the viewport,
// not an ancestor, so the inner element's own left/top is what actually
// matters); this resolves to whichever one is real right now. Falls back to
// the shell itself during the loading state, before any .hs-card exists.
function hsExtTooltipPositionTarget(tooltip) {
  return tooltip.querySelector('.hs-card') || tooltip
}

function positionTooltipAtElement(tooltip, targetEl) {
  const elRect = targetEl.getBoundingClientRect()
  const tipRect = tooltip.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight
  const gap = 6 // visible separation so the hovered username is never touched
  const margin = 5 // viewport edge margin

  const spaceTop = elRect.top - margin
  const spaceBottom = vh - elRect.bottom - margin
  const spaceLeft = elRect.left - margin
  const spaceRight = vw - elRect.right - margin
  const needV = tipRect.height + gap
  const needH = tipRect.width + gap

  let x, y, side
  if (spaceTop >= needV) {
    side = 'top'
    y = elRect.top - tipRect.height - gap
    x = elRect.left + elRect.width / 2 - tipRect.width / 2
  } else if (spaceBottom >= needV) {
    side = 'bottom'
    y = elRect.bottom + gap
    x = elRect.left + elRect.width / 2 - tipRect.width / 2
  } else if (spaceRight >= needH) {
    side = 'right'
    x = elRect.right + gap
    y = elRect.top + elRect.height / 2 - tipRect.height / 2
  } else if (spaceLeft >= needH) {
    side = 'left'
    x = elRect.left - tipRect.width - gap
    y = elRect.top + elRect.height / 2 - tipRect.height / 2
  } else {
    // No side has full room — pick the largest and clamp; still nudge off the element
    const maxV = Math.max(spaceTop, spaceBottom)
    const maxH = Math.max(spaceLeft, spaceRight)
    if (maxV >= maxH) {
      side = spaceTop >= spaceBottom ? 'top' : 'bottom'
      y = side === 'top' ? margin : elRect.bottom + gap
      x = elRect.left + elRect.width / 2 - tipRect.width / 2
    } else {
      side = spaceRight >= spaceLeft ? 'right' : 'left'
      x = side === 'right' ? elRect.right + gap : Math.max(margin, elRect.left - tipRect.width - gap)
      y = elRect.top + elRect.height / 2 - tipRect.height / 2
    }
  }

  // Clamp to viewport — but on the "long" axis only, so we don't push the tip back over the element
  if (side === 'top' || side === 'bottom') {
    x = Math.max(margin, Math.min(x, vw - tipRect.width - margin))
  } else {
    y = Math.max(margin, Math.min(y, vh - tipRect.height - margin))
  }

  tooltip.style.left = `${Math.round(x)}px`
  tooltip.style.top = `${Math.round(y)}px`
}

// The cross-highlight lives on the wrapper AND on its stack. The stack's styling
// used to key off `:has(.hs-emote-highlight)`, and a :has() rule makes the
// browser re-check the whole page on every DOM insertion (~20ms with a busy
// chat) — a plain class on the stack costs nothing.
// The plate colour rides on the highlighted elements themselves. It used to be
// written to <body>: a custom property is inherited, so changing it there
// restyled the whole page on every emote hover and unhover (32ms of style+layout
// per step at cpu x4, traced 2026-10-29). On the handful of matched wrappers it
// restyles only them and their ::before.
let _hlColor = 'var(--hs-fg)'
// Only the copies you can see get the plate. A popular emote is on a third of 500
// rows, and lighting them all was ~130 class + style writes (and a subtree restyle
// each) per hover AND per unhover; the rest are off screen. The feed is held while
// the pointer rests here and a scroll dismisses the highlight, so a row cannot
// scroll into view still unlit. Rects are read first, writes after: one layout.
function hsOnScreen(list) {
  const vh = innerHeight
  const out = []
  for (const w of list) {
    const r = w.getBoundingClientRect()
    if (r.bottom > 0 && r.top < vh) out.push(w)
  }
  return out
}
function hsSetEmoteHighlight(w, on) {
  const stack = w.closest?.('.hs-mc-emote-stack')
  w.classList.toggle('hs-emote-highlight', on)
  stack?.classList.toggle('hs-stack-hl', on)
  for (const el of stack ? [w, stack] : [w]) {
    if (on) el.style.setProperty('--hs-highlight-color', _hlColor)
    else el.style.removeProperty('--hs-highlight-color')
  }
}
function hsClearEmoteHighlights() {
  for (const w of document.querySelectorAll('.hs-emote-highlight')) {
    w.classList.remove('hs-emote-highlight')
    w.style.removeProperty('--hs-highlight-color')
  }
  for (const s of document.querySelectorAll('.hs-stack-hl')) {
    s.classList.remove('hs-stack-hl')
    s.style.removeProperty('--hs-highlight-color')
  }
}

function hideUserTooltip() {
  _profileGen++
  _userTooltipTarget = null
  if (userTooltip) {
    userTooltip.classList.remove('visible')
  }
}

// Every hover tip and card, gone now. A menu opening under the pointer calls this (ctx-menu.js):
// the pointer never left the name, so its hover card stayed up, drawn above everything and taking
// clicks, right over the menu's items.
function hideHoverTips() {
  if (emoteTooltip?.classList.contains('visible')) {
    hideEmoteTooltip()
    hsClearEmoteHighlights()
  }
  hideBadgeTooltip()
  hideLinkTooltip()
  hideUserTooltip()
}

function setupUserTooltipHandlers() {
  if (_onceGuardsTooltips.userTooltipSetup) return
  _onceGuardsTooltips.userTooltipSetup = true

  // 50ms hover-intent debounce: scrolling chat passes the cursor across
  // 10+ usernames in a single scroll-tick. Without debounce every one
  // fires apiFetch immediately. Cache hits already render instantly so
  // those bypass the debounce; only cold lookups wait.
  let _userHoverTimer = null
  let _userHoverTarget = null
  function clearUserHoverTimer() {
    if (_userHoverTimer) {
      cleanup.clearTimeout(_userHoverTimer)
      _userHoverTimer = null
    }
    _userHoverTarget = null
  }

  cleanup.addEventListener(
    document,
    'mouseover',
    (e) => {
      const target = e.target.closest('.hs-mc-user')
      if (target) {
        const username = target.dataset.username || target.textContent.replace(/^@/, '')
        const color = target.style.color
        const platform = target.dataset.platform || null
        const cacheKey = `${platform || 'unknown'}:${username.toLowerCase()}`
        const cached = _cardCache.get(cacheKey)
        if (cached && Date.now() - cached.ts < CARD_CACHE_TTL) {
          // Cache hit: render synchronously, no debounce needed.
          clearUserHoverTimer()
          showUserTooltip(target, username, color, platform)
        } else {
          // Cold lookup: debounce + show skeleton immediately so the user
          // sees acknowledgement of the hover even while the fetch runs.
          clearUserHoverTimer()
          _userHoverTarget = target
          showUserSkeleton(target, username, color)
          _userHoverTimer = cleanup.setTimeout(() => {
            _userHoverTimer = null
            if (_userHoverTarget !== target || !document.contains(target)) return
            showUserTooltip(target, username, color, platform)
          }, 50)
        }

        // Highlight all matching usernames
        const name = target.dataset.username
        if (name) {
          const overlay = document.getElementById('hs-mc-overlay')
          if (overlay) {
            // Only the copies on screen: a chatter with a hundred rows in history
            // paid ~2ms of restyle per copy on hover and again on unhover (~100ms
            // each way), for names nobody could see. All rects are read before any
            // class is written, so it is one layout, not one per copy.
            const copies = [...overlay.querySelectorAll(`.hs-mc-user[data-username="${CSS.escape(name)}"]`)]
            const rects = copies.map((el) => el.getBoundingClientRect())
            const vh = window.innerHeight
            copies.forEach((el, i) => {
              if (rects[i].bottom < 0 || rects[i].top > vh) return
              el.classList.add('hs-user-highlight')
            })
          }
        }
      }
    },
    'mc-user-tooltip-mouseover',
  )

  cleanup.addEventListener(
    document,
    'mouseout',
    (e) => {
      const target = e.target.closest('.hs-mc-user')
      if (target) {
        clearUserHoverTimer()
        hideUserTooltip()

        // Remove all username highlights
        const overlay = document.getElementById('hs-mc-overlay')
        if (overlay) {
          overlay.querySelectorAll('.hs-user-highlight').forEach((el) => {
            el.classList.remove('hs-user-highlight')
          })
        }
      }
    },
    'mc-user-tooltip-mouseout',
  )
}

// Synchronous skeleton — username + color, no fetch. Replaced by full
// card when the apiFetch resolves (showUserTooltip post-debounce).
// Uses textContent (no innerHTML) so the username string is never parsed as HTML.
function showUserSkeleton(targetEl, username, color) {
  const tooltip = ensureUserTooltip()
  hsAppendLastIfNeeded(tooltip)
  _userTooltipTarget = targetEl
  while (tooltip.firstChild) tooltip.removeChild(tooltip.firstChild)
  const loading = document.createElement('div')
  loading.className = 'hs-pc-loading'
  if (color) loading.style.color = color
  else loading.style.color = 'var(--hs-fg)'
  loading.textContent = `${username}…`
  tooltip.appendChild(loading)
  tooltip.classList.add('visible')
  positionTooltipAtElement(tooltip, targetEl)
}

// Link preview tooltip (Chatterino-style)
let linkTooltip = null
const _linkPreviewCache = new Map() // url -> { title, description, image } | null
let _linkHoverUrl = null
let _linkFetchInFlight = null

function ensureLinkTooltip() {
  if (linkTooltip) return linkTooltip
  linkTooltip = document.createElement('div')
  linkTooltip.id = 'hs-link-tooltip'
  document.body.appendChild(cleanup.trackNode(linkTooltip))
  return linkTooltip
}

let _linkTargetEl = null

function showLinkTooltip(e, url) {
  if (!linksEnabled || !linkPreviewsEnabled || !url || streamerOn()) return
  _linkHoverUrl = url
  _linkTargetEl = e.target.closest('.hs-mc-link') || e.target
  const tip = ensureLinkTooltip()
  hsAppendLastIfNeeded(tip)
  let hostname = ''
  try {
    hostname = new URL(url).hostname
  } catch {
    hostname = url
  }

  // Show loading state immediately
  const loadWrap = document.createElement('div')
  loadWrap.className = 'link-text'
  const loadSpan = document.createElement('span')
  loadSpan.className = 'link-loading'
  loadSpan.textContent = t('common_loading')
  const domainSpan = document.createElement('span')
  domainSpan.className = 'link-domain'
  domainSpan.textContent = hostname
  loadWrap.appendChild(loadSpan)
  loadWrap.appendChild(domainSpan)
  tip.replaceChildren(loadWrap)
  tip.classList.add('visible')
  positionTooltipAtElement(tip, _linkTargetEl)

  // Check cache
  if (_linkPreviewCache.has(url)) {
    const cached = _linkPreviewCache.get(url)
    if (_linkHoverUrl === url) renderLinkPreview(tip, cached, url)
    return
  }

  // Fetch from background
  _linkFetchInFlight = url
  safeSendMessage({ type: 'fetch_link_preview', url }).then((data) => {
    // Only cache a real hit. Caching `null` here would make one transient
    // failure (timeout, network blip) permanently kill previews for this
    // URL for the rest of the session — leave it uncached so the next hover
    // just retries.
    if (data) {
      _linkPreviewCache.set(url, data)
      while (_linkPreviewCache.size > 500) _linkPreviewCache.delete(_linkPreviewCache.keys().next().value)
    }
    if (_linkFetchInFlight === url) _linkFetchInFlight = null
    if (_linkHoverUrl === url && tip.classList.contains('visible')) {
      renderLinkPreview(tip, data, url)
    }
  })
}

// Background-prefetch link preview without showing the tooltip — fired on
// mousedown (click-intent) so the og fetch lands before the user releases.
// No-op when cache already has it. Used by mousedown handler in setupLinkTooltipHandlers.
function prefetchLinkPreview(url) {
  if (!url || _linkPreviewCache.has(url)) return
  safeSendMessage({ type: 'fetch_link_preview', url })
    .then((data) => {
      // See showLinkTooltip: don't cache a failed lookup so a later real
      // hover on this URL gets a fresh retry instead of a permanent miss.
      if (data) {
        _linkPreviewCache.set(url, data)
        while (_linkPreviewCache.size > 500) _linkPreviewCache.delete(_linkPreviewCache.keys().next().value)
      }
    })
    .catch(() => {})
}

function renderLinkPreview(tip, data, url) {
  let hostname = ''
  try {
    hostname = new URL(url).hostname
  } catch {
    hostname = url
  }
  tip.replaceChildren() // clear
  let hasContent = false
  const textWrap = document.createElement('div')
  textWrap.className = 'link-text'
  if (data) {
    // og:image is a host a chat sender picked: load it only through our image proxy (hsProxyImg) so the
    // viewer's ip never reaches that host. Anything that is not a first-party https url afterwards is dropped.
    const imgSrc = /^https?:\/\//i.test(data.image || '') ? hsProxyImg(data.image) : ''
    let imgHost = ''
    try {
      const u = new URL(imgSrc)
      if (u.protocol === 'https:') imgHost = u.hostname
    } catch {}
    if (imgHost && HS_IMG_DIRECT_HOSTS.has(imgHost)) {
      const img = document.createElement('img')
      img.src = imgSrc
      img.alt = ''
      img.loading = 'lazy'
      img.onerror = () => {
        img.remove()
        if (_linkTargetEl) positionTooltipAtElement(tip, _linkTargetEl)
      }
      tip.appendChild(img)
      hasContent = true
    }
    if (data.title) {
      const t = document.createElement('span')
      t.className = 'link-title'
      t.textContent = data.title
      textWrap.appendChild(t)
      hasContent = true
    }
    if (data.description) {
      const d = document.createElement('span')
      d.className = 'link-desc'
      d.textContent = data.description
      textWrap.appendChild(d)
      hasContent = true
    }
  }
  // If no og data at all, show full URL instead of just domain
  const dom = document.createElement('span')
  dom.className = 'link-domain'
  dom.textContent = hasContent ? hostname : url
  textWrap.appendChild(dom)
  tip.appendChild(textWrap)
  // Reposition after content changed size
  if (_linkTargetEl) positionTooltipAtElement(tip, _linkTargetEl)
}

function hideLinkTooltip() {
  _linkHoverUrl = null
  if (linkTooltip) linkTooltip.classList.remove('visible')
}

let _linkHideTimer = null
function cancelLinkHide() {
  if (_linkHideTimer) {
    cleanup.clearTimeout(_linkHideTimer)
    _linkHideTimer = null
  }
}
function scheduleLinkHide(delay = 250) {
  cancelLinkHide()
  // If a fetch is in flight, wait for it so the user gets to see the result
  // even if chat scroll dragged the link out from under their cursor.
  const wait = _linkFetchInFlight ? Math.max(delay, 1500) : delay
  _linkHideTimer = cleanup.setTimeout(() => {
    _linkHideTimer = null
    hideLinkTooltip()
  }, wait)
}

function setupLinkTooltipHandlers() {
  if (_onceGuardsTooltips.linkTooltipSetup) return
  _onceGuardsTooltips.linkTooltipSetup = true

  cleanup.addEventListener(
    document,
    'mouseover',
    (e) => {
      const link = e.target.closest('.hs-mc-link')
      if (link) {
        cancelLinkHide()
        showLinkTooltip(e, link.href || link.dataset.href)
        return
      }
      // Hovering the tooltip itself keeps it open (lets user read/click image).
      if (e.target.closest?.('#hs-link-tooltip')) cancelLinkHide()
    },
    'mc-link-tooltip-mouseover',
  )

  cleanup.addEventListener(
    document,
    'mouseout',
    (e) => {
      const link = e.target.closest('.hs-mc-link')
      if (link) scheduleLinkHide()
      else if (e.target.closest?.('#hs-link-tooltip')) scheduleLinkHide()
    },
    'mc-link-tooltip-mouseout',
  )

  // Click-intent prefetch: mousedown fires ~150ms before click. Warm the
  // og cache so users who click without hovering long enough don't wait.
  cleanup.addEventListener(
    document,
    'mousedown',
    (e) => {
      const link = e.target.closest?.('.hs-mc-link')
      const href = link?.href || link?.dataset.href
      if (href) prefetchLinkPreview(href)
    },
    'mc-link-prefetch-mousedown',
  )

  // A link inside a card's recent lines is an inert span (the card row is not a
  // link) — it carries its url as data-href and opens it here.
  cleanup.addEventListener(
    document,
    'click',
    (e) => {
      const span = e.target.closest?.('span.hs-mc-link[data-href]')
      if (!span || !/^https?:\/\//i.test(span.dataset.href)) return
      e.preventDefault()
      e.stopPropagation()
      window.open(span.dataset.href, '_blank', 'noopener,noreferrer')
    },
    'mc-link-span-click',
  )
}
