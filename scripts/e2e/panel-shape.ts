/**
 * What is wrong with the panel's box, in words that carry the number. On 12-17 kick's panel was
 * [940,720,340,0] on a 1280x720 window: 340 wide, 0 tall, its top at the window's bottom edge. The
 * check said "panel not on screen" and the size branch behind it (an `else if`) never ran, so the
 * one number that told a person what happened sat only in an info line. Both are said now, the
 * size first. Pure, so a test reads it.
 */

export type PanelLook = { mounted: boolean; inView?: boolean; box?: number[] }

/**
 * null when the panel is up and usable. `small` is the least a panel may be: 200x150 on a
 * standard layout, or a [w, h] of the caller's; a docked layout (a wide, short strip along an edge)
 * passes false and is only asked to be on screen.
 */
export function panelProblem(l: PanelLook, small: boolean | [number, number] = true): string | null {
  if (!l.mounted || !l.box) return 'panel not on screen'
  const [w, h] = [l.box[2], l.box[3]]
  const off = !l.inView
  const [minW, minH] = Array.isArray(small) ? small : small ? [200, 150] : [0, 0]
  const tiny = w < minW || h < minH
  if (!off && !tiny) return null
  return `panel ${w}x${h}${off ? ' off screen' : ''}${tiny ? `${off ? ' and' : ''} too small to use` : ''}`
}
