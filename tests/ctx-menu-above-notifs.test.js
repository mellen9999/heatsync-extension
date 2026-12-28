// a notification toast sat over the tab menu's "remove" item and took its click (nightly 12-28, kick
// tab-close: the click at the item's centre landed on button.hs-notif-action, the tab stayed, the menu
// stayed open over the + tab). The notification layers are z-index 100000; a menu must be above them
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (f) => readFileSync(join(import.meta.dir, '..', f), 'utf8')

test('every right-click menu sits above the notification layers', () => {
  const layer = Number(
    /\.hs-notif-layer \{[^}]*z-index: (\d+)/.exec(read('src/multichat/styles/05-notif-layers.css'))?.[1],
  )
  expect(layer).toBeGreaterThan(0)
  let menus = 0
  for (const f of ['src/multichat/main-overlay.js', 'src/multichat/panel-actions.js']) {
    const src = read(f)
    for (const m of src.matchAll(
      /menu\.id = 'hs-mc-ctx-menu'\s*\n\s*menu\.style\.cssText =\s*\n?\s*'[^']*?z-index:(\d+)/g,
    )) {
      menus++
      expect(Number(m[1])).toBeGreaterThan(layer)
    }
  }
  expect(menus).toBe(3) // the live tab's, a channel tab's, the links menu
})
