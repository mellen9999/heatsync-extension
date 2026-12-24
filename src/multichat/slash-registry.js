/**
 * Slash command registry — THE source of truth for every heatsync command.
 *
 * Before this file there were six lists: SLASH_COMMANDS and SLASH_HELP_LINES and
 * SLASH_ALIASES here, and SLASH_SUGGESTIONS + SLASH_ALIASES + HELP_LINES in the
 * site repo. They drifted, and the site's copy ended up advertising thirteen
 * commands that Twitch stopped parsing in Feb 2023 — typing /ban on heatsync.org
 * posted the literal text "/ban <name>" into chat. Autocomplete, /help, the
 * public /commands page and the alias map are now all projections of this array,
 * so that class of lie cannot come back.
 *
 * Written as ESM: build.js `stripExports` rewrites `export const` to `const`, so
 * this lands in the extension bundle as a plain top-level const (same mechanism
 * palette.js and send-targets.js already use) while the site repo imports it
 * normally. It MUST be listed in MULTICHAT_MODULES before input.js.
 *
 * Fields:
 *   cmd    canonical name, no slash
 *   args   literal usage; '' when it takes none
 *   desc   plain description — NO metadata in the prose; that is what the
 *          other fields are for
 *   on     'ext' | 'web' | 'both' — which composer actually implements it.
 *          The two surfaces are genuinely not at parity; a list that pretends
 *          otherwise is wrong on one of them.
 *   needs  single strictest requirement: 'none' | 'login' | 'twitch' | 'mod' |
 *          'broadcaster'. Deliberately scalar — a set turns this into a matrix.
 *   does   where the effect lands: 'local' (never leaves the browser) |
 *          'heatsync' | 'twitch' | 'kick' | 'twitch+kick' | 'passthrough'
 *          (the platform parses it, we only format the wire)
 *   doesWeb optional: where the effect lands from heatsync.org when that is narrower than `does`
 *          (the extension sets chat modes on kick; the site's server has no kick route for them)
 *   descWeb optional: the line on heatsync.org when it differs (the extension's /follow also follows on twitch and kick
 *          where the browser is logged in; the site's follows on heatsync only)
 *   alias  optional shorthands; the alias map is derived from these
 *   warn   optional: 'bits' (spends the user's real money) | 'destructive'
 *   hidden optional: implemented but never advertised, so the coverage test can
 *          be total instead of carrying an allowlist
 */

