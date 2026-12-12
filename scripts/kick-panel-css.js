// The kick panel lives under <html>, beside <body>, not inside it.
//
// Kick's stylesheet is full of :has() rules whose anchors are the page's layout wrappers, <body> and
// <html> (a lone one costs as much as all 192). Every ancestor of a node is re-checked when anything under
// it changes, so a panel inside <body> was restyled whenever kick's page churned: 30-50% of the main thread
// on a busy channel, 2% with the extension off, ~5% with the panel beside <body> (measured 12-12).
//
// Our own sheet was written for a panel inside <body>: `body.hs-x #hs-mc-container`, `body > .hs-…`, and
// kick's `#channel-chatroom ~ #hs-mc-container`. This rewrites those selectors for a panel beside the
// body, keeping every original selector too (the panel falls back into <body> where it cannot be placed),
// at the same specificity: the rules were tuned to the point, down to (2,1,0) vs (1,1,1) ties.
//
//   #channel-chatroom ~ #hs-mc-container   ->  #hs-mc-container#hs-mc-container   (two ids, as before)
//   body<c> <rest>                         ->  body<c> ~ <rest>   (`~ * <rest>` when rest is not the panel)
//   body<c> > #hs-mc-container             ->  body<c> ~ #hs-mc-container
//   [html >] body > <rest>                 ->  html > <rest>
//
// Every twin is guarded by `:where(html[data-hs-host="kick"])` (zero specificity, so the tie-breaks above
// hold), so the one shared sheet changes nothing on twitch or youtube. Made at BUILD time (build.js, from
// the same source sheet, same bytes in chrome and firefox): nothing is parsed at page load. injectStyles
// sets the attribute on <html>. Pure: css in, css out.
//
// A selector that depends on the panel being inside <body> and has no twin here THROWS (strict, the build
// and tests/kick-panel-css.test.js): a rule someone adds next month cannot silently miss kick.
//
//
// Events from the panel no longer pass through <body>: a listener that wants them sits on document.

const KICK_PANEL_ID = '#hs-mc-container'
const KICK_PANEL_SIBLING = '#channel-chatroom ~ #hs-mc-container'
const KICK_PANEL_TWIN = '#hs-mc-container#hs-mc-container'
const KICK_GUARD = ':where(html[data-hs-host="kick"])'

/** index of the first top-level occurrence of `ch` at or after `from` (outside () [] "" ''), or -1 */
function kickCssTopLevel(s, ch, from = 0) {
  let depth = 0
  for (let i = from; i < s.length; i++) {
    const c = s[i]
    if (c === '\\') i++
    else if (c === '"' || c === "'") {
      i = s.indexOf(c, i + 1)
      if (i === -1) return -1
    } else if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
    else if (depth === 0 && c === ch) return i
  }
  return -1
}

/** a selector list split on its top-level commas */
function kickCssSplitList(list) {
  const out = []
  let from = 0
  for (let i = kickCssTopLevel(list, ',', 0); i !== -1; i = kickCssTopLevel(list, ',', from)) {
    out.push(list.slice(from, i))
    from = i + 1
  }
  out.push(list.slice(from))
  return out
}

const COMPOUND = String.raw`(?:[.#][\w-]+|:[\w-]+(?:\([^)]*\))?|\[[^\]]*\])*`
const PANEL_WORDS = /hs-|heatsync|#hs-mc/

/** does this selector style something that was inside <body> and is now beside it? */
function kickPanelDepends(selector) {
  const sel = selector.trim().replace(/:not\((?:html|body)\)/g, '')
  if (sel.includes(KICK_PANEL_SIBLING)) return true
  const m = new RegExp(`(?:^|[\\s>+~(,])body(?![\\w-])${COMPOUND}`).exec(sel)
  if (!m) return false
  const rest = sel.slice(m.index + m[0].length)
  return rest.trim() !== '' && PANEL_WORDS.test(rest)
}

