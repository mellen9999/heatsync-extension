// menu-order — the one order of a chat row's menu, the same in every heatsync app (the site's docs/MENUS.md).
// openUserCtxMenu builds its rows where each one's gate lives, then asks this to lay them out: groups top to
// bottom, a separator between groups that have a row, and inside a group this order. A row the app has no feature
// for is simply absent, it never moves one. A row with no place here (a mentions line's "go to it", the hide-events
// row) leads the menu as it always did.
const HS_MENU_GROUPS = [
  // the room: you moderate it (or own the pin)
  'held_allow held_deny delete_message timeout purge ban unban warn shoutout blocked_terms chat_modes shield mod_tools vip unvip mod unmod pin unpin',
  'reply mention whisper dm',
  'copy_name copy_message copy_link copy_thread copy_to_input quote',
  'follow unfollow block unblock mute unmute no_pings allow_pings hide_in_tab unhide_in_tab paint_hide paint_show',
  'card profile logs filter viewer_card note',
].map((g) => g.split(' '))

/** @type {Record<string, number>} act → its place, group * 100 + position */
const HS_MENU_RANK = {}
HS_MENU_GROUPS.forEach((g, gi) =>
  g.forEach((act, i) => {
    HS_MENU_RANK[act] = gi * 100 + i
  }),
)

/**
 * @param {HsCtxItem[]} items the rows, in any order, with or without separators
 * @returns {HsCtxItem[]}
 */
function hsMenuOrder(items) {
  /** @type {HsCtxItem[]} */ const lead = []
  /** @type {{ item: HsCtxItem, rank: number, at: number }[]} */ const rows = []
  items.forEach((item, at) => {
    if (item === 'sep') return
    const rank = item.act ? HS_MENU_RANK[item.act] : undefined
    if (typeof rank !== 'number') lead.push(item)
    else rows.push({ item, rank, at })
  })
  rows.sort((a, b) => a.rank - b.rank || a.at - b.at)
  /** @type {HsCtxItem[]} */ const out = lead.length ? [...lead] : []
  let group = -1
  for (const r of rows) {
    const g = (r.rank - (r.rank % 100)) / 100
    if (group !== g && (group >= 0 || out.length)) out.push('sep')
    group = g
    out.push(r.item)
  }
  return out
}
