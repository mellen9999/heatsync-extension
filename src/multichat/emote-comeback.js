// emote-comeback.js — an emote's picture gets every chance before its name stands in, and comes back after.
//
// A picture that fails with no address left to try draws as its name (hsEmoteAsName, main-overlay.js).
//
// 1. heatsync's copy answers first. A provider's cdn failing is retried once through heatsync's own copy by
//    the page-wide fallback (content/shared-utils.js). That listener hears the error BEFORE the chat's, so
//    the chat saw a picture "with no other address to try" and put its name there while the copy was still
//    on its way: the fallback never once showed in a chat row or a log card.
//
// 2. the name is not for good. It lasted as long as the row stayed drawn: a laptop back from sleep, a wifi
//    hop, one dropped request, and the line read as words until the tab was switched. The box that fell is
//    kept, off the page, against the name that stands for it. Its picture is asked for again, off the page,
//      - when the browser says the network is back (`online`): every name, however often it failed
//      - when a chat picture loads while the browser thinks it is online: proof the network answers, for
//        the drops a browser never reports. A cached picture proves nothing, so one address is tried twice
//        on proof and no more; an emote that is truly gone stays its name and costs nothing further
//    and the name stays where it is until the picture has really loaded: nothing flickers, and a second
//    failure is never seen. The site's rule, client/utils/emote-word.js.
//
// 3. a just-uploaded heatsync emote is not waited for by the network but by the clock: the cdn mirror has the
//    file up to minutes after the upload is advertised, so its name asks again at 2s, 5s, 15s, 45s, then 2, 4 and
//    8 minutes (15 in all) while its row is on the page (hsOwnUploadRetry, emote-rungs.js), once an address however many rows.

/** how often one address is asked for again on the strength of another picture loading */
const HS_COMEBACK_TRIES = 2
/** how often one box may fall, with no load of its own in between, and still be kept: a picture the page
 * can fetch and the row cannot draw would otherwise go round for ever */
const HS_COMEBACK_ROUNDS = 2
/** names kept at once; past it the oldest goes (its row is long gone) */
const HS_COMEBACK_CAP = 400
/** proofs come in bursts (a screen of pictures landing): one pass a second */
const HS_COMEBACK_WAIT_MS = 1000
/** heatsync's copy of a provider's picture: the address the page-wide fallback asks (content/shared-utils.js) */
const HS_COMEBACK_COPY = 'https://heatsync.org/api/emotes/cdn?u='

/** the name on the page (a text node) → { box, img, url } it stands for */
const hsFallen = new Map()
/** address → proof tries spent */
const hsFallenTries = new Map()
/** own-upload addresses being waited for: one chain of asks each, however many rows wear the name */
const hsUploadWaits = new Set()
let hsComebackTimer = 0
let hsComebackListening = false

/**
 * True when the page-wide fallback has put this picture on heatsync's copy in this very error: that request
 * is in flight and its answer decides, so the caller leaves the picture be. False the next time (the copy
 * failed too) and for a picture the fallback does not cover.
 * @param {HTMLImageElement} img
 */
function hsEmoteOnItsCopy(img) {
  if (img.dataset.hsEcFb !== '1') return false
  img.dataset.hsEcFb = '2'
  return true
}

/**
 * A box was just replaced by its name.
 * @param {Text} word the name, on the page
 * @param {Element & { _hsFalls?: number }} box what it replaced: the emote's wrapper, or a bare picture
 */
function hsEmoteFell(word, box) {
  const img = box instanceof HTMLImageElement ? box : box.querySelector?.('img')
  // the address the picture was first drawn from (the fallback keeps it when it swaps the copy in)
  const url = img ? img.dataset.hsEcSrc || img.currentSrc || img.src : ''
  if (!/^https?:/.test(url)) return
  box._hsFalls = (box._hsFalls || 0) + 1
  if (box._hsFalls > HS_COMEBACK_ROUNDS) return
  hsFallen.set(word, { box, img, url })
  if (hsFallen.size > HS_COMEBACK_CAP) hsFallen.delete(hsFallen.keys().next().value)
  hsWaitForUpload(url, img)
  if (hsComebackListening) return
  hsComebackListening = true
  window.addEventListener(
    'online',
    () => hsAskFallenAgain(true),
    typeof mcSignal !== 'undefined' ? { signal: mcSignal } : undefined,
  )
}

