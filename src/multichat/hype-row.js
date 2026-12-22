// A hype train is ONE row in a room: the start line, rewritten in place as the server's progress comes in
// (level and percent), not a new line per tick. The row is found again through this map; a room with no row of
// its own on screen (joined mid-train, the line aged out of its buffer) gets a fresh one from the caller.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES).

const hypeRows = new Map() // channel -> the stream-event row that is the train's line
const HYPE_ROWS_MAX = 200
const HYPE_SCAN = 400 // how far back a buffer is looked at for the row: the train's line is recent

function noteHypeRow(channel, row) {
  hypeRows.delete(channel)
  hypeRows.set(channel, row)
  if (hypeRows.size > HYPE_ROWS_MAX) hypeRows.delete(hypeRows.keys().next().value)
}

function dropHypeRow(channel) {
  hypeRows.delete(channel)
}

/**
 * Re-word the train's row where it sits. `buffers` are the rings the row may be in.
 * false = no such row is there (never drawn, or it left the buffer): the caller draws a fresh one.
 * The row's `_rev` moves, which is what makes the render diff rebuild just that one line (hsRev).
 */
function rewriteHypeRow(channel, text, buffers) {
  const row = hypeRows.get(channel)
  if (!row || !buffers.some((b) => b?.tail?.(HYPE_SCAN).includes(row))) return false
  row.text = text
  row._rev = (row._rev | 0) + 1
  return true
}
