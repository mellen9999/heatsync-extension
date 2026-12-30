// Runs at document_start on kick. Kick's tailwind writes its group-has-*
// utilities as `.x:is(:where(.group\/card):has(...) *)`. For that shape chrome
// can't tell what a DOM change might flip, so every element added or removed
// anywhere re-styles the whole page under <body>: ~190ms with 500 chat rows
// (twitch and youtube have no such rules: 2-5ms). The same rule written as a
// plain descendant, `:where(.group\/card):has(...) .x`, matches the same
// elements at the same specificity and costs nothing. Each kick stylesheet
// that has the shape is swapped for a copy with it rewritten; any failure
// leaves kick's own sheet in place, just slower.
//
// One rule keeps a tag as its subject (`... .x :is(a,button,[role=button])`,
// pointer-events for links inside directory cards) and chrome re-styles every
// a/button on the page per insertion for it — the 1500 in a full chat cost
// 35ms. It is cut out into its own <style>, which is switched off on channel
// pages, where there are no cards.
;(() => {
  const MARK = ':is(:where(.group\\/'

  const escaped = (css, k) => {
    let n = 0
    while (k - n - 1 >= 0 && css[k - n - 1] === '\\') n++
    return n % 2 === 1
  }

  /** index of the ')' that closes the '(' at `open`, or -1 */
  const closeOf = (css, open) => {
    let depth = 1
    for (let j = open + 1; j < css.length; j++) {
      const c = css[j]
      if (c === '\\') j++
      else if (c === '"' || c === "'") {
        j = css.indexOf(c, j + 1)
        if (j === -1) return -1
      } else if (c === '(') depth++
      else if (c === ')' && --depth === 0) return j
    }
    return -1
  }

  /** index of the '(' that opens the ')' at `close`, or -1 */
  const openOf = (css, close) => {
    let depth = 1
    for (let j = close - 1; j >= 0; j--) {
      if (escaped(css, j)) continue
      const c = css[j]
      if (c === '"' || c === "'") {
        j = css.lastIndexOf(c, j - 1)
        if (j === -1) return -1
      } else if (c === ')') depth++
      else if (c === '(' && --depth === 0) return j
    }
    return -1
  }

  /**
   * start of the compound just before `at`, when it opens its selector; -1 when it does not.
   * A pseudo-class with an argument is part of the compound, whatever is inside it: kick's
   * themed utilities are `.x:where([data-theme=next],[data-theme=next] *):is(...)`.
   */
  const compoundStart = (css, at) => {
    for (let k = at - 1; k >= 0; k--) {
      if (escaped(css, k)) continue
      const c = css[k]
      if (c === ',' || c === '{' || c === '}' || c === ';') return k + 1
      if (c === ')') {
        k = openOf(css, k)
        if (k === -1) return -1
        continue
      }
      if (c === '(' || c === '>' || c === '+' || c === '~' || /\s/.test(c)) return -1
    }
    return 0
  }

  /** `heavy`: a rewritten rule still has a selector after the group (see the header) */
  function rewriteChunk(css) {
    let out = ''
    let from = 0
    let heavy = false
    for (let i = css.indexOf(MARK); i !== -1; i = css.indexOf(MARK, i + MARK.length)) {
      const close = closeOf(css, i + 3)
      const start = compoundStart(css, i)
      if (close === -1 || start < from || start === i) continue
      const inner = css.slice(i + 4, close)
      if (!inner.endsWith(' *') || !inner.includes(':has(')) continue
      if (/^\s*[^\s{,]/.test(css.slice(close + 1, close + 3))) heavy = true
      out += `${css.slice(from, start)}${inner.slice(0, -2)} ${css.slice(start, i)}`
      from = close + 1
    }
    return { text: rewriteChildNot(from === 0 ? css : out + css.slice(from)), heavy }
  }

  /** one compound: nothing that joins two of them outside brackets, parens and quotes */
  const oneCompound = (sel) => {
    let depth = 0
    for (let j = 0; j < sel.length; j++) {
      const c = sel[j]
      if (c === '\\') j++
      else if (c === '"' || c === "'") {
        j = sel.indexOf(c, j + 1)
        if (j === -1) return false
      } else if (c === '(' || c === '[') depth++
      else if (c === ')' || c === ']') depth--
      else if (depth === 0 && (c === ',' || c === '>' || c === '+' || c === '~' || /\s/.test(c))) return false
    }
    return sel.length > 0 && depth === 0
  }

  /**
   * `A:has(>B)>:not(B)`: every child of A that is not a B, while A has a B child. The subject has
   * nothing to look it up by, and for a :has() before a combinator chrome then re-styles the whole
   * subtree of anything whose :has() is re-checked — on kick that is <body> (their scroll lock is
   * `body:has(..)`), on every element added. Said by siblings instead it matches the same elements
   * at the same specificity: after a B, or before one. The subject says first that it is a child
   * of an A (`:where(A>*)`, no weight): without that every element on the page is asked about
   * its siblings whenever something above it shares A's attribute name, and a list so asked is
   * re-styled whole for each row that leaves it.
   */
  const TAIL = /\s*>\s*:not\(/y
  function rewriteChildNot(css) {
    const HAS = ':has('
    let out = ''
    let from = 0
    for (let i = css.indexOf(HAS); i !== -1; i = css.indexOf(HAS, i + HAS.length)) {
      const close = closeOf(css, i + HAS.length - 1)
      if (close === -1) continue
      const arg = css.slice(i + HAS.length, close).trim()
      TAIL.lastIndex = close + 1
      const tail = TAIL.exec(css)
      if (!arg.startsWith('>') || !tail) continue
      const b = arg.slice(1).trim()
      const notOpen = close + tail[0].length
      const notClose = closeOf(css, notOpen)
      const start = compoundStart(css, i)
      if (notClose === -1 || start < from || start === i || css.slice(notOpen + 1, notClose).trim() !== b) continue
      if (!oneCompound(b) || !/^\s*[,{]/.test(css.slice(notClose + 1, notClose + 4))) continue
      const a = css.slice(start, i)
      const child = `:where(${a}>*)`
      out += `${css.slice(from, start)}${a}>${b}~${child}:not(${b}),${a}>${child}:not(${b}):has(~${b})`
      from = notClose + 1
    }
    return from === 0 ? css : out + css.slice(from)
  }

  const rewrite = (css) => rewriteChunk(css).text

  /** kick's sheet is a run of `@layer x{...}` blocks; split on the top-level ones */
  function topLevelChunks(css) {
    const chunks = []
    let depth = 0
    let from = 0
    for (let j = 0; j < css.length; j++) {
      const c = css[j]
      if (c === '\\') j++
      else if (c === '"' || c === "'") {
        j = css.indexOf(c, j + 1)
        if (j === -1) break
      } else if (c === '{') depth++
      else if ((c === '}' && --depth === 0) || (c === ';' && depth === 0)) {
        chunks.push(css.slice(from, j + 1))
        from = j + 1
      }
    }
    if (from < css.length) chunks.push(css.slice(from))
    return chunks
  }

  const wrapped = (wrap, body) => wrap.reduceRight((inner, head) => `${head}{${inner}}`, body)

  /** the rules of a chunk, each with the at-rule heads around it */
  function leaves(chunk, wrap = []) {
    const open = chunk.indexOf('{')
    const head = chunk.slice(0, open).trim()
    if (open === -1 || !chunk.endsWith('}') || !/^@(layer|media|supports|container)\b/.test(head)) {
      return [{ wrap, css: chunk }]
    }
    return topLevelChunks(chunk.slice(open + 1, -1)).flatMap((c) => leaves(c, [...wrap, head]))
  }

  /** a selector list cut at the commas outside brackets, parens and quotes */
  function commaParts(sel) {
    const parts = []
    let depth = 0
    let from = 0
    for (let j = 0; j < sel.length; j++) {
      const c = sel[j]
      if (c === '\\') j++
      else if (c === '"' || c === "'") {
        j = sel.indexOf(c, j + 1)
        if (j === -1) break
      } else if (c === '(' || c === '[') depth++
      else if (c === ')' || c === ']') depth--
      else if (depth === 0 && c === ',') {
        parts.push(sel.slice(from, j))
        from = j + 1
      }
    }
    parts.push(sel.slice(from))
    return parts
  }

  /** one selector cut at the combinators outside brackets, parens and quotes: its compounds, in order */
  function compoundsOf(sel) {
    const out = []
    let depth = 0
    let start = 0
    const cut = (j) => {
      if (j > start) out.push(sel.slice(start, j))
      start = j + 1
    }
    for (let j = 0; j < sel.length; j++) {
      const c = sel[j]
      if (c === '\\') j++
      else if (c === '"' || c === "'") {
        j = sel.indexOf(c, j + 1)
        if (j === -1) break
      } else if (c === '(' || c === '[') depth++
      else if (c === ')' || c === ']') depth--
      else if (depth === 0 && (c === '>' || c === '+' || c === '~' || /\s/.test(c))) cut(j)
    }
    if (start < sel.length) out.push(sel.slice(start))
    return out
  }

  /** what the engine can look a compound up by, outside every argument: a class or id, an attribute */
  function keyOf(compound) {
    let flat = ''
    let depth = 0
    for (let j = 0; j < compound.length; j++) {
      const c = compound[j]
      if (c === '\\') {
        if (depth === 0) flat += 'e'
        j++
      } else if (c === '(') depth++
      else if (c === ')') depth--
      else if (c === '[') {
        if (depth === 0) flat += '['
        depth++
      } else if (c === ']') depth--
      else if (depth === 0) flat += c
    }
    return { cls: /[.#][\w-]/.test(flat), attr: flat.includes('['), root: /^(:root|html|body)(?![\w-])/.test(flat) }
  }

  /** an `:is(..)` / `:where(..)` argument that ends in ` *` and holds a :has(): "below anything under the anchor" */
  const starWrap = (compound) => {
    for (let i = compound.indexOf(':is('); i !== -1; i = compound.indexOf(':is(', i + 1)) {
      const close = closeOf(compound, i + 3)
      if (close === -1) continue
      const inner = compound.slice(i + 4, close)
      if (inner.endsWith(' *') && inner.includes(':has(')) return true
    }
    return false
  }

  /**
   * A `:has()` rule the engine cannot narrow, so it is asked of every element added to the page. Measured on
   * kick's own sheets (12-30, 500 chat rows, 25 rows a second: 457,000 elements re-styled in 5s, 5,000 without
   * them), the costly ones are three shapes: a :has() ahead of a combinator whose subject has no class, id or
   * attribute (`:has(>B)>:not(B)`, `..:not(:has(..))>*`, `..:has(..) :is(a,button)`), and the tailwind
   * group-has wrap `:is(G:has(..) .x *)[attr]`, which is below anything under the anchor. Not costly, measured:
   * the :has() on a keyed subject itself (`[data-slot=x]:has(..)`, `.x:has(..)`), and a lone `:is(G:has(..) .x)`.
   * By shape alone, never by name or position, so a deploy that renames or reorders its sheets is covered.
   */
  function costlyHas(sel) {
    if (!sel.includes(':has(')) return false
    const cs = compoundsOf(sel.trim())
    if (!cs.length) return false
    const subject = keyOf(cs[cs.length - 1])
    if (subject.root || subject.cls) return false
    if (starWrap(cs[cs.length - 1])) return subject.attr || cs.length > 1
    return cs.length > 1 && !subject.attr
  }

  /** a rule's costly selectors split from the rest: `{ keep, cut }`, the same body on both */
  function splitCostly(rule) {
    const open = rule.indexOf('{')
    if (open === -1 || rule[0] === '@' || rule.indexOf('{', open + 1) !== -1) return { keep: rule, cut: '' }
    const sels = commaParts(rule.slice(0, open))
    const costly = sels.filter(costlyHas)
    if (!costly.length) return { keep: rule, cut: '' }
    const body = rule.slice(open)
    const rest = sels.filter((s) => !costlyHas(s))
    return { keep: rest.length ? `${rest.join(',')}${body}` : '', cut: `${costly.join(',')}${body}` }
  }

  /** the rewritten sheet as runs of css, in the original order; `heavy` runs hold the one costly rule */
  function plan(css) {
    const runs = []
    const push = (text, heavy) => {
      const last = runs[runs.length - 1]
      if (last && last.heavy === heavy && !last.cut) last.css += text
      else runs.push({ css: text, heavy })
    }
    for (const chunk of topLevelChunks(css)) {
      const whole = rewriteChunk(chunk)
      if (!whole.heavy && !whole.text.includes(':has(')) {
        push(whole.text, false)
        continue
      }
      // kick's utilities are one big `@layer utilities{...}`: cut the costly rules out of it. The rules the
      // engine cannot look up (costlyHas) leave in one run per wrap, after the chunk: `cut`, switched off
      // while our chat is on the page (see gate below), where they cost every row we draw.
      const pieces = leaves(chunk).map((leaf) => {
        const { text, heavy } = rewriteChunk(leaf.css)
        return { leaf, heavy, ...(heavy ? { keep: text, cut: '' } : splitCostly(text)) }
      })
      // nothing to cut out: the chunk goes as it is, in one piece
      if (!pieces.some((d) => d.heavy || d.cut)) {
        push(whole.text, false)
        continue
      }
      let group = null
      const cuts = new Map()
      const flush = () => group?.parts.length && push(wrapped(group.wrap, group.parts.join('')), group.heavy)
      for (const { leaf, heavy, keep, cut } of pieces) {
        const key = leaf.wrap.join('\u0000')
        if (cut) {
          if (!cuts.has(key)) cuts.set(key, { wrap: leaf.wrap, parts: [] })
          cuts.get(key).parts.push(cut)
        }
        if (!keep) continue
        if (!group || group.key !== key || group.heavy !== heavy) {
          flush()
          group = { key, wrap: leaf.wrap, heavy, parts: [] }
        }
        group.parts.push(keep)
      }
      flush()
      for (const { wrap, parts } of cuts.values())
        runs.push({ css: wrapped(wrap, parts.join('')), heavy: false, cut: true })
    }
    return runs
  }

  globalThis.__hsKickCssFix = { rewrite, plan, costlyHas, splitCostly }
  // a test loads this for rewrite/plan alone; the page work needs both a page and its address
  if (typeof document === 'undefined' || typeof location === 'undefined' || !/(^|\.)kick\.com$/.test(location.hostname))
    return

  const api = typeof browser !== 'undefined' ? browser : chrome
  const KICK_CSS = /^https:\/\/assets\.kick\.com\/[\w./%-]+\.css(\?[\w=&.%-]*)?$/
  const done = new WeakSet()

  // Literal copy of src/lib/reserved-paths.js (this runs before any bundle);
  // build.js checkReservedPathsParity fails the build if it drifts.
  const RESERVED_PATHS = new Set([
    'about',
    'accessibility',
    'activate',
    'admin',
    'agency',
    'agent',
    'api',
    'auth',
    'authorize',
    'bits',
    'blog',
    'broadcast',
    'browse',
    'bug',
    'careers',
    'categories',
    'category',
    'checkout',
    'clip',
    'clips',
    'collections',
    'community',
    'company',
    'contact',
    'dashboard',
    'directory',
    'dmca',
    'downloads',
    'drops',
    'embed',
    'feedback',
    'following',
    'friends',
    'games',
    'help',
    'inventory',
    'jobs',
    'kickbot',
    'leaderboards',
    'login',
    'logout',
    'messages',
    'moderation',
    'moderator',
    'notifications',
    'oauth',
    'oauth2',
    'p',
    'partner',
    'partners',
    'password',
    'popout',
    'press',
    'prime',
    'privacy',
    'products',
    'profile',
    'redeem',
    'referrals',
    'responsible-disclosure',
    'rules',
    'schedule',
    'search',
    'settings',
    'signup',
    'store',
    'subs',
    'subscriptions',
    'support',
    'team',
    'teams',
    'terms',
    'turbo',
    'turbo-faq',
    'u',
    'vault',
    'verify',
    'video',
    'videos',
    'vip',
    'vods',
    'wallet',
  ])

  /** a channel page: one path segment that is not a site section */
  const onChannel = () => {
    const m = location.pathname.match(/^\/([a-zA-Z0-9_-]{1,40})\/?$/)
    return !!m && !RESERVED_PATHS.has(m[1].toLowerCase())
  }

  const cards = new Set()
  // the rules cut for being unfindable by the engine (costlyHas): off only while our chat covers kick's on a
  // channel page, which is when each row we draw would make the engine ask them of everything; back on the
  // moment the panel unmounts or the page leaves, so kick's own look is whole everywhere else
  const cuts = new Set()
  const ours = () => !!document.body?.classList.contains('hs-kick-native-hidden')
  const gate = () => {
    const off = onChannel()
    for (const style of cards) style.disabled = off
    const cut = off && ours()
    for (const style of cuts) style.disabled = cut
  }
  // the panel toggles one body class when it takes kick's chat place (main-tabs.js setNativeChatHidden)
  let bodyWatched = false
  const watchBody = () => {
    if (bodyWatched) return
    const go = () => {
      if (!document.body) return false
      bodyWatched = true
      new MutationObserver(gate).observe(document.body, { attributes: true, attributeFilter: ['class'] })
      gate()
      return true
    }
    if (go()) return
    const wait = new MutationObserver(() => go() && wait.disconnect())
    wait.observe(document.documentElement || document, { childList: true })
  }
  // kick-nav-watcher.js (page world) posts this on every pushState/replaceState
  window.addEventListener('message', (e) => {
    if (e.source === window && e.data?.type === 'heatsync-nav') gate()
  })
  window.addEventListener('popstate', gate)

  async function swap(link) {
    if (done.has(link) || !link.relList?.contains('stylesheet') || !KICK_CSS.test(link.href)) return
    done.add(link)
    try {
      const css = await api.runtime.sendMessage({ type: 'kick_css_text', url: link.href })
      // no text (the worker's fetch failed, or it had no answer): kick's own sheet stays on, nothing is switched off
      if (typeof css !== 'string' || !css) return
      const runs = plan(css)
      if (!link.parentNode || runs.map((r) => r.css).join('') === css) return
      for (const run of runs) {
        const style = document.createElement('style')
        style.textContent = run.css
        link.parentNode.insertBefore(style, link)
        if (run.heavy) {
          style.disabled = onChannel()
          cards.add(style)
        } else if (run.cut) {
          style.disabled = onChannel() && ours()
          cuts.add(style)
          watchBody()
        }
      }
      // `link.disabled = true` does not switch off a sheet that is already in force: one that loaded before the worker
      // answered (kick's are cached, so it usually has) stays on, and so does one still loading, which comes on when it
      // arrives. Left on, either asks every row drawn about the rules we cut (one load in three, measured 12-30: 500k
      // elements re-styled in 5s instead of 20k). So the sheet itself is switched off, now or when it lands.
      link.disabled = true
      const off = () => {
        if (link.sheet) link.sheet.disabled = true
      }
      if (link.sheet) off()
      else link.addEventListener('load', off, { once: true })
    } catch {
      // kick's own sheet stays on
    }
  }

  const scan = (root) => {
    for (const link of root.querySelectorAll('link[rel~="stylesheet"]')) swap(link)
  }

  const watch = (head) => {
    scan(head)
    new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) if (n.nodeName === 'LINK') swap(n)
    }).observe(head, { childList: true })
  }

  if (document.head) watch(document.head)
  else {
    // <head> is a direct child of <html>, and <html> of the document: wait for a child at each step
    // (document_start can run before either), never for the whole page being drawn
    const boot = new MutationObserver(() => {
      if (document.head) {
        boot.disconnect()
        watch(document.head)
      } else if (document.documentElement && target !== document.documentElement) {
        target = document.documentElement
        boot.disconnect()
        boot.observe(target, { childList: true })
      }
    })
    let target = document.documentElement || document
    boot.observe(target, { childList: true })
  }
})()