export const SLASH_REGISTRY = [
  // ── everyday ──────────────────────────────────────────────────────────────
  {
    cmd: 'op',
    args: '<text>',
    desc: 'post a thread to your heatsync feed',
    on: 'both',
    needs: 'login',
    does: 'heatsync',
    alias: ['post'],
  },
  {
    cmd: 're',
    args: '<text>',
    desc: 'reply to the last feed post shown in chat',
    on: 'both',
    needs: 'login',
    does: 'heatsync',
    alias: ['reply', 'opr'],
  },
  {
    cmd: 'dm',
    args: '<user> [msg]',
    desc: 'send a heatsync DM; no message opens the conversation',
    on: 'both',
    needs: 'login',
    does: 'heatsync',
  },
  {
    cmd: 'w',
    args: '<user> [msg]',
    desc: 'send a twitch whisper',
    on: 'both',
    needs: 'twitch',
    does: 'twitch',
    alias: ['whisper'],
  },
  {
    cmd: 'color',
    args: '<name|#hex>',
    desc: 'set your twitch chat color (a name like orangered, or #hex with turbo)',
    on: 'both',
    needs: 'twitch',
    does: 'twitch',
  },
  {
    cmd: 'r',
    args: '<msg>',
    desc: 'reply to the last whisper you received',
    on: 'both',
    needs: 'twitch',
    does: 'twitch',
  },
  {
    cmd: 'user',
    args: '<name>',
    desc: 'open a profile card with recent logs',
    on: 'both',
    needs: 'none',
    does: 'heatsync',
    alias: ['u'],
  },
  {
    cmd: 'follow',
    args: '<user>',
    desc: 'follow on heatsync, mirrored to twitch and kick',
    descWeb: 'follow on heatsync',
    on: 'both',
    needs: 'login',
    does: 'heatsync',
  },
  {
    cmd: 'unfollow',
    args: '<user>',
    desc: 'unfollow on heatsync, mirrored to twitch and kick',
    descWeb: 'unfollow on heatsync',
    on: 'both',
    needs: 'login',
    does: 'heatsync',
  },
  { cmd: 'me', args: '<action>', desc: 'send an action message', on: 'both', needs: 'none', does: 'twitch+kick' },
  { cmd: 'shrug', args: '[text]', desc: 'append ¯\\_(ツ)_/¯', on: 'both', needs: 'none', does: 'local' },
  { cmd: 'tableflip', args: '[text]', desc: 'append (╯°□°)╯︵ ┻━┻', on: 'both', needs: 'none', does: 'local' },
  { cmd: 'unflip', args: '[text]', desc: 'append ┬─┬ノ( ゜-゜ノ)', on: 'both', needs: 'none', does: 'local' },
  { cmd: 'help', args: '', desc: 'list commands', on: 'both', needs: 'none', does: 'local', alias: ['?'] },

  // ── this window only — nothing leaves the browser ─────────────────────────
  {
    cmd: 'lclear',
    args: '',
    desc: 'clear the current tab for you only',
    on: 'both',
    needs: 'none',
    does: 'local',
    alias: ['lc'],
  },
  {
    cmd: 'mute',
    args: '<user> [10m|2h|3d|perm]',
    desc: 'mute someone, a day unless you give a length, on all their linked accounts',
    on: 'both',
    needs: 'none',
    does: 'local',
  },
  { cmd: 'unmute', args: '<user>', desc: 'clear a mute', on: 'both', needs: 'none', does: 'local' },
  { cmd: 'block', args: '<user>', desc: 'toggle a block', on: 'both', needs: 'login', does: 'heatsync' },
  { cmd: 'blocks', args: '', desc: 'open the list of people you blocked', on: 'ext', needs: 'none', does: 'local' },
  {
    cmd: 'hide',
    args: '<user>',
    desc: 'hide someone in this tab only, until reload',
    on: 'both',
    needs: 'none',
    does: 'local',
  },
  { cmd: 'unhide', args: '<user>', desc: 'undo a hide', on: 'both', needs: 'none', does: 'local' },
  {
    cmd: 'note',
    args: '<user> <text>',
    desc: 'save a private note on someone',
    on: 'both',
    needs: 'login',
    does: 'heatsync',
  },
  { cmd: 'delnote', args: '<user>', desc: 'remove your note', on: 'both', needs: 'login', does: 'heatsync' },
  {
    cmd: 'set',
    args: '<setting> <value>',
    desc: 'change a setting, e.g. /set zebra off',
    on: 'both',
    needs: 'none',
    does: 'local',
  },
  {
    cmd: 'tab',
    args: '<name>',
    desc: 'switch tab: a channel, or a named tab like live or mentions',
    on: 'both',
    needs: 'none',
    does: 'local',
  },
  {
    cmd: 'join',
    args: '<channel>',
    desc: 'open a channel (kick:name for kick)',
    on: 'ext',
    needs: 'none',
    does: 'local',
    alias: ['j'],
  },
  {
    cmd: 'part',
    args: '[channel]',
    desc: 'close this tab, or the one you name',
    on: 'ext',
    needs: 'none',
    does: 'local',
    alias: ['leave', 'close'],
  },
  { cmd: 'feed', args: '', desc: 'open the feed tab', on: 'ext', needs: 'none', does: 'local' },
  { cmd: 'whispers', args: '', desc: 'open the whispers tab', on: 'ext', needs: 'none', does: 'local' },
  { cmd: 'mentions', args: '', desc: 'open the mentions tab', on: 'ext', needs: 'none', does: 'local' },
  { cmd: 'saved', args: '', desc: 'list the posts you saved', on: 'ext', needs: 'none', does: 'local' },
  {
    cmd: 'trending',
    args: '',
    desc: 'the people with the most heat on heatsync',
    on: 'ext',
    needs: 'none',
    does: 'local',
  },
  {
    cmd: 'sharelayout',
    args: '',
    desc: 'copy a heatsync.org/m link to your tab lineup',
    on: 'ext',
    needs: 'none',
    does: 'local',
    alias: ['sl'],
  },
  {
    cmd: 'layout',
    args: '<link>',
    desc: 'add the tabs from a heatsync.org/m link',
    on: 'ext',
    needs: 'none',
    does: 'local',
  },
  {
    cmd: 'status',
    args: '[channel]',
    desc: 'show chat modes and stream info',
    on: 'both',
    needs: 'none',
    does: 'local',
    alias: ['modes'],
  },

  // ── moderation ────────────────────────────────────────────────────────────
  {
    cmd: 'ban',
    args: '<user> [reason]',
    desc: 'permanently ban someone from the channel',
    on: 'both',
    needs: 'mod',
    does: 'twitch+kick',
    alias: ['b'],
  },
  {
    cmd: 'timeout',
    args: '<user> [10m|2h|1d] [reason]',
    desc: 'time someone out, default 10 minutes',
    on: 'both',
    needs: 'mod',
    does: 'twitch+kick',
    alias: ['to'],
  },
  {
    cmd: 'unban',
    args: '<user>',
    desc: 'lift a ban or end a timeout',
    on: 'both',
    needs: 'mod',
    does: 'twitch+kick',
    alias: ['untimeout', 'unto'],
  },
  {
    cmd: 'delete',
    args: '<msg-id>',
    desc: 'delete a single message',
    on: 'both',
    needs: 'mod',
    does: 'twitch+kick',
    alias: ['del'],
  },
  {
    cmd: 'nuke',
    args: '<term> [secs]',
    desc: 'delete lots of recent messages that contain a word',
    on: 'both',
    needs: 'mod',
    does: 'twitch+kick',
    warn: 'destructive',
  },
  {
    cmd: 'announce',
    args: '[blue|green|orange|purple] <msg>',
    desc: 'post an announcement, optionally coloured',
    on: 'both',
    needs: 'mod',
    does: 'twitch',
    alias: ['announceblue', 'announcegreen', 'announceorange', 'announcepurple'],
  },
  { cmd: 'vip', args: '<user>', desc: 'grant VIP', on: 'both', needs: 'broadcaster', does: 'twitch' },
  { cmd: 'unvip', args: '<user>', desc: 'remove VIP', on: 'both', needs: 'broadcaster', does: 'twitch' },
  { cmd: 'mod', args: '<user>', desc: 'grant moderator', on: 'both', needs: 'broadcaster', does: 'twitch' },
  { cmd: 'unmod', args: '<user>', desc: 'remove moderator', on: 'both', needs: 'broadcaster', does: 'twitch' },
  { cmd: 'raid', args: '<channel>', desc: 'raid another channel', on: 'both', needs: 'broadcaster', does: 'twitch' },
  {
    cmd: 'blocked',
    args: '',
    desc: 'open the blocked terms list for this channel',
    on: 'both',
    needs: 'mod',
    does: 'twitch',
  },
  {
    cmd: 'modtools',
    args: '',
    desc: 'open the mod tools panel',
    on: 'both',
    needs: 'mod',
    does: 'twitch',
  },
  {
    cmd: 'kickmod',
    args: '',
    desc: 'open kick mod tools: blocked words, message filter, chatters',
    on: 'ext',
    needs: 'mod',
    does: 'kick',
  },
  {
    cmd: 'shield',
    args: '[on|off]',
    desc: 'turn shield mode on or off',
    on: 'both',
    needs: 'mod',
    does: 'twitch',
  },
  {
    cmd: 'warn',
    args: '<user> <reason>',
    desc: 'warn a chatter',
    on: 'both',
    needs: 'mod',
    does: 'twitch',
  },
  {
    cmd: 'shoutout',
    args: '<user>',
    desc: 'shout a channel out',
    on: 'both',
    needs: 'mod',
    does: 'twitch',
    alias: ['so'],
  },
  {
    cmd: 'unbanrequests',
    args: '',
    desc: 'open unban requests',
    on: 'both',
    needs: 'mod',
    does: 'twitch',
  },

  // ── chat modes ────────────────────────────────────────────────────────────
  {
    cmd: 'slow',
    args: '[30s|2m|off]',
    desc: 'slow mode: people wait between messages, default 30 seconds',
    on: 'both',
    needs: 'mod',
    does: 'twitch+kick',
    doesWeb: 'twitch',
    alias: ['slowmode', 'slowoff'],
  },
  {
    cmd: 'followers',
    args: '[10m|2h|1d|off]',
    desc: 'followers-only mode',
    on: 'both',
    needs: 'mod',
    does: 'twitch+kick',
    doesWeb: 'twitch',
    alias: ['followersonly', 'followeronly', 'followersoff'],
  },
  {
    cmd: 'emoteonly',
    args: '[off]',
    desc: 'emote-only mode',
    on: 'both',
    needs: 'mod',
    does: 'twitch+kick',
    doesWeb: 'twitch',
    alias: ['emote', 'emoteonlymode', 'emoteonlyoff'],
  },
  {
    cmd: 'subscribers',
    args: '[off]',
    desc: 'subscribers-only mode',
    on: 'both',
    needs: 'mod',
    does: 'twitch+kick',
    doesWeb: 'twitch',
    alias: ['subonly', 'subsonly', 'subscribersonly', 'subs', 'subscribersoff'],
  },
  {
    cmd: 'unique',
    args: '[off]',
    desc: 'no repeat messages (unique chat); twitch only',
    on: 'both',
    needs: 'mod',
    does: 'twitch',
    alias: ['uniquechat', 'r9k', 'r9kbeta', 'uniquechatoff'],
  },

  // ── polls, predictions, bits ──────────────────────────────────────────────
  {
    cmd: 'poll',
    args: '<q> | <a> | <b> [| …] [| secs]',
    desc: 'create a poll, 2-5 choices',
    on: 'both',
    needs: 'broadcaster',
    does: 'twitch',
  },
  { cmd: 'endpoll', args: '', desc: 'end the active poll', on: 'both', needs: 'broadcaster', does: 'twitch' },
  {
    cmd: 'vote',
    args: '<n>',
    desc: 'vote for choice n in the active poll',
    on: 'ext',
    needs: 'twitch',
    does: 'twitch',
  },
  {
    cmd: 'prediction',
    args: '<title> | <a> | <b> [| …] [| secs]',
    desc: 'start a prediction, 2-10 outcomes',
    on: 'both',
    needs: 'broadcaster',
    does: 'twitch',
    alias: ['pred', 'predict'],
  },
  {
    cmd: 'bet',
    args: '<n> <points>',
    desc: 'bet channel points on outcome n',
    on: 'ext',
    needs: 'twitch',
    does: 'twitch',
  },
  { cmd: 'lockpred', args: '', desc: 'lock the active prediction', on: 'both', needs: 'broadcaster', does: 'twitch' },
  {
    cmd: 'resolvepred',
    args: '<n>',
    desc: 'resolve the prediction to outcome n',
    on: 'both',
    needs: 'broadcaster',
    does: 'twitch',
  },
  {
    cmd: 'cancelpred',
    args: '',
    desc: 'cancel the active prediction',
    on: 'both',
    needs: 'broadcaster',
    does: 'twitch',
  },
  {
    cmd: 'highlight',
    args: '<msg>',
    desc: 'highlight your message in twitch chat',
    on: 'ext',
    needs: 'twitch',
    does: 'twitch',
    alias: ['hl'],
    warn: 'bits',
  },

  // ── never advertised ──────────────────────────────────────────────────────
  {
    cmd: 'testnotices',
    args: '[raw]',
    desc: 'render one synthetic row per twitch event type',
    on: 'ext',
    needs: 'none',
    does: 'local',
    hidden: true,
  },
]

