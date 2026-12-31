/**
 * An animated emote in the message box moves as it does in a chat row, under the same setting: the animated file
 * while animate emotes is 'always' (the browser plays it; nothing is decoded per key, the file is the one the
 * rows already hold), the still file for 'hover' and 'never'. "an animated emote not animating in the box" was
 * checked end to end: the chip is a plain <img> of the row's own file and it plays; what was missing was the
 * other half, a box that held still when the person had turned animation off (it played regardless).
 *
 * emotes.js pulls in bundle-only globals at module scope, so the functions under test are sliced out and run
 * (same technique as emote-idle-gate.test.js).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const EMOTES = readFileSync(join(ROOT, 'src', 'multichat', 'emotes.js'), 'utf8')
const INPUT = readFileSync(join(ROOT, 'src', 'multichat', 'input.js'), 'utf8')

const between = (src, from, to) => {
  const a = src.indexOf(from)
  const b = src.indexOf(to, a)
  expect(a, from).toBeGreaterThan(-1)
  expect(b, to).toBeGreaterThan(a)
  return src.slice(a, b)
}

function rig(mode) {
  const body = [
    between(EMOTES, "let emoteAnimationMode = 'always'", '// ── offscreen idle gate'),
    between(EMOTES, 'function emoteAssetKey', '// Is this resolved emote the one the viewer owns'),
    between(EMOTES, 'function boxEmoteSrc', '// Upgrade emote URL to highest resolution'),
  ].join('\n')
  return new Function(
    'getChatResUrl',
    `${body}\nemoteAnimationMode = ${JSON.stringify(mode)}\nreturn { boxEmoteSrc, hsNoteAnimated }`,
  )((url) => url)
}

const SEVENTV = 'https://cdn.7tv.app/emote/01F7GJ0N4R00074A83FVHRDMDB/2x.webp'
const KICK = 'https://files.kick.com/emotes/123/fullsize'

describe('a box chip draws the file a chat row draws', () => {
  test("'always': the animated file, as the row's", () => {
    const { boxEmoteSrc } = rig('always')
    expect(boxEmoteSrc({ url: SEVENTV, animated: true })).toBe(SEVENTV)
    expect(boxEmoteSrc({ url: KICK })).toBe(KICK)
  })

  test("'never' and 'hover': an animated emote's still file, the one the row holds", () => {
    for (const mode of ['never', 'hover']) {
      const { boxEmoteSrc } = rig(mode)
      expect(boxEmoteSrc({ url: SEVENTV, animated: true }), mode).toBe(SEVENTV.replace('/2x.webp', '/2x_static.webp'))
      expect(boxEmoteSrc({ url: KICK }), mode).toContain('/api/emote-proxy?url=')
    }
  })

  test("'never': a picture nothing calls animated is left alone (a _static file for it is a 404)", () => {
    const { boxEmoteSrc } = rig('never')
    expect(boxEmoteSrc({ url: SEVENTV })).toBe(SEVENTV)
    expect(boxEmoteSrc({ url: SEVENTV, animated: false })).toBe(SEVENTV)
  })

  test('a picture the pools taught as animated is still when the record carries no flag', () => {
    const { boxEmoteSrc, hsNoteAnimated } = rig('never')
    hsNoteAnimated({ url: SEVENTV, animated: true })
    expect(boxEmoteSrc({ url: SEVENTV })).toBe(SEVENTV.replace('/2x.webp', '/2x_static.webp'))
  })
})

describe('every chip builder goes through it', () => {
  test('createInputEmoteImg and the Tab step draw boxEmoteSrc, never the raw rung', () => {
    const typed = between(EMOTES, 'function createInputEmoteImg', '\n}\n')
    expect(typed).toContain('pictureWhenReady(img, boxEmoteSrc(emote))')
    expect(typed).not.toContain('getChatResUrl(')
    expect(INPUT).toContain('const stepSrc = boxEmoteSrc(match)')
    expect(INPUT).not.toMatch(/stepSrc = getChatResUrl/)
  })

  test('the box never decodes a frame itself: no canvas, no ImageDecoder on the chip path', () => {
    const typed = between(EMOTES, 'function createInputEmoteImg', '\n}\n')
    expect(typed).not.toMatch(/ImageDecoder|drawImage|hsSprite/)
  })
})
