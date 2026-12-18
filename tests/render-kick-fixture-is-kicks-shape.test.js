/**
 * The push-time render suite's kick page is kick's real shape (scripts/render/skeleton-html.ts, built
 * from tests/fixtures/host/kick.skeleton.json), not a chatroom in a bare div. Until 12-18 it had no
 * top bar, no sidebar, no main column and no player, so the geometry check could not see a panel
 * that came up 0px tall under a page wrapper read as the bar (kick, 12-17): a container 340x0
 * satisfies "overlay = container minus bars". platformsGeometry now holds the panel to a size, to
 * the window, and to the bar's edge.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { PLATFORMS } from '../scripts/render/lib.ts'
import { skeletonBody } from '../scripts/render/skeleton-html.ts'

const sk = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures', 'host', 'kick.skeleton.json'), 'utf8'))
const dom = (html) => {
  const w = new Window()
  w.document.body.innerHTML = html
  return w.document
}

test('every node of the skeleton is in the page, in order, with the same id and class tokens', () => {
  const d = dom(skeletonBody(sk))
  expect(d.body.querySelectorAll('*').length).toBe(sk.nodes.length)
  for (const n of sk.nodes) {
    if (n.id) expect(d.getElementById(n.id)?.tagName.toLowerCase()).toBe(n.tag)
  }
  const header = d.querySelector('header')
  expect(header.getAttribute('class')).toContain('fixed')
  expect(header.getAttribute('class')).toContain('inset-x-0')
})

test('the bar, the layer over it, the sidebar and the main column have their boxes', () => {
  const d = dom(skeletonBody(sk))
  const header = d.querySelector('header')
  expect(header.getAttribute('style')).toContain('position:fixed;left:0px;top:0px;width:100%;height:80px')
  const blur = [...d.querySelectorAll('div')].find((e) => (e.getAttribute('class') ?? '').includes('progressive-blur'))
  expect(blur.getAttribute('style')).toContain('height:116px')
  expect(blur.getAttribute('style')).toContain('pointer-events:none')
  expect(d.getElementById('sidebar-wrapper').getAttribute('style')).toContain('width:260px')
  expect(d.querySelector('main').getAttribute('style')).toContain('width:1000px')
})

test("the page carries the shape, not the page's words", () => {
  const d = dom(skeletonBody(sk))
  expect(d.body.textContent).toBe('')
})

test('a child is placed inside its parent, a fixed box on the window', () => {
  const d = dom(
    skeletonBody({
      ...sk,
      nodes: [
        {
          i: 0,
          parent: null,
          tag: 'div',
          id: 'a',
          cls: [],
          pos: 'absolute',
          pe: 'auto',
          vis: 'visible',
          box: [100, 50, 400, 300],
          hit: true,
        },
        {
          i: 1,
          parent: 0,
          tag: 'div',
          id: 'b',
          cls: [],
          pos: 'absolute',
          pe: 'auto',
          vis: 'visible',
          box: [130, 70, 100, 100],
          hit: true,
        },
        {
          i: 2,
          parent: 0,
          tag: 'div',
          id: 'c',
          cls: [],
          pos: 'fixed',
          pe: 'auto',
          vis: 'hidden',
          box: [0, 0, 1600, 80],
          hit: true,
        },
      ],
    }),
  )
  expect(d.getElementById('b').getAttribute('style')).toContain('left:30px;top:20px')
  expect(d.getElementById('c').getAttribute('style')).toContain('position:fixed;left:0px;top:0px')
  expect(d.getElementById('c').getAttribute('style')).toContain('visibility:hidden')
})

test("the render suite's kick fixture is this page, and its geometry check holds the panel to a size and a place", () => {
  const kick = PLATFORMS.find((p) => p.name === 'kick')
  expect(kick.body).toContain('id="sidebar-wrapper"')
  expect(kick.body).toContain('<header')
  expect(kick.body).toContain('id="channel-chatroom"')
  expect(kick.body).toContain('id="host-content"')
  expect(kick.panelMin).toEqual([300, 300])
  expect(kick.panelBar).toBe('header')
  const geo = readFileSync(join(import.meta.dir, '..', 'scripts', 'render', 'platforms-geometry.ts'), 'utf8')
  expect(geo).toContain('if (plat.panelMin)')
  expect(geo).toContain("the panel's top is")
})
