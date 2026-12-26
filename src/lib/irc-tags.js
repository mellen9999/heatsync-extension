// Two twitch IRC tag readers the chat panel and the service worker's reader both need.

// IRCv3 tag-value unescape: \s→space, \:→";", \\→"\", \r→CR, \n→LF.
// Tag values are backslash-escaped, NOT percent-encoded — decodeURIComponent
// throws URIError on any bare '%' (e.g. "im 100% sure") and silently corrupts
// valid-looking sequences like '%20'.
function ircTagUnescape(v) {
  if (!v || v.indexOf('\\') === -1) return v
  let out = ''
  for (let i = 0; i < v.length; i++) {
    const c = v[i]
    if (c !== '\\') {
      out += c
      continue
    }
    const n = v[++i]
    if (n === 's') out += ' '
    else if (n === ':') out += ';'
    else if (n === '\\') out += '\\'
    else if (n === 'r') out += '\r'
    else if (n === 'n') out += '\n'
    else if (n !== undefined) out += n
  }
  return out
}

// Parse the IRC `emotes=` tag (emoteId:start-end,start-end/...) into a
// { name: cdnUrl } map keyed off positions in the message text. Shared by
// PRIVMSG and USERNOTICE — the latter's user-typed portion (e.g. a watchstreak
// share message) carries the same tag and follower/sub emotes only render
// when this map is populated.
function parseTwitchEmotesTag(emotesTag, text) {
  if (!emotesTag) return null
  // Twitch emote positions count UNICODE CODE POINTS; String#slice counts
  // UTF-16 code units. Any astral char (emoji) before an emote shifts the
  // boundaries and slices a garbage name. Fast path: no surrogates → the two
  // index spaces coincide, keep the zero-alloc slice. Otherwise split once
  // into code points and slice that.
  const cps = /[\uD800-\uDFFF]/.test(text) ? Array.from(text) : null
  const out = {}
  for (const part of emotesTag.split('/')) {
    const [emoteId, posStr] = part.split(':')
    if (!emoteId || !posStr) continue
    const firstPos = posStr.split(',')[0]
    const [start, end] = firstPos.split('-').map(Number)
    if (Number.isNaN(start) || Number.isNaN(end)) continue
    const name = cps ? cps.slice(start, end + 1).join('') : text.slice(start, end + 1)
    if (name && !out[name]) {
      out[name] = `https://static-cdn.jtvnw.net/emoticons/v2/${emoteId}/default/dark/2.0`
    }
  }
  return Object.keys(out).length > 0 ? out : null
}

export { ircTagUnescape, parseTwitchEmotesTag }