/** Sections for /help and the public /commands page, in reading order. */
export const SLASH_SECTIONS = [
  {
    key: 'everyday',
    title: 'everyday',
    cmds: [
      'op',
      're',
      'dm',
      'w',
      'r',
      'color',
      'user',
      'follow',
      'unfollow',
      'me',
      'shrug',
      'tableflip',
      'unflip',
      'help',
    ],
  },
  {
    key: 'local',
    title: 'this window only',
    cmds: [
      'lclear',
      'mute',
      'unmute',
      'block',
      'blocks',
      'hide',
      'unhide',
      'note',
      'delnote',
      'set',
      'tab',
      'join',
      'part',
      'feed',
      'whispers',
      'mentions',
      'saved',
      'trending',
      'sharelayout',
      'layout',
      'status',
    ],
  },
  {
    key: 'mod',
    title: 'moderation',
    cmds: [
      'ban',
      'timeout',
      'unban',
      'delete',
      'nuke',
      'announce',
      'vip',
      'unvip',
      'mod',
      'unmod',
      'raid',
      'blocked',
      'modtools',
      'kickmod',
      'shield',
      'warn',
      'shoutout',
      'unbanrequests',
    ],
  },
  { key: 'modes', title: 'chat modes', cmds: ['slow', 'followers', 'emoteonly', 'subscribers', 'unique'] },
  {
    key: 'events',
    title: 'polls, predictions, bits',
    cmds: ['poll', 'endpoll', 'vote', 'prediction', 'bet', 'lockpred', 'resolvepred', 'cancelpred', 'highlight'],
  },
]

