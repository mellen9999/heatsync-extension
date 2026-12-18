/**
 * What the extension reads off each host's page, and what a sane answer looks like.
 *
 * `collect` runs inside the page and writes down every node the extension looks for (tag, id, class
 * tokens, the way to `body`, computed position / pointer-events / visibility, its box): no text, no
 * urls, no names. `judge` is pure: it reads that record and says what is wrong in plain words. The
 * canary (host.ts) runs both on live pages; the replay test reads the same record from a committed
 * file, so a page that fooled a finder once keeps fooling it in the unit suite.
 */

import { plain } from './plain'

export type Host = 'kick' | 'twitch' | 'youtube'
export type Box = [number, number, number, number]

export type NodeRec = {
  /** position in document order */
  i: number
  /** the parent's `i`, null when the parent is `body` */
  parent: number | null
  tag: string
  id: string
  cls: string[]
  pos: string
  pe: string
  vis: string
  box: Box
  /** a click at the middle of the box lands on this node or inside it (null: no area to click) */
  hit: boolean | null
}

export type Skeleton = {
  host: Host
  taken: string
  viewport: [number, number]
  nodes: NodeRec[]
  /** landmark name → node indexes, in page order */
  landmarks: Record<string, number[]>
  /** what the extension did with the page: its panel's box and the sizes it measured off the host */
  observed: { panel: Box | null; vars: Record<string, string> }
}

export type Landmark = {
  name: string
  /** what a person calls it, for the sentence */
  label: string
  sel: string
  required: boolean
  minW?: number
  minH?: number
  maxW?: number
  maxH?: number
  /** the extension's own measurement of this landmark: a css variable on <html> and which edge of the node it should equal */
  reads?: { v: string; edge: 'bottom' | 'height' | 'width' }
  /** the top bar only: how far down its top edge may be (twitch lays a cookie banner above its bar, 172px, for some visitors) */
  topMax?: number
}

/** the top bar is the one landmark with a rule of its own (judgeBar): the bar is a node drawn at the top, a click lands on */
export const TOP_BAR = 'topBar'

export const LANDMARKS: Record<Host, Landmark[]> = {
  kick: [
    { name: TOP_BAR, label: 'top bar', sel: 'nav, header, [class*="navbar"]', required: true, reads: { v: '--hs-kick-topnav-h', edge: 'bottom' } },
    { name: 'sidebar', label: 'sidebar', sel: '#sidebar-wrapper', required: true, maxW: 400, minH: 200, reads: { v: '--hs-kick-sidebar-w', edge: 'width' } },
    // kick hides its own chatroom behind the panel (a 0x0 box): the extension only anchors to it
    { name: 'chatroom', label: 'chatroom', sel: '#channel-chatroom', required: true },
    { name: 'player', label: 'player', sel: '#injected-channel-player', required: true, minW: 300, minH: 170 },
    { name: 'main', label: 'main column', sel: 'main', required: true, minW: 400, minH: 300 },
    { name: 'video', label: 'video', sel: 'video', required: true, minW: 300, minH: 170 },
    { name: 'editor', label: "kick's composer", sel: '[class*="editor-input"]', required: false },
    { name: 'messages', label: "kick's chat list", sel: '#chatroom-messages', required: false },
  ],
  twitch: [
    { name: TOP_BAR, label: 'top bar', sel: '.top-nav', required: true, topMax: 200, reads: { v: '--hs-twitch-topnav-h', edge: 'height' } },
    { name: 'sideNav', label: 'side nav', sel: '.side-nav', required: true, maxW: 400, minH: 200, reads: { v: '--hs-twitch-sidenav-w', edge: 'width' } },
    { name: 'chatShell', label: 'chat column', sel: '.chat-shell, [class*="chat-shell"]', required: true, minW: 200, minH: 200 },
    { name: 'player', label: 'player', sel: '.persistent-player', required: true, minW: 300, minH: 170 },
    { name: 'channelRoot', label: 'channel page', sel: '.channel-root, [class*="channel-root"]', required: true, minW: 400, minH: 300 },
    { name: 'video', label: 'video', sel: 'video', required: true, minW: 300, minH: 170 },
  ],
  youtube: [
    { name: TOP_BAR, label: 'top bar', sel: '#masthead-container', required: true },
    { name: 'flexy', label: 'watch page', sel: 'ytd-watch-flexy', required: true, minW: 400, minH: 300 },
    { name: 'player', label: 'player', sel: '#movie_player', required: true, minW: 300, minH: 170 },
    // youtube folds its side column to a sliver when the panel takes the right edge: presence only
    { name: 'secondary', label: 'side column', sel: '#secondary', required: true },
    { name: 'video', label: 'video', sel: 'video', required: true, minW: 300, minH: 170 },
  ],
}

