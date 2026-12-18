/**
 * s7 says the panel's size with its place (scripts/e2e/panel-shape.ts). On 12-17 kick's panel was
 * [940,720,340,0] on a 1280x720 window: the old check read "panel not on screen" and the size branch
 * behind its `else if` never ran, so the number that explained it was only in an info line.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { panelProblem } from '../scripts/e2e/panel-shape.ts'

// what s7's look() hands back: inView is "some part of the box is inside the window"
const look = (box, vh = 720) => ({
  mounted: true,
  box,
  inView: box[2] > 0 && box[3] > 0 && box[0] < 1280 && box[1] < vh && box[0] + box[2] > 0 && box[1] + box[3] > 0,
})

describe('what the panel box says', () => {
  test("12-17: 340 wide, 0 tall, its top on the window's bottom edge: both are said, the size first", () => {
    expect(panelProblem(look([940, 720, 340, 0]))).toBe('panel 340x0 off screen and too small to use')
  })

  test('a box with a real size that sits below the window is off screen, not small', () => {
    expect(panelProblem(look([940, 800, 340, 400]))).toBe('panel 340x400 off screen')
  })

  test('a box on screen that is too narrow or too short is small', () => {
    expect(panelProblem(look([1160, 80, 120, 600]))).toBe('panel 120x600 too small to use')
    expect(panelProblem(look([940, 80, 340, 100]))).toBe('panel 340x100 too small to use')
  })

  test('a usable panel is not a problem', () => {
    expect(panelProblem(look([940, 80, 340, 640]))).toBeNull()
  })

  test("a caller's own least size: the render suite holds kick's panel to 300x300", () => {
    expect(panelProblem(look([940, 80, 340, 250]), [300, 300])).toBe('panel 340x250 too small to use')
    expect(panelProblem(look([940, 80, 340, 640]), [300, 300])).toBeNull()
  })

  test('no panel at all: it is not on screen, and there is no size to say', () => {
    expect(panelProblem({ mounted: false })).toBe('panel not on screen')
  })

  test('a docked strip is only asked to be on screen (a wide, short panel is its shape)', () => {
    expect(panelProblem(look([0, 600, 1280, 120]), false)).toBeNull()
    expect(panelProblem(look([940, 720, 340, 0]), false)).toBe('panel 340x0 off screen')
  })
})

test('s7 says it through this one function, in the size cases and the docked cases', () => {
  const s7 = readFileSync(join(import.meta.dir, '..', 'scripts', 'e2e', 's7-host.ts'), 'utf8')
  expect(s7).toContain('panelProblem(l)')
  expect(s7).toContain('panelProblem(l, false)')
  expect(s7).not.toContain("problems.push('panel not on screen')")
})