/**
 * What makes a line a command: a slash, a word (letters, digits, `_`, or a lone `?`), then white space or the
 * end of the line. A slash after the word ends it as text, so "/r/commandline" is a line about a subreddit,
 * not "/r" with "/commandline" for the one who whispered you last. Group 1 the word, group 2 the rest.
 * The web client keeps the same pattern as a literal (its composer reads it before this file loads) and a
 * test pins the two together.
 */
export const SLASH_LINE_RE = /^\/(\w+|\?)(?:\s+([\s\S]*))?$/

const LENGTH_UNITS = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 }

/**
 * A length as typed after a command: 90, 90s, 10m, 2h, 1d, 1w (a bare number is seconds), in whole seconds.
 * null = not a length: no sign, no decimal, no space between number and unit, and nothing that adds up to zero.
 * One reading for /timeout, /mute and the chat modes, in every app that carries this file.
 */
export function parseSlashLength(text) {
  const m = /^(\d{1,9})([smhdw]?)$/i.exec(String(text ?? '').trim())
  if (!m) return null
  const sec = Number(m[1]) * LENGTH_UNITS[(m[2] || 's').toLowerCase()]
  return sec > 0 ? sec : null
}

/**
 * What follows /timeout: a name, then an optional length, then the reason. A second word that opens with a
 * digit is the length, and one that does not read as a length refuses the whole line (never guessed); any
 * other second word starts the reason and the length is ten minutes. null = the usage line.
 * @returns {{ target: string, sec: number, reason?: string } | null}
 */
