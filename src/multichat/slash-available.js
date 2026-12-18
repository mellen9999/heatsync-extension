/**
 * Which slash commands a tab's platforms can run. Its own file so the dropdown can ask it without loading the
 * whole registry (chat/slash-registry.js loads on the first slash).
 * @module chat/slash-available
 */

// twitch commands that follow the account, not the tab's room: a whisper, your name colour, a reply to a whisper
const ACCOUNT_BOUND = new Set(['w', 'r', 'color'])

/**
 * Can this command do anything on a tab that reaches `platforms` (a Set of
 * 'twitch' | 'kick' | 'youtube' — every leg of the tab — or null when the tab is not known)? A tab with
 * legs on more than one platform lists a command when ANY leg can run it. Only the room-bound
 * commands are judged: `needs` twitch/mod/broadcaster plus a `does` naming twitch and/or kick.
 * Heatsync-side, local and account-bound (whisper, colour) commands always apply.
 */
export function slashAvailableOn(c, platforms) {
  if (!platforms) return true
  if (c.needs !== 'twitch' && c.needs !== 'mod' && c.needs !== 'broadcaster') return true
  if (ACCOUNT_BOUND.has(c.cmd)) return true
  const bound = String(c.does).split('+')
  return bound.some((p) => platforms.has(p))
}
