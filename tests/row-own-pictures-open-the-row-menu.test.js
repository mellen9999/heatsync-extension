/**
 * A right-click on a row's own picture (a badge, flair, an avatar, a reward's icon) opens the row menu like the name
 * does; a posted link, image or video keeps the browser's own menu (copy link, save image). Twitch rows carry badge
 * pictures, so before this a right-click there showed the browser's image menu and no row menu. Reads the real
 * selector out of the row handler in input.js and runs it on a page.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
const at = SRC.indexOf("the row's own pictures open the row menu like the name does")
const NATIVE = SRC.slice(at).match(/e\.target\.closest\(\s*'([^']+)'/)?.[1]

const page = () => {
  const doc = new Window().document
  doc.body.innerHTML = `<div class="hs-mc-msg">
    <img id="badge" class="hs-mc-badge-img" src="b.png"><img id="seventv" class="hs-mc-7tv-badge" src="c.png">
    <img id="flair" class="hs-mark-flair" src="f.png"><img id="av" class="hs-mc-avatar" src="a.png">
    <img id="reward" class="hs-mc-reward-img" src="r.png"><span class="hs-mc-user">a</span>
    <span class="hs-mc-text">hi <a id="link" href="https://example.org">x</a> <img id="posted" class="hs-iv-img" src="p.png">
    <img id="bare" src="q.png"><video id="vid"></video></span></div>`
  return doc
}

test('the selector is found in the row handler', () => {
  expect(NATIVE).toBeTruthy()
})

test("a row's own pictures open the row menu, not the browser's", () => {
  const doc = page()
  for (const id of ['badge', 'seventv', 'flair', 'av', 'reward'])
    expect([id, !!doc.getElementById(id).closest(NATIVE)]).toEqual([id, false])
})

test("a posted link, image or video keeps the browser's menu", () => {
  const doc = page()
  for (const id of ['link', 'posted', 'bare', 'vid'])
    expect([id, !!doc.getElementById(id).closest(NATIVE)]).toEqual([id, true])
})
