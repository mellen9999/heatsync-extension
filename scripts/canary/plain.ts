/**
 * Words that came from a page (a class name, an error a page made) are data, never log syntax.
 * A runner reads `::name::` at the start of a log line as a command, and the job summary is
 * markdown. So page-made text goes out on ONE line, with no control character, no angle bracket
 * or backtick, cut to a length, and inside a sentence that starts with our own words.
 */
export function plain(s: unknown, max = 200): string {
  const t = String(s ?? '')
    // controls, line and paragraph separators, bidi marks, zero-width: each is one space
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ')
    .replace(/[<>`]/g, "'")
    // a runner reads `::name::` as a command; with the colons apart nothing in here can be one
    .replace(/::+/g, ': :')
    .replace(/\s+/g, ' ')
    .trim()
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`
}
