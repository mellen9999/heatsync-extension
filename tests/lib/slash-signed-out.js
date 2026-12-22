/**
 * Which slash commands run with no heatsync account, and what the site's /commands page may say about it.
 *
 * Pure data, no imports: the composer reads it before the registry is in (slash-commands.js) and the server
 * renders /commands from it (server/lib/commands-render.ts). The registry (slash-registry.js) is the extension's
 * file byte for byte, and in the extension these commands do need a heatsync login, so the site's own truth lives
 * here. tests/unit/slash-device-lines.test.ts holds every list against the registry and the handlers.
 *
 * @module chat/slash-signed-out
 */

/** A post to the feed: it needs no account, signed out it goes out as Anonymous. (/op and /re, aliases resolve before this.) */
export const FEED_POST_COMMANDS = new Set(['op', 're'])

/**
 * The commands that only touch this browser (slash-local-actions.js): signed out they run here, so a
 * composer that otherwise waits for a login lets them through. A set, not the registry: the composer
 * decides before the registry chunk is in.
 */
export const DEVICE_COMMANDS = new Set(['mute', 'unmute', 'hide', 'unhide', 'tab', 'set'])

/**
 * The commands that need no account and are not only this browser's: they run signed out too (a follow, a note
 * and a block are kept on this device, /user and /status read what anyone can). Everything else that acts as an
 * account (/dm /w /r /color) waits for a login like a chat line does.
 */
export const SIGNED_OUT_COMMANDS = new Set(['help', 'lclear', 'user', 'status', 'follow', 'unfollow', 'note', 'delnote', 'block'])

/**
 * What a command needs on heatsync.org: the registry's word, except that a command which runs signed out here
 * needs nothing. Every other word (twitch, mod, broadcaster) holds on the site as in the extension.
 * @param {{cmd: string, needs: string}} c a registry row
 */
export function webNeeds(c) {
  if (c.needs !== 'login') return c.needs
  return FEED_POST_COMMANDS.has(c.cmd) || DEVICE_COMMANDS.has(c.cmd) || SIGNED_OUT_COMMANDS.has(c.cmd) ? 'none' : c.needs
}