/** The names standing for one address that are still on the page. */
function hsNamesOn(url) {
  const out = []
  for (const [word, f] of hsFallen) if (f.url === url && word.isConnected) out.push(word)
  return out
}

/** A new upload's names ask on the clock, not on the network; every one on the page comes back at once. */
function hsWaitForUpload(url, like) {
  if (hsUploadWaits.has(url)) return
  hsUploadWaits.add(url)
  const started = hsOwnUploadRetry(
    url,
    like,
    () => hsNamesOn(url).length > 0,
    (asked) => {
      for (const word of hsNamesOn(url)) {
        hsFallen.get(word).src = asked
        hsPictureIsBack(word)
      }
    },
    () => hsUploadWaits.delete(url),
  )
  if (!started) hsUploadWaits.delete(url)
}

/** A chat picture loaded from somewhere: if the browser thinks it is online, the network answers. */
function hsAPictureLoaded() {
  if (!hsFallen.size || hsComebackTimer || navigator.onLine === false) return
  hsComebackTimer = setTimeout(() => {
    hsComebackTimer = 0
    hsAskFallenAgain(false)
  }, HS_COMEBACK_WAIT_MS)
}

/** One picture asked for off the page, the way the row's own picture asks (same cors mode, same cache entry). */
function hsAskOffPage(url, like, loaded, failed) {
  const probe = new Image()
  if (like.crossOrigin != null) probe.crossOrigin = like.crossOrigin
  if (like.referrerPolicy) probe.referrerPolicy = like.referrerPolicy
  probe.addEventListener('load', loaded, { once: true })
  if (failed) probe.addEventListener('error', failed, { once: true })
  probe.src = url
}

function hsAskFallenAgain(networkSaidSo) {
  if (networkSaidSo) hsFallenTries.clear()
  const asked = new Map() // address → the names waiting on it
  for (const [word, f] of hsFallen) {
    // its row left the page (a redraw draws the picture afresh from the row's kept html)
    if (!word.isConnected) {
      hsFallen.delete(word)
      continue
    }
    if (!networkSaidSo && (hsFallenTries.get(f.url) || 0) >= HS_COMEBACK_TRIES) continue
    if (asked.has(f.url)) asked.get(f.url).push(word)
    else asked.set(f.url, [word])
  }
  for (const [url, words] of asked) {
    if (!networkSaidSo) hsFallenTries.set(url, (hsFallenTries.get(url) || 0) + 1)
    const first = hsFallen.get(words[0]).img
    const back = () => {
      hsFallenTries.delete(url)
      for (const word of words) hsPictureIsBack(word)
    }
    // a provider that is down while the network is up: heatsync's copy answers for it, as in the row's own
    // fallback, and the row takes that road again once its box is back
    const copy = first.dataset.hsEcSrc
      ? () => hsAskOffPage(HS_COMEBACK_COPY + encodeURIComponent(url), first, back)
      : null
    hsAskOffPage(url, first, back, copy)
  }
}

/** The picture answers: its box takes the place of its name, and is drawn as it first was. */
function hsPictureIsBack(word) {
  const f = hsFallen.get(word)
  hsFallen.delete(word)
  if (!f || !word.isConnected) return
  word.replaceWith(f.box)
  const img = f.img
  // drawn again in its row: a later drop starts from nothing
  img.addEventListener(
    'load',
    () => {
      f.box._hsFalls = 0
    },
    { once: true },
  )
  // its first address and sizes, and every one-time fallback free to run again; a picture that failed stays
  // failed until it is asked for again
  const src = f.src || img.dataset.hsEcSrc || img.getAttribute('src')
  const srcset = img.dataset.hsEcSrcset
  for (const k of ['hsEcFb', 'hsEcSrc', 'hsEcSrcset', 'hsProxyFell', 'hsStaticFell', 'hsAvifFell'])
    delete img.dataset[k]
  if (srcset) img.setAttribute('srcset', srcset)
  if (src) img.setAttribute('src', src)
}
