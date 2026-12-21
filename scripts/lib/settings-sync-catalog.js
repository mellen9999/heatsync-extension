// The synced-settings catalog as data: what every other app must know about which settings follow the
// account. Built from the registry (src/lib/settings-schema.js) and the key lists (src/lib/utils.js), so it
// can never be a second opinion: shared/settings-sync.vectors.json is this, written to a file, and
// tests/settings-sync-vectors.test.js fails when the two differ. Regenerate with
//   bun scripts/dump-settings-sync-vectors.js shared/settings-sync.vectors.json
// then copy the file over the site's shared/ copy and append its sha256 to the site's .history ledger.
import { SETTINGS } from '../../src/lib/settings-schema.js'
import { DEVICE_LOCAL_KEYS, LARGE_KEY_SYNC_MAX, RETIRED_UI_KEYS, UI_SYNC_BLOCKLIST } from '../../src/lib/utils.js'

const byKey = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

function entry(d) {
  const e = { type: d.type, scope: d.scope, default: d.default }
  if (d.type === 'enum' || d.type === 'multiselect' || d.type === 'boolmap') e.options = d.options.map((o) => o.value)
  if (d.type === 'range') {
    e.min = d.options.min
    e.max = d.options.max
  }
  if (d.maxLen !== undefined) e.maxLen = d.maxLen
  return e
}

// The settings the site's server carries between the two stores (server/lib/settings-bridge.ts PAIRS), as
// [extension key, site key]. The site's own test holds this list to the bridge and to the site's registry, so
// a rename or a new pair on either side turns a test red in the other repo.
const BRIDGED = [
  ['bigEmoteLinesOptIn', 'bigEmoteLinesOptIn'],
  ['caseInsensitiveEmotes', 'caseInsensitiveEmotes'],
  ['chatFilterRules', 'chatFilterRules'],
  ['colonListOrder', 'colonListOrder'],
  ['firstChatterGlow', 'firstChatterGlow'],
  ['flame', 'flame'],
  ['heatBars', 'heatBars'],
  ['hiddenPaintUsers', 'hiddenPaintUsers'],
  ['hideBots', 'hideBots'],
  ['hideCommands', 'hideCommands'],
  ['hideDuplicates', 'hideDuplicates'],
  ['holidayEmotesFirst', 'holidayEmotesFirst'],
  ['hoverReply', 'hoverReply'],
  ['linksEnabled', 'clickableLinks'],
  ['mentionSound', 'mentionSound'],
  ['mentionSoundName', 'mentionSoundName'],
  ['mentionSoundVolume', 'mentionSoundVolume'],
  ['mentionSoundWhen', 'mentionSoundWhen'],
  ['mentionTitleFlash', 'mentionTitleFlash'],
  ['messageDensity', 'messageDensity'],
  ['modBanReasons', 'banReasons'],
  ['modConfirmBan', 'confirmBan'],
  ['renderInventoryEmotes', 'renderInventoryEmotes'],
  ['sevenTvPaints', 'sevenTvPaints'],
  ['showPlatformBadges', 'platformBadges'],
  ['streamEventTabHighlight', 'streamEventTabHighlight'],
  ['subFlair', 'subFlair'],
  ['personalEmotes', 'personalEmotes'],
  ['pickerRoomOnly', 'pickerRoomOnly'],
  ['suggestInventoryEmotes', 'suggestInventoryEmotes'],
  ['tabCounter', 'tabCounter'],
  ['tabOpensEmoteList', 'tabOpensEmoteList'],
  ['textBadges', 'textBadges'],
  ['theme', 'theme'],
  ['thirdPartyBadges', 'thirdPartyBadges'],
  ['timestampFormat', 'timestampFormat'],
  ['timestamps', 'chatTimestamps'],
  ['viMode', 'viMode'],
  ['whisperToast', 'whisperToast'],
  ['wysiwygEnabled', 'emoteWysiwyg'],
  ['zebra', 'alternatingLines'],
]
// The switch maps the site keeps one key per switch of (server/lib/settings-bridge.ts MAP_PAIRS): the extension's key, and for each
// switch of the map the site's own key. A switch with no site key (hermesEvents pred and poll) stays
// in the extension's map and is never carried.
const BRIDGED_MAPS = [
  {
    ext: 'hermesEvents',
    flags: {
      online: 'onlineEvents',
      offline: 'offlineEvents',
      gameSwitch: 'gameSwitchEvents',
      raid: 'raidEvents',
      hype: 'hypeEvents',
      sub: 'subGiftEvents',
      redeem: 'redeemEvents',
      ytSuperchat: 'ytSuperchatEvents',
      ytSupersticker: 'ytSuperstickerEvents',
      ytMembership: 'ytMembershipEvents',
      ytMilestone: 'ytMilestoneEvents',
      ytGiftMemberships: 'ytGiftEvents',
    },
  },
  {
    ext: 'inlineNotifs',
    flags: {
      op: 'inlineNotifOp',
      mop: 'inlineNotifMop',
      re: 'inlineNotifRe',
      dm: 'inlineNotifDm',
      moment: 'inlineNotifMoment',
    },
  },
]
// values the wire carries for the types whose options are not a short list
const WIRE_SAMPLES = {
  chatFilterRules: ['[]', '[{"match":"x"}]'],
  mentionSoundName: ['', 'my ping.mp3'],
  mentionSoundVolume: [0, 0.35, 1],
  modBanReasons: ['', 'spam\nads\nraid'],
  hiddenPaintUsers: [[], ['a', 'b']],
  theme: ['heatsync', 'gruvbox', 'hs1:000000.ffffff.ff0000.00ff00.ffff00.8888ff.ff00ff.00ffff'],
}
const SAME_KEY_OTHER_SHAPE =
  'same key on the site with another type or default (or kept per device there); the bridge does not carry it, so it must never be added without making both sides one shape first'