/** a problem: `check` names it (the second look is judged by name), `text` is what a person reads */
export type Problem = { check: string; text: string }

/**
 * Runs in the page. Self-contained on purpose (it is sent to the browser as text): no helper from
 * this file may be used inside it.
 */
export function collect(arg: { host: Host; landmarks: { name: string; sel: string }[]; vars: string[]; today: string }): Skeleton {
  const els = new Map<Element, number>()
  const hold = (e: Element) => {
    if (!els.has(e)) els.set(e, -1)
  }
  const found: Record<string, Element[]> = {}
  for (const l of arg.landmarks) {
    const hits = [...document.querySelectorAll(l.sel)].slice(0, 25)
    found[l.name] = hits
    for (const e of hits) {
      for (let a: Element | null = e; a && a !== document.body && a !== document.documentElement; a = a.parentElement) hold(a)
    }
  }
  const order = [...els.keys()].sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1))
  order.forEach((e, i) => els.set(e, i))
  const nodes = order.map((e, i) => {
    const r = e.getBoundingClientRect()
    const s = getComputedStyle(e)
    const p = e.parentElement
    let hit: boolean | null = null
    if (r.width > 0 && r.height > 0) {
      const x = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1)
      const y = Math.min(Math.max(r.top + Math.min(r.height / 2, 20), 0), innerHeight - 1)
      const at = document.elementFromPoint(x, y)
      hit = !!at && (at === e || e.contains(at))
    }
    return {
      i,
      parent: p && els.has(p) ? (els.get(p) as number) : null,
      tag: e.tagName.toLowerCase(),
      // a generated id (twitch keeps a 32-digit hex one in its page) tells nothing and changes every load
      id: /^[0-9a-f]{16,}$/i.test(e.id) ? '' : e.id || '',
      cls: String(e.getAttribute('class') || '').split(/\s+/).filter(Boolean),
      pos: s.position,
      pe: s.pointerEvents,
      vis: s.visibility,
      box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] as [number, number, number, number],
      hit,
    }
  })
  const landmarks: Record<string, number[]> = {}
  for (const l of arg.landmarks) landmarks[l.name] = found[l.name].map((e) => els.get(e) as number)
  const c = document.getElementById('hs-mc-container')
  const pr = c?.getBoundingClientRect()
  const vars: Record<string, string> = {}
  for (const v of arg.vars) vars[v] = document.documentElement.style.getPropertyValue(v)
  return {
    host: arg.host,
    taken: arg.today,
    viewport: [innerWidth, innerHeight],
    nodes,
    landmarks,
    observed: { panel: pr ? [Math.round(pr.left), Math.round(pr.top), Math.round(pr.width), Math.round(pr.height)] : null, vars },
  }
}

// ── the pure half ────────────────────────────────────────────────────────────

/** `div.group/main.flex.h-xvh`: what a person can find in the page's source */
export function describe(n: NodeRec): string {
  const toks = n.cls.slice(0, 3).map((t) => plain(t, 40))
  return `${plain(n.tag, 20)}${n.id ? `#${plain(n.id, 30)}` : ''}${toks.length ? `.${toks.join('.')}` : ''}`
}

const size = (b: Box) => `${b[2]}x${b[3]}`
const inWindow = (b: Box, vw: number, vh: number) => b[2] > 0 && b[3] > 0 && b[0] >= 0 && b[1] >= 0 && b[0] + b[2] <= vw + 1 && b[1] + b[3] <= vh + 1

const overlaps = (a: Box, b: Box) => a[0] < b[0] + b[2] && a[0] + a[2] > b[0]

/** the bar a person sees: drawn at the top, not tall, about the window wide, a click lands on it */
export function realBar(sk: Skeleton, candidates: NodeRec[], topMax = 1): NodeRec | null {
  const [vw] = sk.viewport
  return (
    candidates.find((n) => {
      const [, y, w, h] = n.box
      // the extension narrows youtube's own bar to make room for the panel (1240 of 1600): half the window is the floor
      return y < topMax && h > 0 && h <= 200 && w >= vw * 0.5 && n.pe !== 'none' && n.vis !== 'hidden' && n.hit === true
    }) ?? null
  )
}

