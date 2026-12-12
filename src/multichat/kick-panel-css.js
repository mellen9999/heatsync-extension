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
// A selector this does not recognise is left exactly as it is. Pure: css in, css out.
//
// Events from the panel no longer pass through <body>: a listener that wants them sits on document.

const KICK_PANEL_ID = '#hs-mc-container'
const KICK_PANEL_SIBLING = '#channel-chatroom ~ #hs-mc-container'
const KICK_PANEL_TWIN = '#hs-mc-container#hs-mc-container'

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

/** the extra selectors one selector needs for a panel beside <body>; none for one it does not know */
function kickPanelSelectorTwins(selector) {
  const sel = selector.trim()
  const twins = []
  let s = sel
  if (s.includes(KICK_PANEL_SIBLING)) s = s.split(KICK_PANEL_SIBLING).join(KICK_PANEL_TWIN)
  if (s !== sel) twins.push(s)
  // `html > body > X` and `body > X`: the roots that sat on <body> now sit on <html>
  if (/(^|[\s(,])(html\s*>\s*)?body\s*>/.test(s) && /hs-|heatsync/.test(s)) {
    const t = s.replace(/(^|(?<=[\s(,]))(html\s*>\s*)?body(?=\s*>)/g, 'html')
    if (t !== s) twins.push(t)
  }
  // `body<compound> > #hs-mc-container`: the panel was the body's child, now its sibling
  const child = /^body((?:[.#][\w-]+|:[\w-]+(?:\([^)]*\))?|\[[^\]]*\])+)\s*>\s*(#hs-mc-container.*)$/s.exec(s)
  if (child) twins.push(`body${child[1]} ~ ${child[2]}`)
  // `body<compound> <rest>`: the body is now a sibling of the panel, not its ancestor
  const m = /^body((?:[.#][\w-]+|:[\w-]+(?:\([^)]*\))?|\[[^\]]*\])*)\s+(?![>+~])(.+)$/s.exec(s)
  if (m && /hs-|#channel-chatroom|#hs-mc/.test(m[2])) {
    const rest = m[2]
    twins.push(`body${m[1]} ~ ${rest.startsWith(KICK_PANEL_ID) ? '' : '* '}${rest}`)
  }
  return twins
}

/** `css` with every selector that assumes a panel inside <body> given a twin for a panel beside it */
function kickPanelCss(css) {
  if (typeof css !== 'string' || !css) return css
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
        const list = kickCssSplitList(body)
        const extra = []
        for (const sel of list) for (const t of kickPanelSelectorTwins(sel)) extra.push(t)
        if (extra.length) {
          out += `${css.slice(from, i)}${prelude.trimEnd() ? ',' : ''}${extra.join(',')}`
          from = i
        }
      }
      start = i + 1
    } else if (c === '}' || c === ';') start = i + 1
  }
  return out + css.slice(from)
}
