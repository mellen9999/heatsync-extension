// A stream event the chat shows turns the channel's tab yellow until it is viewed, like the site's
// streamEventTabHighlight (client/socket-handlers/StreamSocketHandler.js highlightTab): game switch,
// went live, offline, raid, hype start. One switch (the same key) turns every such light off.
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
])

/** does this event type light a tab (the ones the site lights; a sub, a redeem, a poll do not) */
function streamEventLightsTab(eventType) {
  return TAB_LIGHT_EVENTS.has(eventType)
}

/** light one tab on the bar (null: the channel has no tab); the setting off lights nothing */
function litStreamTab(tab) {
  if (streamEventTabHighlight && tab) tab.classList.add('has-stream-event')
}