/** what the extension should be told about this host: pure, so the replay test and the canary say the same words */
export function judge(sk: Skeleton, host: Host = sk.host): Problem[] {
  const out: Problem[] = []
  const [vw, vh] = sk.viewport
  const at = (name: string) => (sk.landmarks[name] ?? []).map((i) => sk.nodes[i])
  let bar: NodeRec | null = null
  for (const l of LANDMARKS[host]) {
    const nodes = at(l.name)
    if (l.name === TOP_BAR) {
      bar = realBar(sk, nodes, l.topMax)
      if (!bar) {
        out.push({ check: 'top bar', text: nodes.length ? `top bar: ${nodes.length} candidates, none drawn at the top of the page (≤200px tall, window wide, takes clicks)` : 'top bar not found' })
        continue
      }
      const v = l.reads ? Number.parseFloat(sk.observed.vars[l.reads.v] || '') : Number.NaN
      const edge = (n: NodeRec) => (l.reads?.edge === 'height' ? n.box[3] : n.box[1] + n.box[3])
      const real = edge(bar)
      if (Number.isFinite(v) && Math.abs(v - real) > 6) {
        const took = nodes.find((n) => n.box[1] < (l.topMax ?? 1) && Math.abs(edge(n) - v) <= 1)
        out.push({
          check: 'top bar',
          text: took ? `top bar matched ${describe(took)} ${size(took.box)}${took === bar ? '' : ', not a bar'}` : `panel told the top bar is ${v}px, it is ${real}px`,
        })
      }
      continue
    }
    const n = nodes.find((x) => x.box[2] > 0 && x.box[3] > 0) ?? nodes[0]
    if (!n) {
      if (l.required) out.push({ check: l.name, text: `${l.label} not found` })
      continue
    }
    const [, , w, h] = n.box
    const why: string[] = []
    if (l.minW !== undefined && w < l.minW) why.push(`narrower than ${l.minW}px`)
    if (l.maxW !== undefined && w > l.maxW) why.push(`wider than ${l.maxW}px`)
    if (l.minH !== undefined && h < l.minH) why.push(`shorter than ${l.minH}px`)
    if (l.maxH !== undefined && h > l.maxH) why.push(`taller than ${l.maxH}px`)
    if (!l.required && !why.length) continue
    if (why.length) out.push({ check: l.name, text: `${l.label} ${size(n.box)}, ${why.join(' and ')}` })
    if (l.reads && l.reads.edge === 'width') {
      const v = Number.parseFloat(sk.observed.vars[l.reads.v] || '')
      if (Number.isFinite(v) && Math.abs(v - w) > 6) out.push({ check: `${l.name} read`, text: `panel told the ${l.label} is ${v}px wide, it is ${w}px` })
    }
  }
  const p = sk.observed.panel
  if (!p) out.push({ check: 'panel', text: 'panel never mounted' })
  else {
    const off = !inWindow(p, vw, vh)
    if (off || p[2] < 300 || p[3] < 300) out.push({ check: 'panel', text: `panel ${size(p)}${off ? ' off screen' : ' too small'}` })
    else if (bar && overlaps(p, bar.box) && p[1] < bar.box[1] + bar.box[3] - 4) out.push({ check: 'panel position', text: `panel top ${p[1]}px sits under the top bar (ends at ${bar.box[1] + bar.box[3]}px)` })
    else if (bar && host === 'kick' && overlaps(p, bar.box) && p[1] > bar.box[1] + bar.box[3] + 8) out.push({ check: 'panel position', text: `panel top ${p[1]}px, ${p[1] - (bar.box[1] + bar.box[3])}px under the top bar (ends at ${bar.box[1] + bar.box[3]}px)` })
  }
  return out
}

/** one node per line, so a changed class shows as one changed line in a diff */
export function format(sk: Skeleton): string {
  const { nodes, ...rest } = sk
  const head = JSON.stringify(rest).slice(1, -1)
  return `{\n  "nodes": [\n${nodes.map((n) => `    ${JSON.stringify(n)}`).join(',\n')}\n  ],\n  ${head}\n}\n`
}
