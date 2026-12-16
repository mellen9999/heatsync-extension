/**
 * The marks that close every direction override, embedding and isolate `s` leaves open, in the order they
 * must close ('' for a balanced or plain string). A stranger's name or words with one left open reorder
 * everything after them in the row (the colon, the words); these after them end it where their text ends.
 * Honest right-to-left text is left as it was: nothing is isolated, so the row keeps its own direction.
 * @param {unknown} s - raw text, not escaped
 * @returns {string}
 */
function bidiClosers(s) {
  const open = []
  for (const c of typeof s === 'string' ? s : '') {
    if ('\u202a\u202b\u202d\u202e'.includes(c)) open.push('\u202c')
    else if (c > '\u2065' && c < '\u2069') open.push('\u2069')
    else if (c === '\u202c') open[open.length - 1] === c && open.pop()
    else if (c === '\u2069') {
      // closes the nearest isolate and everything opened inside it
      const i = open.lastIndexOf(c)
      if (i >= 0) open.length = i
    }
  }
  return open.reverse().join('')
}

/** The text with the marks that close what it leaves open after it. */
const bidiClosed = (s) => `${s}${bidiClosers(s)}`

export { bidiClosed, bidiClosers }
