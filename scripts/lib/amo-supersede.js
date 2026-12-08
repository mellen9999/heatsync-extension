// a new amo version replaces any older one still waiting in review (the ext release
// rule: never wait on a review). amo has no "cancel review"; the author disables the
// version, which pulls it out of the queue.
const API = 'https://addons.mozilla.org/api/v5/addons/addon'

/**
 * Disable every listed version still awaiting review except `keepId`.
 * `request(method, url, { body, headers })` is publish.js's amoRequest (jwt + retry).
 * Returns the version numbers it disabled. A failure on one version is logged and
 * never aborts the release, the new version is already submitted by now.
 */
export async function disableOlderPending(request, slug, keepId, log = console.log) {
  const res = await request('GET', `${API}/${slug}/versions/?filter=all_without_unlisted`)
  if (!res.ok) {
    log(`  firefox: could not list versions (${res.status}), old reviews left as they were`)
    return []
  }
  const data = await res.json()
  const stale = (data.results || []).filter(
    (v) => v.id !== keepId && !v.is_disabled && v.file?.status === 'unreviewed',
  )
  const done = []
  for (const v of stale) {
    const r = await request('PATCH', `${API}/${slug}/versions/${v.id}/`, {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_disabled: true }),
    })
    if (r.ok) {
      done.push(v.version)
      log(`  firefox: disabled the pending review of ${v.version} (id ${v.id})`)
    } else {
      log(`  firefox: could not disable ${v.version} (id ${v.id}): ${r.status}`)
    }
  }
  return done
}
