// A reply's line says who it answers (the reply bar), so the `@name ` twitch and kick put in front of the words
// is not drawn a second time. Draw-time only: the row's text, copy, search and the ping check keep the whole body.
// Same rule as the desktop app and the terminal: only a reply; only the FIRST word; `@` + the parent's name (display
// or login, any case); a later @name stays; a line that is only the name keeps it.

/**
 * @param {string} text the line as said
 * @param {{user?: string, login?: string}|null|undefined} replyTo the line it answers
 * @returns {string} `text` without its leading `@parent `, or `text` itself
 */
function hsCutReplyMention(text, replyTo) {
  if (!replyTo || typeof text !== 'string' || text.charCodeAt(0) !== 64) return text
  const m = /^@(\S+)\s+(\S[\s\S]*)$/.exec(text)
  if (!m) return text
  const said = m[1].toLowerCase()
  const bare = (s) =>
    String(s || '')
      .replace(/^@+/, '')
      .toLowerCase()
  const user = bare(replyTo.user)
  const login = bare(replyTo.login)
  return (user && said === user) || (login && said === login) ? m[2] : text
}

/**
 * A reply's context that reached us after its line was drawn (the other transport's copy carried the reply tags the
 * first one lacked): the line takes it, its kept html is dropped and its revision moves, which is what makes the
 * render diff rebuild the row (the bar, the cut `@parent `, the red). A line that has a parent already keeps it.
 * @param {any} m the line as the ring holds it
 * @param {{user?: string}|null|undefined} replyTo
 * @returns {boolean} the line took it
 */
function hsAdoptReplyTo(m, replyTo) {
  if (!m || m.replyTo?.user || !replyTo?.user) return false
  m.replyTo = replyTo
  m._renderedHtml = null
  m._rev = (m._rev | 0) + 1
  return true
}