export function parseTimeoutArgs(rest) {
  const m = String(rest ?? '').match(/^@?(\S+)(?:\s+(\S+))?(?:\s+([\s\S]+))?$/)
  if (!m) return null
  const lenWord = m[2] && /^\d/.test(m[2]) ? m[2] : null
  const sec = lenWord ? parseSlashLength(lenWord) : 600
  if (!sec) return null
  const reason = (lenWord ? m[3] : [m[2], m[3]].filter(Boolean).join(' '))?.trim()
  return { target: m[1], sec, ...(reason ? { reason } : {}) }
}

/**
 * A chat-mode length in the mode's own unit: `unit` 'sec' (slow: a bare number is seconds; s, m, h) or 'min'
 * (followers: a bare number is minutes; s rounds up to a minute, m, h, d, w). Whole numbers only; null = it
 * does not read (a unit the mode cannot take is not read as a number of something else). The caller keeps its
 * own range.
 * @returns {number | null}
 */
export function parseModeLength(arg, unit) {
  const m = String(arg ?? '')
    .trim()
    .match(/^(\d{1,9})\s*([smhdw]?)$/i)
  if (!m) return null
  const n = Number(m[1])
  const suf = m[2].toLowerCase()
  if (unit === 'sec') return suf === 'd' || suf === 'w' ? null : n * { '': 1, s: 1, m: 60, h: 3600 }[suf]
  return Math.ceil((n * { '': 60, s: 1, m: 60, h: 3600, d: 86400, w: 604800 }[suf]) / 60)
}

/**
 * The short names /set takes, one list for the site and the extension: a word, and the key it stands for in each
 * app (the settings differ in name, not in what they do). The key itself, in any case, always works too, and
 * the extension's own one-word aliases keep working; this list is what makes a word typed in one app land in the other.
 * A setting one app does not have is left off (link previews), and so are the two switches that
 * join no shared list by name (each app keeps its own words for them).
 */
export const SET_WORDS = {
  zebra: { site: 'alternatingLines', ext: 'zebra' },
  timestamps: { site: 'chatTimestamps', ext: 'timestamps' },
  font: { site: 'fontFamily', ext: 'fontFamily' },
  vi: { site: 'viMode', ext: 'viMode' },
  links: { site: 'clickableLinks', ext: 'linksEnabled' },
  wysiwyg: { site: 'emoteWysiwyg', ext: 'wysiwygEnabled' },
  badges: { site: 'platformBadges', ext: 'showPlatformBadges' },
  platformbadges: { site: 'platformBadges', ext: 'showPlatformBadges' },
  showplatformbadges: { site: 'platformBadges', ext: 'showPlatformBadges' },
  autohide: { site: 'chatTileAutoHideInput', ext: 'autoHideEmpty' },
  dimtimeouts: { site: 'dimTimeouts', ext: 'hs_dim_timeouts' },
  firstchatter: { site: 'firstChatterGlow', ext: 'firstChatterGlow' },
  readable: { site: 'readableNames', ext: 'hs_readable_names' },
  volume: { site: 'mentionSoundVolume', ext: 'mentionSoundVolume' },
}

/** The longest mute: a year, the same in every app. */
export const MAX_MUTE_SEC = 365 * 86400

