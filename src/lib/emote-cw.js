// Content-warning emotes: which ones a viewer sees. One rule for the overlay, twitch's and kick's own chat and the
// background (build.js LIB_ORDER, LIB_EXTRAS['content.js'], BG_LIB), and the rule the site and the server read.
//
// Every category is hidden until the viewer opts in. Only `true` opts in: a setting not read yet, or a missing one,
// hides. A category no setting covers (one the server adds later) never draws. A category is ONE choice the account
// stores as two halves, the emote half (users.show_*_emotes) and the media half (user_settings.allow_*): it is on only
// when both are (the server's foldAllow, the site's foldToCategories).

/** a category as the server names it -> the extension setting that shows it */
export const CW_SETTING_BY_CAT = Object.freeze({
  sexual: 'viewer_show_sexual',
  gore: 'viewer_show_gore',
  weapons: 'viewer_show_weapon',
  drugs: 'viewer_show_drug',
  hate: 'viewer_show_hate',
})

/** each extension setting -> the account's two halves of it: [emote half, media half] */
export const CW_ACCOUNT_HALVES = Object.freeze({
  viewer_show_sexual: ['show_sexual_emotes', 'allow_nsfw_images'],
  viewer_show_gore: ['show_gore_emotes', 'allow_violent_content'],
  viewer_show_weapon: ['show_weapon_emotes', 'allow_weapons'],
  viewer_show_drug: ['show_drug_emotes', 'allow_drugs'],
  viewer_show_hate: ['show_hate_emotes', 'allow_hate_speech'],
})

const CW_CAT_RE = /^[a-z_]{1,24}$/
// 7tv's own sexual flag (EmoteFlags.CONTENT_SEXUAL) on an emote's v3 `flags`
const STV_SEXUAL = 65536

/**
 * The categories an emote or a ref carries, or null when none: the server's `cw_cats` (or `cwCats`), and 7tv's own
 * sexual flag (`nsfw`, or bit 16 of its v3 `flags`). Read off what the network handed over, so only short words stay.
 * @param {any} e
 * @returns {string[]|null}
 */
export function cwCatsOf(e) {
  if (!e || typeof e !== 'object') return null
  const out = []
  for (const list of [e.cw_cats, e.cwCats]) {
    if (!Array.isArray(list)) continue
    for (const c of list) if (typeof c === 'string' && CW_CAT_RE.test(c) && !out.includes(c)) out.push(c)
  }
  const sexual = e.nsfw === true || (typeof e.flags === 'number' && (e.flags & STV_SEXUAL) !== 0)
  if (sexual && !out.includes('sexual')) out.push('sexual')
  return out.length ? out.slice(0, 8) : null
}

/**
 * The first of `cats` the viewer has not opted in to; '' when every one is shown (or there are none).
 * @param {string[]|null|undefined} cats
 * @param {(key: string) => unknown} setting reads one extension setting
 */
export function cwHiddenCat(cats, setting) {
  if (!Array.isArray(cats)) return ''
  for (const cat of cats) {
    const key = CW_SETTING_BY_CAT[cat]
    if (!key || setting(key) !== true) return cat
  }
  return ''
}

/**
 * Each extension setting from the account's halves (GET /api/user/settings, its pushes merged on): on only where
 * both halves are true.
 * @param {Record<string, unknown>} halves
 * @returns {Record<string, boolean>}
 */
export function cwFoldAccount(halves) {
  /** @type {Record<string, boolean>} */
  const out = {}
  for (const [key, [emote, media]] of Object.entries(CW_ACCOUNT_HALVES)) {
    out[key] = halves?.[emote] === true && halves?.[media] === true
  }
  return out
}

/**
 * The account halves an answer or a push carries (booleans only), or null when it carries none.
 * @param {any} src
 * @returns {Record<string, boolean>|null}
 */
export function cwAccountPick(src) {
  if (!src || typeof src !== 'object') return null
  let out = null
  for (const pair of Object.values(CW_ACCOUNT_HALVES)) {
    for (const k of pair) if (typeof src[k] === 'boolean') (out ||= {})[k] = src[k]
  }
  return out
}

/**
 * What a stored ref (a history sidecar, a live pick, a ticket) says of its content warning, in the row's own
 * hsEmotes shape (multichat/main-tabs.js reads it): `{ cw }` when the server sent a stub in its place (the word is a
 * box, no picture is drawn), `{ cw_cats }` when the picture carries categories, null when clean.
 * @param {any} r
 * @returns {{cw: string}|{cw_cats: string[]}|null}
 */
export function cwRefOf(r) {
  if (typeof r?.cw === 'string' && CW_CAT_RE.test(r.cw)) return { cw: r.cw }
  const cats = cwCatsOf(r)
  return cats ? { cw_cats: cats } : null
}

/**
 * The stub a hidden emote leaves in a line: no picture, a dashed box labelled with the category (styled by
 * `.hs-mc-emote-cw[data-cw]`, one scheme for the panel and for twitch's and kick's own chat). `cwCat` and
 * `displayName` must already be html-escaped by the caller; the hover title is the emote's name, never its picture.
 * `boxW` (optional): a width seen before for this emote, so the box takes that footprint and a settings flip shifts
 * nothing (the `--sized` class holds the height and a 16px floor).
 * @param {string} cwCat
 * @param {string} displayName
 * @param {number} [boxW]
 */
export function cwStubHtml(cwCat, displayName, boxW) {
  const sized = Number(boxW) > 0
  const sizedClass = sized ? ' hs-mc-emote-cw--sized' : ''
  const wAttr = sized ? ` style="width:${boxW}px"` : ''
  return `<span class="hs-mc-emote-wrapper hs-mc-emote-cw${sizedClass}" data-emote-name="${displayName}" data-cw="${cwCat}" data-state="cw"${wAttr} title="${displayName}">${cwCat}</span>`
}
