// A stream event the chat shows turns the channel's tab yellow until it is viewed, like the site's
// streamEventTabHighlight (client/socket-handlers/StreamSocketHandler.js highlightTab): game switch,
// went live, offline, raid, hype start, shoutout, the server's poll and prediction rows. One switch (the same key) turns every such light off.
// The class is cleared where a tab is viewed (main-tabs.js), painted yellow in 02-tab-bar.css.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES).

const TAB_LIGHT_EVENTS = new Set([
  'stream:update',
  'stream:online',
  'stream:offline',
  'stream:raid',
  'stream:raid-in',
  'stream:hype-start',
  'stream:shoutout',
  'stream:poll',
  'stream:prediction',
])

/** does this event type light a tab (the ones the site lights; a sub, a redeem do not) */
function streamEventLightsTab(eventType) {
  return TAB_LIGHT_EVENTS.has(eventType)
}

/** light one tab on the bar (null: the channel has no tab); the setting off lights nothing */
function litStreamTab(tab) {
  if (streamEventTabHighlight && tab) tab.classList.add('has-stream-event')
}

// A `stream:update` is not always a game change: it carries every title edit (same game both sides), and
// the server sends the game with NO previous one whenever the worker that took the edit had never seen the
// channel. Lighting the tab or saying "switched to X" on those cried wolf. So the page keeps the last game it
// was told per channel (per platform leg: youtube has none, kick and twitch each have their own) and judges
// every update against that, falling back on the server's previous game when it knows nothing yet.
const lastStreamGame = new Map() // 'platform/channel' -> the game last announced
const LAST_STREAM_GAME_MAX = 500

/**
 * Learn a channel's game from the live-status poll, never over one a frame already told: a later update whose
 * server-side previous game is empty is then judged against this one (a switch), not called a first game.
 */
function seedStreamGame(platform, channel, game) {
  const key = `${platform || ''}/${String(channel || '').toLowerCase()}`
  if (!game || lastStreamGame.has(key)) return
  lastStreamGame.set(key, game)
  if (lastStreamGame.size > LAST_STREAM_GAME_MAX) lastStreamGame.delete(lastStreamGame.keys().next().value)
}

/**
 * Feed one stream event and learn what it did to the game.
 * 'switch': the game moved from a known one (light the tab, say so). 'same': nothing moved (a title edit, a
 * repeat, a replay, a youtube retitle). 'first': a game with no known one before it (a go-live's starting
 * game, the first category after a kick go-live, the first update after a page load): no change to announce.
 * A go-live seeds the game (or clears it when it names none); going offline forgets it.
 * @param {{ eventType?: string, platform?: string, channel?: string, game?: string, prevGame?: string }} msg
 * @returns {'switch'|'same'|'first'}
 */
function noteStreamGame(msg) {
  const type = msg.eventType
  if (type !== 'stream:update' && type !== 'stream:online' && type !== 'stream:offline') return 'same'
  const key = `${msg.platform || ''}/${String(msg.channel || '').toLowerCase()}`
  const game = msg.game || ''
  if (type === 'stream:offline') {
    lastStreamGame.delete(key)
    return 'same'
  }
  // an update that names no game (a youtube retitle, a kick edit with no category) moved nothing
  if (type === 'stream:update' && !game) return 'same'
  const known = lastStreamGame.get(key) || (type === 'stream:update' ? msg.prevGame || '' : '')
  lastStreamGame.delete(key)
  if (game) {
    lastStreamGame.set(key, game)
    if (lastStreamGame.size > LAST_STREAM_GAME_MAX) lastStreamGame.delete(lastStreamGame.keys().next().value)
  }
  if (type !== 'stream:update') return 'same'
  if (!known) return 'first'
  return known === game ? 'same' : 'switch'
}