// A synced key the bridge does not carry must say why; one that is in neither place fails the dump.
const EXT_ONLY = {
  [SAME_KEY_OTHER_SHAPE]: [
    'animateEmotes',
    'customFontName',
    'fontFamily',
    'fontSize',
    'hiddenTabs',
    'showNamePaints',
  ],
  'a layout choice is per place: the extension sits inside another site\'s page and the website is its own page, so where chat sits, which side the tab bar is on and whether an empty input hides are chosen for each place (the website keeps chatTilePosition, chatTabbarSide and chatTileAutoHideInput per browser)': [
    'autoHideEmpty',
    'chatPosition',
    'tabPosition',
  ],
  'the website has a different thing under a near name, per browser there: a url tooltip (linkTooltips) is not the extension\'s link card, and 19 per-service embed switches (embedsEnabled) are not one master switch': [
    'linkPreviewsEnabled',
    'mediaEmbedsEnabled',
  ],
  'the website folds it into showNamePaints (full, static, off): the same idea in another shape': ['animatePaints'],
  "the extension's own overlay, tab, video, host-page and follow state; the website has no such setting": [
    'activeTab',
    'anonChat',
    'avatars',
    'channelVolumeDefault',
    'channelVolumeMemory',
    'chatPositionPrevious',
    'crossFollowKick',
    'crossFollowTwitch',
    'hs_show_pronouns',
    'liveChannel',
    'scrollWheelVolume',
    'startChatHidden',
    'subsystems',
    'ytChatOnNonLive',
    'ytShowSuggestions',
  ],
}
// The site's synced keys with no extension twin, with why. The site's test holds this to its registry.
const SITE_ONLY = {
  [SAME_KEY_OTHER_SHAPE]: ['hiddenTabs', 'showNamePaints'],
  'the extension keeps the same idea per browser under another key (hs_dim_timeouts, hs_emote_size, hs_emoji_size) and its page scripts read the two sizes straight from the device, so there is no account value on that side to follow': [
    'dimTimeouts',
    'emojiScale',
    'emoteScale',
  ],
  "the website's own pages, nav and live-grid state": ['liveGridSort', 'navTabOrder', 'navTabsHidden'],
  "the per-tab platform strip: the website keeps it on the account under its own tab ids, the extension keeps its own per browser under its own (the server refuses it from the extension, deviceLocal); the two sets of ids never match, so it is not shared": [
    'platformFilters',
  ],
  'the extension syncs emote favorites over its own channel (emote_favorites), not through ui_state': ['emoteFavorites'],
  'account privacy switches the server holds; the extension reads them from the account into copies kept on the device (hs_*) and never syncs one of its own': [
    'delist_channel_logs',
    'hide_chat_logs',
    'hide_chatter_stats',
    'ownNameAlerts',
    'public_cross_platform',
  ],
  'follow event filters the server applies before a line is sent (shared/follow-event-filters.ts): which followed channels and games show lines; every client obeys without reading them': [
    'followEventChannels',
    'followEventGames',
  ],
}

function wireSamples(key, e) {
  if (e.type === 'bool') return [true, false]
  if (e.type === 'enum') return [...e.options]
  const s = WIRE_SAMPLES[key]
  if (!s) throw new Error(`bridged key ${key} (${e.type}) has no wire samples: add them to WIRE_SAMPLES`)
  return s
}

function bridgedCatalog(synced) {
  return BRIDGED.map(([ext, site]) => {
    if (!synced[ext]) throw new Error(`bridged key ${ext} is not a synced key`)
    return { ext, site, samples: wireSamples(ext, synced[ext]) }
  })
}

