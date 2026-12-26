/** A busy room's backlog for the mock irc socket, shared by the latency benches (interaction-ext, latency-ext). */
export const WORDS = ['hello', 'chat', 'this', 'is', 'fine', 'lol', 'nice', 'play', 'gg', 'pog', 'wow', 'true']

/**
 * One PRIVMSG with a colour, a badge, a twitch-native emote on every third row and an @mention on every seventh.
 * `total` puts row `i` that many seconds before now, so a backlog reads oldest first.
 */
export function ircRow(chan: string, i: number, total: number) {
  // HS_LAT_NO_KAPPA_ROWS=1: no row draws Kappa, so a Kappa Tab is a picture nothing on the page has asked for. Under the
  // rig's routes the HTTP cache is off and every row img refetches its file, replacing the one a warm held, so a Kappa the
  // rows draw measures cold on the first Tab here and not in a real browser (rows' pictures sit in its memory and http cache)
  const kappa = process.env.HS_LAT_NO_KAPPA_ROWS ? 'cool' : 'Kappa'
  const user = `viewer${i % 120}`
  const body = `${WORDS[i % 12]} ${WORDS[(i * 7) % 12]} ${kappa} ${i % 7 === 0 ? `@viewer${(i + 1) % 120} ` : ''}${WORDS[(i * 5) % 12]}`
  const emotes = i % 3 === 0 && kappa === 'Kappa' ? `emotes=25:${WORDS[i % 12].length + 1 + WORDS[(i * 7) % 12].length + 1}-${WORDS[i % 12].length + 1 + WORDS[(i * 7) % 12].length + 5};` : ''
  return `@badge-info=;badges=subscriber/12;${emotes}display-name=${user};color=#${((i * 2654435) & 0xffffff).toString(16).padStart(6, '0')};user-id=${1000 + (i % 120)};id=msg-${chan}-${i};tmi-sent-ts=${Date.now() - (total - i) * 1000} :${user}!${user}@${user}.tmi.twitch.tv PRIVMSG ${chan} :${body}\r\n`
}