/** the guarded extra selectors one selector needs for a panel beside <body>; none when it needs none */
function kickPanelSelectorTwins(selector) {
  const sel = selector.trim()
  const raw = []
  let s = sel
  if (s.includes(KICK_PANEL_SIBLING)) s = s.split(KICK_PANEL_SIBLING).join(KICK_PANEL_TWIN)
  if (s !== sel) raw.push(s)
  // `html > body > X` and `body > X`: the roots that sat on <body> now sit on <html>
  if (/(^|[\s(,])(html\s*>\s*)?body\s*>/.test(s) && /hs-|heatsync/.test(s)) {
    // `html > body` loses a type selector going to `html`; `:is(html)` puts the weight back
    const t = s.replace(/(^|(?<=[\s(,]))(html\s*>\s*)?body(?=\s*>)/g, (_, __, h) => (h ? 'html:is(html)' : 'html'))
    if (t !== s) raw.push(t)
  }
  // `body<compound> > #hs-mc-container`: the panel was the body's child, now its sibling
  const child = new RegExp(`^body(${COMPOUND})\\s*>\\s*(#hs-mc-container.*)$`, 's').exec(s)
  if (child) raw.push(`body${child[1]} ~ ${child[2]}`)
  // `body<compound> <rest>`: the body is now a sibling of the panel, not its ancestor
  const m = new RegExp(`^body(${COMPOUND})\\s+(?![>+~])(.+)$`, 's').exec(s)
  if (m && PANEL_WORDS.test(m[2])) {
    const rest = m[2]
    raw.push(`body${m[1]} ~ ${rest.startsWith(KICK_PANEL_ID) ? '' : '* '}${rest}`)
  }
  const out = raw.map((t) => (/^html(?![\w-])/.test(t) ? t.replace(/^html/, `html:where([data-hs-host="kick"])`) : `${KICK_GUARD} ${t}`))
  return [...new Set(out)]
}

/**
 * `css` with every selector that assumes a panel inside <body> given a guarded twin for a panel beside it.
 * strict: a selector that needs a twin and gets none throws, naming it (the build and the drift test).
 */
function kickPanelCss(css, { strict = false } = {}) {
  if (typeof css !== 'string' || !css) return css
  const unknown = []
  let out = ''
  let from = 0 // start of the text not yet copied
  let start = 0 // start of the current prelude
  for (let i = 0; i < css.length; i++) {
    const c = css[i]
    if (c === '\\') i++
    else if (c === '"' || c === "'") {
      i = css.indexOf(c, i + 1)
      if (i === -1) break
    } else if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      if (end === -1) break
      i = end + 1
    } else if (c === '{') {
      const prelude = css.slice(start, i)
      const body = prelude.replace(/\/\*[\s\S]*?\*\//g, '')
      if (!/^\s*@/.test(body) && /body|#channel-chatroom/.test(body)) {
        const extra = []
        for (const sel of kickCssSplitList(body)) {
          const twins = kickPanelSelectorTwins(sel)
          if (!twins.length && kickPanelDepends(sel)) unknown.push(sel.trim())
          for (const t of twins) extra.push(t)
        }
        if (extra.length) {
          out += `${css.slice(from, i)}${prelude.trimEnd() ? ',' : ''}${extra.join(',')}`
          from = i
        }
      }
      start = i + 1
    } else if (c === '}' || c === ';') start = i + 1
  }
  if (strict && unknown.length) {
    throw new Error(
      `kick-panel-css: ${unknown.length} selector(s) need the panel inside <body> and have no twin:\n  ${[...new Set(unknown)].join('\n  ')}\n(teach scripts/kick-panel-css.js the shape, or write the rule so it does not lean on <body>)`,
    )
  }
  return out + css.slice(from)
}

export { KICK_GUARD, kickPanelCss, kickPanelDepends, kickPanelSelectorTwins }