/**
 * What follows /mute: a name, then a length (10m, 2h, 3d) or perm (forever). With no length it is a day.
 * Anything after the length, or a length that does not read, is the usage line, never guessed. `sec` is null for perm.
 * @returns {{ target: string, sec: number | null, said: string } | null}
 */
export function parseMuteArgs(rest) {
  const m = String(rest ?? '')
    .trim()
    .match(/^@?(\S+)(?:\s+(\S+))?$/)
  if (!m) return null
  const w = m[2]?.toLowerCase()
  if (!w) return { target: m[1], sec: 86400, said: '24h' }
  if (w === 'perm' || w === 'forever') return { target: m[1], sec: null, said: 'perm' }
  const sec = parseSlashLength(w)
  return sec && sec <= MAX_MUTE_SEC ? { target: m[1], sec, said: w } : null
}

/** The colours a twitch announcement can take; the first is the one with no colour word. */
export const ANNOUNCE_COLORS = ['primary', 'blue', 'green', 'orange', 'purple']

/**
 * What follows /announce: `/announceblue hi` names its colour in the command, and `/announce blue hi` leads with
 * it. A colour word with nothing after it is the message itself ("/announce blue" says "blue"). Lower case.
 * @param {string} cmd the typed command word
 * @returns {{ color: string, message: string }}
 */
export function parseAnnounceArgs(cmd, rest) {
  const body = String(rest ?? '').trim()
  const named = String(cmd).slice('announce'.length).toLowerCase()
  if (ANNOUNCE_COLORS.includes(named)) return { color: named, message: body }
  const m = body.match(/^(\S+)\s+([\s\S]+)$/)
  const lead = m && ANNOUNCE_COLORS.includes(m[1].toLowerCase()) ? m[1].toLowerCase() : null
  return lead && m ? { color: lead, message: m[2].trim() } : { color: 'primary', message: body }
}

/** The seconds a platform will take: twitch one second to two weeks; kick whole minutes (up), one to a week. */
export function timeoutSecFor(platform, sec) {
  if (platform === 'kick') return Math.min(604800, Math.max(60, Math.ceil(sec / 60) * 60))
  return Math.min(1209600, Math.max(1, sec))
}

/** Commands safe to advertise on a given surface. */
export function slashCommandsFor(surface) {
  return SLASH_REGISTRY.filter((c) => !c.hidden && (c.on === 'both' || c.on === surface))
}

/** alias -> canonical, derived so the two can never disagree. */
export function slashAliasMap(surface) {
  const src = surface ? slashCommandsFor(surface) : SLASH_REGISTRY.filter((c) => !c.hidden)
  const out = {}
  for (const c of src) for (const a of c.alias || []) out[a] = c.cmd
  return out
}

/**
 * A row's english line on a surface: the site's own (descWeb) when the row has one.
 * @param {{ desc: string, descWeb?: string }} c
 * @param {string} surface
 * @returns {string}
 */
function slashDescFor(c, surface) {
  return surface === 'web' ? (c.descWeb ?? c.desc) : c.desc
}

/**
 * Plain-text help, column-aligned by padEnd rather than by hand. The old
 * hand-counted version is why nobody maintained it: it advertised a debug-only
 * command and omitted fourteen shipped ones.
 * `tr` is optional: { title(section), desc(command) } put a host's language on the text; the command names and
 * argument hints are never translated.
 */
export function slashHelpText(surface, tr = {}) {
  const cmds = slashCommandsFor(surface)
  const usage = (c) => `/${c.cmd}${c.args ? ' ' + c.args : ''}`
  const lines = []
  for (const sec of SLASH_SECTIONS) {
    const rows = sec.cmds.map((n) => cmds.find((c) => c.cmd === n)).filter((c) => c !== undefined)
    if (!rows.length) continue
    // per-section width: one global column makes /prediction's long signature
    // pad every short row in the list out to nothing
    const width = Math.min(34, Math.max(...rows.map((c) => usage(c).length)) + 2)
    if (lines.length) lines.push('')
    lines.push(`── ${tr.title ? tr.title(sec) : sec.title}`)
    for (const c of rows) {
      const u = usage(c)
      const d = tr.desc ? tr.desc(c) : slashDescFor(c, surface)
      // a usage wider than the column (/poll, /prediction) ran into its words: they go under it
      if (u.length + 2 > width) lines.push(u, `${' '.repeat(width)}${d}`)
      else lines.push(`${u.padEnd(width)}${d}`)
    }
  }
  return lines.join('\n')
}
