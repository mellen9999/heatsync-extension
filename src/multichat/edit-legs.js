// edit-legs.js — the edit panel's extra channels: under each platform's own field, the tab's extra channels of that
// platform, and a + to add one (a close glyph takes one away). The panel's save asks `more()` for what to write.
//
// No import/export: concatenated into the multichat bundle after channel-mgmt.js (build.js MULTICHAT_MODULES);
// cmgPlatformRow, parseTwitchLoginValue, parseKickSlugValue, mcTwitchNameOk, mcKickNameOk, normalizeYtUrl are bundle globals.

const EDIT_LEG_PLATFORMS = /** @type {const} */ (['twitch', 'kick', 'youtube'])

/** a square + at the end of a row: add one more channel */
function editLegKnob(glyph, label, onClick) {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'hs-mc-leg-btn'
  b.textContent = glyph
  b.title = label
  b.setAttribute('aria-label', label)
  b.addEventListener('click', onClick)
  return b
}

/**
 * Mount the extra-channel rows into the edit panel.
 * @param {any} ch the tab
 * @param {Record<string, {row: HTMLElement, input: HTMLInputElement}>} fields the panel's own twitch / kick / youtube rows
 * @returns {{more: () => ({more: Array<Record<string, string>>} | {bad: HTMLInputElement})}}
 */
function mountEditLegs(ch, fields) {
  /** @type {Record<string, {rows: Array<{row: HTMLElement, input: HTMLInputElement}>, add: HTMLButtonElement, why: HTMLElement, anchor: HTMLElement}>} */
  const groups = {}
  const filled = (p) => (fields[p].input.value.trim() ? 1 : 0) + groups[p].rows.length
  const total = () => EDIT_LEG_PLATFORMS.reduce((n, p) => n + filled(p), 0)
  const full = (p) =>
    total() >= hsTabLegs.MAX_LEGS
      ? ['mc_leg_full', hsTabLegs.MAX_LEGS]
      : p === 'youtube' && filled('youtube') >= hsTabLegs.MAX_YOUTUBE_LEGS
        ? ['mc_leg_yt_full', hsTabLegs.MAX_YOUTUBE_LEGS]
        : null

  const refresh = () => {
    for (const p of EDIT_LEG_PLATFORMS) {
      const g = groups[p]
      const why = full(p)
      g.add.disabled = !!why
      g.why.textContent = why ? t(why[0], [String(why[1])]) : ''
      g.why.hidden = !why
    }
  }

  const addRow = (p, value = '', focus = false) => {
    const g = groups[p]
    const made = cmgPlatformRow('', fields[p].input.placeholder, value)
    made.input.setAttribute('aria-label', p)
    made.row.style.cssText += 'margin-top:4px;'
    const entry = { row: made.row, input: made.input }
    const remove = () => {
      const i = g.rows.indexOf(entry)
      if (i === -1) return
      g.rows.splice(i, 1)
      made.row.remove()
      refresh()
      ;(g.rows[i - 1]?.input || fields[p].input).focus()
    }
    // × is the house close glyph (x-glyph.js), not a letter typed in
    const drop = hsXButton('hs-x-inline', t('mc_leg_remove'), remove)
    drop.title = t('mc_leg_remove')
    made.row.appendChild(drop)
    made.input.addEventListener('keydown', (e) => {
      // backspace in an empty extra field takes the row away
      if (e.key === 'Backspace' && !made.input.value) {
        e.preventDefault()
        remove()
      }
    })
    const after = g.rows[g.rows.length - 1]?.row || g.anchor
    after.after(made.row)
    g.rows.push(entry)
    refresh()
    if (focus) made.input.focus()
  }

  for (const p of EDIT_LEG_PLATFORMS) {
    const anchor = fields[p].row
    const add = editLegKnob('+', t('mc_leg_add'), () => {
      if (!full(p)) addRow(p, '', true)
    })
    anchor.appendChild(add)
    const why = document.createElement('div')
    why.style.cssText = 'font-size:13px;color:var(--hs-yellow);'
    why.hidden = true
    why.setAttribute('role', 'status')
    anchor.after(why)
    groups[p] = { rows: [], add, why, anchor: why }
    fields[p].input.addEventListener('input', refresh)
  }
  // the tab's extras, each under its platform's field
  for (const p of EDIT_LEG_PLATFORMS) for (const leg of tabExtraOn(ch, p)) addRow(p, leg.value)
  refresh()

  return {
    /** what the save writes as `more`, in platform order; or the first extra field that is not a channel */
    more() {
      const out = []
      for (const p of EDIT_LEG_PLATFORMS) {
        for (const { input } of groups[p].rows) {
          const raw = input.value.trim()
          if (!raw) continue
          const v =
            p === 'twitch' ? parseTwitchLoginValue(raw) : p === 'kick' ? parseKickSlugValue(raw) : normalizeYtUrl(raw)
          const ok = p === 'twitch' ? mcTwitchNameOk(v) : p === 'kick' ? mcKickNameOk(v) : !!v
          if (!ok || !hsTabLegs.legValueOk(p, v)) return { bad: input }
          out.push({ [p]: v })
        }
      }
      return { more: out }
    },
  }
}
