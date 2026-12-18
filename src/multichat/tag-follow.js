// tag-follow — follow a hashtag, from the discover tab's tags. Same wire as heatsync.org (api-client
// followTag / unfollowTag / getFollowedTags): POST and DELETE /api/tags/:tag/follow, GET /api/tags/following.
// Signed out the follow is kept on this browser (lib/local-follows.js, the key for tags) and moves to the
// account at the next sign-in, exactly as the site keeps it (utils/device-tags.js). The names it keeps
// are the server's tag shape; nothing else is read from the server's answer.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES).

const HS_TAG_RE = /^[a-z][a-z0-9_]{1,29}$/ // a tag as the server keeps it (lowercase)
const HS_TAG_FOLLOWS_MAX = 1000 // the most names read from one answer

let hsTagFollowsLoaded = false // the list was read once: a button drawn before that asks, then repaints
let hsTagFollows = new Set() // lowercase tag names: the account's when signed in, this browser's when not

/** a sign-in or a sign-out: the list held belongs to the other side (the account's, or this browser's); read again at the next button */
function hsTagFollowsReset() {
  hsTagFollows = new Set()
  hsTagFollowsLoaded = false
}

/** is this tag followed (by the list last read) */
function hsTagFollowing(tag) {
  return hsTagFollows.has(String(tag).toLowerCase())
}

/** read the list from where it lives; false when it could not be read (the old list stays) */
async function hsTagFollowsLoad() {
  if (hsLocalFollowMode()) {
    hsTagFollows = new Set((await lfRead(api.storage.local, LF_TAGS_KEY)).map((e) => e.id))
    hsTagFollowsLoaded = true
    return true
  }
  if (!hsAuthToken) return false // not read yet
  const r = await apiFetch('/api/tags/following')
  const tags = r?.ok && Array.isArray(r.data?.tags) ? r.data.tags : null
  if (!tags) return false
  const names = tags.slice(0, HS_TAG_FOLLOWS_MAX).map((x) => String(x?.name ?? '').toLowerCase())
  hsTagFollows = new Set(names.filter((n) => HS_TAG_RE.test(n)))
  hsTagFollowsLoaded = true
  return true
}

/** follow (want) or unfollow a tag; true when it took. A refusal says why on screen. */
async function hsTagFollowSet(tag, want) {
  const name = String(tag).toLowerCase()
  if (!HS_TAG_RE.test(name)) return false
  let ok = false
  if (hsLocalFollowMode()) {
    const store = api.storage.local
    if (want) {
      const r = await lfAdd(store, name, '', LF_TAGS_KEY)
      ok = r === 'added' || r === 'have'
      if (r === 'full') showToast(t('mc_local_follow_full'), 'error')
      else if (!ok) showToast(t('mc_feed_action_failed'), 'error')
    } else {
      ok = await lfRemove(store, name, LF_TAGS_KEY)
      if (!ok) showToast(t('mc_feed_action_failed'), 'error')
    }
  } else {
    const r = await apiFetch(`/api/tags/${encodeURIComponent(name)}/follow`, { method: want ? 'POST' : 'DELETE' })
    ok = !!r?.ok
    if (!ok && !hsNeedsAccount(r)) showToast(t('mc_feed_action_failed'), 'error')
  }
  if (ok) {
    if (want) hsTagFollows.add(name)
    else hsTagFollows.delete(name)
    hsTagCardForget() // a card held for this tag says the old "you" row
  }
  return ok
}

/** a sign-in: the tags followed on this browser move to the account; one that does not go stays for next time */
let _hsTagMerging = false
async function hsTagFollowDeviceMerge() {
  if (_hsTagMerging || !hsAuthToken) return
  _hsTagMerging = true
  try {
    await lfMerge(
      api.storage.local,
      async (e) => {
        const r = await apiFetch(`/api/tags/${encodeURIComponent(e.id)}/follow`, { method: 'POST' })
        return r?.ok ? 200 : (r?.status ?? 0) // a good answer carries no status of its own
      },
      LF_TAGS_KEY,
    )
  } catch (e) {
    log('[tag-follow] device merge failed', e)
  } finally {
    _hsTagMerging = false
  }
}

/** signed out the server knows nothing of "you": the card says what this browser keeps (a copy, the cached model stays) */
async function hsTagCardLocalYou(model) {
  if (!model || !hsLocalFollowMode()) return model
  await hsTagFollowsLoad()
  const on = hsTagFollowing(model.name)
  return {
    ...model,
    you: { label: t('mc_tagcard_you'), value: t(on ? 'mc_tagcard_following' : 'mc_tagcard_not_following') },
  }
}

/** a discover chip with its follow button beside it (a name the route would refuse stays a bare chip) */
function hsTagChip(chip, name) {
  if (!HS_TAG_RE.test(String(name).toLowerCase())) return chip
  const pair = document.createElement('span')
  pair.className = 'hs-discover-tag'
  pair.append(chip, hsTagFollowButton(name))
  return pair
}

/** the follow / following button beside a tag; one click flips it, aria-pressed says which */
function hsTagFollowButton(tag) {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'hs-discover-tag-follow'
  const paint = () => {
    const on = hsTagFollowing(tag)
    b.classList.toggle('on', on)
    b.setAttribute('aria-pressed', on ? 'true' : 'false')
    b.textContent = t(on ? 'mc_tagcard_following' : 'content_card_follow')
    const label = t(on ? 'mc_tag_unfollow_aria' : 'mc_tag_follow_aria', [tag])
    b.title = label
    b.setAttribute('aria-label', label)
  }
  paint()
  if (!hsTagFollowsLoaded) hsTagFollowsLoad().then((ok) => ok && paint())
  b.addEventListener('click', async () => {
    b.disabled = true
    await hsTagFollowSet(tag, !hsTagFollowing(tag))
    b.disabled = false
    paint()
  })
  return b
}

/**
 * Right-click on a #tag in a row: follow or unfollow it, open its page, copy its link (the browser's own menu
 * had only the link rows). True when the menu is taken. The list is read first, so the first row says the truth.
 * @param {MouseEvent & {hsKeyboard?: boolean}} e
 */
function hsTagMenuOpen(e) {
  const a = /** @type {Element} */ (e.target).closest?.('a.hs-hashtag')
  const tag = String(a?.getAttribute('data-tag') || '').toLowerCase()
  if (!HS_TAG_RE.test(tag)) return false
  e.preventDefault()
  e.stopPropagation()
  const url = `${HS_CL_PUBLIC_ORIGIN}/feed/tags/${encodeURIComponent(tag)}`
  const { clientX, clientY } = e
  hsTagFollowsLoad()
    .catch(() => false)
    .then(() => {
      const on = hsTagFollowing(tag)
      showHsCtxMenu(
        clientX,
        clientY,
        `#${tag}`,
        [
          {
            act: on ? 'unfollow' : 'follow',
            label: t(on ? 'mc_tag_unfollow_aria' : 'mc_tag_follow_aria', [tag]),
            fn: () => hsTagFollowSet(tag, !on),
          },
          {
            act: 'open',
            label: t('mc_feed_open_new_tab_short'),
            fn: () => window.open(url, '_blank', 'noopener,noreferrer'),
          },
          {
            act: 'copy_link',
            label: t('mc_input_copy_link'),
            fn: () => mcCopyToClipboard(url, t('mc_input_url_copied')),
          },
        ],
        { keyboard: e.hsKeyboard === true },
      )
    })
  return true
}
