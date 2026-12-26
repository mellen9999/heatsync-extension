// Tracks the last user-initiated block/unblock per hash so late-arriving WS
// echoes can't reverse a recent toggle. Server broadcasts our own actions back
// to us; if HTTP completes faster than the WS echo, the WS handler sees stale
// state and "re-blocks" what we just unblocked (or vice versa). 5s window is
// enough for any realistic broadcast delay.
const recentBlockToggle = new Map() // hash -> { state: 'blocked'|'unblocked', at: ms }
const BLOCK_TOGGLE_GRACE_MS = 5000
function markBlockToggle(hash, state) {
  if (!hash) return
  recentBlockToggle.set(hash, { state, at: Date.now() })
  if (recentBlockToggle.size > 200) {
    const cutoff = Date.now() - BLOCK_TOGGLE_GRACE_MS
    for (const [h, e] of recentBlockToggle) if (e.at < cutoff) recentBlockToggle.delete(h)
  }
}
function recentBlockToggleState(hash) {
  const e = recentBlockToggle.get(hash)
  if (!e) return null
  if (Date.now() - e.at > BLOCK_TOGGLE_GRACE_MS) {
    recentBlockToggle.delete(hash)
    return null
  }
  return e.state
}

export { markBlockToggle, recentBlockToggleState }
