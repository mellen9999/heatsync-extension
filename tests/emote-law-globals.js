// The emote law and its overlay adapter, as the globals the multichat bundle gives emotes.js:
// `hsEmoteLaw` (shared/emote-law.ts bundled by scripts/lib/emote-law-bundle.mjs) and the free
// functions of src/multichat/emote-law-read.js and emote-rooms.js. Preloaded for every test (bunfig.toml), so a test
// that imports emotes.js runs the shipped code.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { emoteLawSource, LAW_GLOBAL } from '../scripts/lib/emote-law-bundle.mjs'
import { FAV_LRU_GLOBAL, favLruSource } from '../scripts/lib/fav-lru-bundle.mjs'
import { FOLLOW_EVT_GLOBAL, followEventFiltersSource } from '../scripts/lib/follow-event-filters-bundle.mjs'
import { scopeSiteModule } from '../scripts/lib/scope-site-module.mjs'
import { LEGS_GLOBAL, tabLegsSource } from '../scripts/lib/tab-legs-bundle.mjs'
import { USER_CMDS_GLOBAL, userCommandsSource } from '../scripts/lib/user-commands-bundle.mjs'
import { USER_REGEX_GLOBAL, userRegexSource } from '../scripts/lib/user-regex-bundle.mjs'

const ROOT = join(import.meta.dir, '..')
// a chip whose picture is still downloading stands in by name (src/lib/picture-ready.js, the site's copy): the global emotes.js and
// input.js draw their chips through, as the bundle has it
globalThis.hsPictureReady = new Function(
  `${scopeSiteModule(readFileSync(join(import.meta.dir, '..', 'src', 'lib', 'picture-ready.js'), 'utf8'), 'hsPictureReady')}\nreturn hsPictureReady`,
)()
const READ = readFileSync(join(ROOT, 'src', 'multichat', 'emote-law-read.js'), 'utf8')

// the channels a tab holds (shared/tab-legs.ts), the global tab-legs.js and layout-link.js read
globalThis[LEGS_GLOBAL] = new Function(`${tabLegsSource(ROOT)}\nreturn ${LEGS_GLOBAL}`)()
// your own slash commands (shared/user-commands.ts), the global user-commands.js reads
globalThis[USER_CMDS_GLOBAL] = new Function(`${userCommandsSource(ROOT)}\nreturn ${USER_CMDS_GLOBAL}`)()
// the favorites rule (shared/emote-fav-lru.ts), the global emote-favorites.js reads
globalThis[FAV_LRU_GLOBAL] = new Function(`${favLruSource(ROOT)}\nreturn ${FAV_LRU_GLOBAL}`)()
// a person's own patterns (shared/user-regex.ts), the global live-search.js and mention-rules.js read and the rules engine is handed
globalThis[USER_REGEX_GLOBAL] = new Function(`${userRegexSource(ROOT)}\nreturn ${USER_REGEX_GLOBAL}`)()
// which followed channels show their event lines (shared/follow-event-filters.ts), the global follow-events.js reads
globalThis[FOLLOW_EVT_GLOBAL] = new Function(`${followEventFiltersSource(ROOT)}\nreturn ${FOLLOW_EVT_GLOBAL}`)()

globalThis[LAW_GLOBAL] = new Function(`${emoteLawSource(ROOT)}\nreturn ${LAW_GLOBAL}`)()
const { lawReadCtx, lawReadWord, hsMsgRefsMap, lawScopeOf, lawScopedHit, lawNoteTier } = new Function(
  LAW_GLOBAL,
  `${READ}\nreturn { lawReadCtx, lawReadWord, hsMsgRefsMap, lawScopeOf, lawScopedHit, lawNoteTier }`,
)(globalThis[LAW_GLOBAL])
const ROOMS = readFileSync(join(ROOT, 'src', 'multichat', 'emote-rooms.js'), 'utf8')
const rooms = new Function(
  `${ROOMS}\nreturn { channelLeg, channelRoomNames, channelLegHeld, channelLegPut, channelScanPut }`,
)()
// `_acPicKey` (input.js: a picture across size, format and host) is what emote-law-send.js stamps as
// the law's `pic`; a harness that carves that file gets it here as a global, as the bundle has it
const INPUT = readFileSync(join(ROOT, 'src', 'multichat', 'input.js'), 'utf8')
const PIC = INPUT.slice(INPUT.indexOf('const _AC_PIC_RE ='), INPUT.indexOf('let _acRemoteToken'))
const { _acPicKey } = new Function(`${PIC}\nreturn { _acPicKey }`)()
// big emote-only lines: the row's read of a line and the rung it draws at (emote-big.js)
const BIG = readFileSync(join(ROOT, 'src', 'multichat', 'emote-big.js'), 'utf8')
const big = new Function(
  LAW_GLOBAL,
  'getSetting',
  `${BIG}\nreturn { hsReadEmoji, hsBigLine, hsBigRung, hsBigBoxW, hsBigRowOk, hsMarkBigRow }`,
)(globalThis[LAW_GLOBAL], (k) => globalThis.getSetting?.(k))
// a tab's extra channels (tab-legs.js): a harness that carves a function out of the bundle (sendMessage, the social.js
// feed ids) gets the file's own helpers as globals, as the bundle has them. The ones that read the page (config, irc)
// only do so when called.
const LEGS = readFileSync(join(ROOT, 'src', 'multichat', 'tab-legs.js'), 'utf8')
const LEG_NAMES = [...LEGS.matchAll(/^(?:async )?function (\w+)|^const (yt\w+|tab\w+) =/gm)].map((m) => m[1] || m[2])
const tabLegsApi = new Function('hsTabLegs', `${LEGS}\nreturn { ${LEG_NAMES.join(', ')} }`)(globalThis.hsTabLegs)
Object.assign(globalThis, {
  ...tabLegsApi,
  lawReadCtx,
  lawReadWord,
  hsMsgRefsMap,
  lawScopeOf,
  lawScopedHit,
  lawNoteTier,
  _acPicKey,
  ...rooms,
  ...big,
})
