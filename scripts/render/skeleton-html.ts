import type { Skeleton } from '../canary/landmarks'

/**
 * A host page rebuilt from its committed skeleton (tests/fixtures/host/<host>.skeleton.json, what the
 * live canary saw): every node the extension reads, its ancestors, tag / id / class tokens, computed
 * position / pointer-events / visibility and box. No text, no styles of the host's own: each box is
 * handed in as inline style, so the page has the shape of the real one (a header 80px tall under a
 * see-through layer 116px tall, a sidebar, a main column, the player) and the extension's finders
 * and its panel meet what they meet on the real page. Refresh the skeleton and this follows.
 *
 * A box that spans the window is written as 100%, so the page keeps its shape in a window that is
 * not exactly the one it was taken in.
 */
export function skeletonBody(sk: Skeleton): string {
  const [vw, vh] = sk.viewport
  const kids = new Map<number | null, number[]>()
  for (const n of sk.nodes) kids.set(n.parent, [...(kids.get(n.parent) ?? []), n.i])
  const html = (i: number): string => {
    const n = sk.nodes[i]
    const [x, y, w, h] = n.box
    const parent = n.parent === null ? null : sk.nodes[n.parent]
    // fixed boxes sit on the window; every other one is placed inside its parent
    const fixed = n.pos === 'fixed'
    const ox = fixed || !parent ? 0 : parent.box[0]
    const oy = fixed || !parent ? 0 : parent.box[1]
    const style = [
      `position:${fixed ? 'fixed' : 'absolute'}`,
      `left:${x - ox}px`,
      `top:${y - oy}px`,
      `width:${w >= vw ? '100%' : `${w}px`}`,
      `height:${h >= vh ? '100%' : `${h}px`}`,
      `pointer-events:${n.pe === 'none' ? 'none' : 'auto'}`,
      n.vis === 'hidden' ? 'visibility:hidden' : '',
      'margin:0',
    ]
      .filter(Boolean)
      .join(';')
    const attrs = `${n.id ? ` id="${esc(n.id)}"` : ''}${n.cls.length ? ` class="${esc(n.cls.join(' '))}"` : ''} style="${style}"`
    // an element with no content of its own: the page's text is not part of the shape
    const inner = (kids.get(i) ?? []).map(html).join('')
    return `<${n.tag}${attrs}>${inner}</${n.tag}>`
  }
  return (kids.get(null) ?? []).map(html).join('')
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
