// post-tickets — the owner tickets of the feed posts this browser made with no account.
//
// A post made signed out has no author on record, so the server hands the poster one random secret in the
// answer to the post and keeps only its hash (heatsync server lib/anon-post-ticket.ts). This browser keeps
// the secret next to the post id in chrome.storage.local: with it, edit and delete work like the account
// owner's (PATCH / DELETE /api/anon-posts/:id, the secret in the x-owner-ticket header). Nothing links a
// ticket to an account. A wiped browser or a new device has no ticket, so no power over the post: said once,
// in plain words (mc_post_device_key). Kept as [[postId, secret], …], newest last, the oldest dropped at 300.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES).

const HS_PT_KEY = 'hs_post_tickets'
const HS_PT_NOTE_KEY = 'hs_post_ticket_note'
const HS_PT_MAX = 300
const HS_PT_ID = /^[A-Za-z0-9_-]{1,32}$/
const HS_PT_SECRET = /^[A-Za-z0-9_-]{43}$/

/** @type {Array<[string, string]>} */
let hsPostTickets = []
let _hsPtWatching = false

/** the stored list as kept: junk entries dropped */
function hsPtClean(raw) {
  if (!Array.isArray(raw)) return []
  return raw.filter((e) => Array.isArray(e) && HS_PT_ID.test(String(e[0])) && HS_PT_SECRET.test(String(e[1])))
}

/** read the list and keep the copy fresh: a post made in another tab is this browser's here too */
function hsPostTicketsInit() {
  api.storage.local.get([HS_PT_KEY]).then(
    (d) => {
      hsPostTickets = hsPtClean(d?.[HS_PT_KEY])
    },
    () => {},
  )
  if (_hsPtWatching) return
  _hsPtWatching = true
  const c = /** @type {any} */ (cleanup)
  c.addListener(api.storage.onChanged, (changes, area) => {
    if (area === 'local' && changes[HS_PT_KEY]) hsPostTickets = hsPtClean(changes[HS_PT_KEY].newValue)
  })
}

/** the secret this browser holds for a post, or null */
function hsPostTicket(id) {
  const hit = id ? hsPostTickets.find((e) => e[0] === String(id)) : null
  return hit ? hit[1] : null
}

function hsPostTicketSave(list) {
  hsPostTickets = list
  return api.storage.local.set({ [HS_PT_KEY]: list }).then(
    () => true,
    () => false,
  )
}

function hsPostTicketDrop(id) {
  const rest = hsPostTickets.filter((e) => e[0] !== String(id))
  if (rest.length !== hsPostTickets.length) hsPostTicketSave(rest)
}

/** keep the ticket a feed post's answer carries; says the plain words once per browser */
async function hsPostTicketFromAnswer(resp) {
  const id = resp?.data?.message?.base36_id
  const secret = resp?.data?.owner_ticket
  if (!resp?.ok || !HS_PT_ID.test(String(id)) || !HS_PT_SECRET.test(String(secret))) return
  const list = hsPostTickets.filter((e) => e[0] !== id)
  list.push([id, secret])
  if (!(await hsPostTicketSave(list.slice(-HS_PT_MAX)))) return
  try {
    const d = await api.storage.local.get([HS_PT_NOTE_KEY])
    if (d?.[HS_PT_NOTE_KEY]) return
    await api.storage.local.set({ [HS_PT_NOTE_KEY]: '1' })
    if (typeof showToast === 'function') showToast(t('mc_post_device_key'), 'info')
  } catch (_) {}
}
