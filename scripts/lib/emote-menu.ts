/**
 * A right-click on an emote opens a menu and acts on nothing (src/content/page-menu.js on a platform's own chat page,
 * multichat/ctx-menu.js in the panel). Block, unblock and remove are rows in it: this takes the row by its words
 * and presses it with a real pointer, the way a person does. The two menus are told apart by their roots, so a
 * script does not care which one the page opened.
 */
const ROWS = ['#hs-mc-msg-ctx .hs-mc-em-item', '#hs-page-menu .hs-pm-item']

/** press the row of the open emote menu that says `label` (exact words: block, unblock, remove, copy :name:) */
export async function pickEmoteMenuRow(p: any, label: string, timeout = 5000): Promise<void> {
  const find = ([rows, label]: [string[], string]) => {
    for (const sel of rows) {
      const el = ([...document.querySelectorAll(sel)] as HTMLElement[]).find((e) => (e.firstElementChild?.textContent || '').trim() === label)
      if (!el) continue
      const r = el.getBoundingClientRect()
      if (r.width && r.height) return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    }
    return null
  }
  const arg: [string[], string] = [ROWS, label]
  const there = await p.waitForFunction(find, arg, { timeout, polling: 100 }).then(
    () => true,
    () => false,
  )
  const at = there ? await p.evaluate(find, arg) : null
  if (!at) {
    const open = await p.evaluate((rows: string[]) => rows.flatMap((s) => [...document.querySelectorAll(s)].map((e) => (e.firstElementChild?.textContent || '').trim())), ROWS)
    throw new Error(`emote menu row "${label}" never opened (rows on the page: ${JSON.stringify(open)})`)
  }
  await p.mouse.click(at.x, at.y)
}

/** right-click `target` (a selector, or a function that right-clicks) and press the menu row that says `label` */
export async function rightClickEmote(p: any, target: string | (() => Promise<unknown>), label: string): Promise<void> {
  if (typeof target === 'string') await p.click(target, { button: 'right' })
  else await target()
  await pickEmoteMenuRow(p, label)
}