function bridgedMapsCatalog(synced) {
  for (const m of BRIDGED_MAPS) {
    const e = synced[m.ext]
    if (!e || e.type !== 'boolmap') throw new Error(`bridged map ${m.ext} is not a synced boolmap`)
    const bad = Object.keys(m.flags).filter((f) => !e.options.includes(f))
    if (bad.length) throw new Error(`bridged map ${m.ext} names switches it does not have: ${bad.join(', ')}`)
  }
  return BRIDGED_MAPS
}

function extOnlyCatalog(synced) {
  const bridged = new Set([...BRIDGED.map((p) => p[0]), ...BRIDGED_MAPS.map((m) => m.ext)])
  const listed = Object.values(EXT_ONLY).flat()
  const missing = Object.keys(synced).filter((k) => !bridged.has(k) && !listed.includes(k))
  if (missing.length) throw new Error(`synced keys the bridge does not carry need a reason in EXT_ONLY: ${missing.join(', ')}`)
  const stale = listed.filter((k) => !synced[k] || bridged.has(k))
  if (stale.length) throw new Error(`EXT_ONLY names keys that are bridged or not synced: ${stale.join(', ')}`)
  return EXT_ONLY
}

export function syncCatalog() {
  const synced = {}
  for (const d of [...SETTINGS].filter((d) => d.scope !== 'local').sort((a, b) => byKey(a.key, b.key))) {
    synced[d.key] = entry(d)
  }
  return {
    synced,
    local: SETTINGS.filter((d) => d.scope === 'local').map((d) => d.key).sort(byKey),
    retired: [...RETIRED_UI_KEYS].sort(byKey),
    deviceLocal: [...DEVICE_LOCAL_KEYS].sort(byKey),
    largeKeys: [...UI_SYNC_BLOCKLIST].filter((k) => !DEVICE_LOCAL_KEYS.has(k)).sort(byKey),
    largeKeyMax: LARGE_KEY_SYNC_MAX,
    bridged: bridgedCatalog(synced),
    bridgedMaps: bridgedMapsCatalog(synced),
    extOnly: extOnlyCatalog(synced),
    siteOnly: SITE_ONLY,
  }
}

const ABOUT = [
  'which settings follow the heatsync account, and the shape each one takes. one file for every app.',
  'synced: every setting that rides the account, by its storage key. type, scope (sync, or local-mirror = too big for the browser sync store, still sent to the account), default, and options (enum, multiselect, boolmap: the allowed values or sub-keys), min and max (range), maxLen (text, json).',
  'local: settings that stay on one device and never ride the account (a per-device switch such as the install check-in). an app must not send or adopt one.',
  'retired: keys the ext cut. old builds and old account blobs still carry them; an app must never adopt one from the account and must not write one.',
  'deviceLocal: keys the account refuses outright (the server rejects a patch that holds one). largeKeys: keys over the browser sync quota that ride the account alone, each capped at largeKeyMax characters; a bigger value stays on the device.',
  "bridged: the settings the site's server carries between the extension's store and the site's: the extension key, the site key, and the values the wire carries for it (each must arrive as the same value, both ways). bridgedMaps: a setting that is a map of switches in the extension (which stream events draw a line) and one key per switch on the site, as the extension key and, for each switch, the site's key; a switch with no site key is not carried. extOnly and siteOnly: the synced keys the bridge does not carry, grouped by why; a key on one side only must be in one of them.",
  'an app carries a subset: each key it syncs must be in synced with the type and shape it writes, with the default it assumes, and never in local, retired or deviceLocal. a runner that meets a type it does not know must fail, never skip.',
]

export function catalogText() {
  const c = syncCatalog()
  const line = (v) => JSON.stringify(v)
  const rows = Object.entries(c.synced).map(([k, v]) => `    ${line(k)}: ${line(v)}`)
  return [
    '{',
    `  "about": [\n${ABOUT.map((a) => `    ${line(a)}`).join(',\n')}\n  ],`,
    `  "synced": {\n${rows.join(',\n')}\n  },`,
    `  "local": ${line(c.local)},`,
    `  "retired": ${line(c.retired)},`,
    `  "deviceLocal": ${line(c.deviceLocal)},`,
    `  "largeKeys": ${line(c.largeKeys)},`,
    `  "largeKeyMax": ${c.largeKeyMax},`,
    `  "bridged": [\n${c.bridged.map((b) => `    ${line(b)}`).join(',\n')}\n  ],`,
    `  "bridgedMaps": [\n${c.bridgedMaps.map((b) => `    ${line(b)}`).join(',\n')}\n  ],`,
    `  "extOnly": {\n${Object.entries(c.extOnly).map(([r, ks]) => `    ${line(r)}: ${line(ks)}`).join(',\n')}\n  },`,
    `  "siteOnly": {\n${Object.entries(c.siteOnly).map(([r, ks]) => `    ${line(r)}: ${line(ks)}`).join(',\n')}\n  }`,
    '}',
    '',
  ].join('\n')
}
