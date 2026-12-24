// @ts-check
// Relative import, same pattern as paint-spec.js: the build's stripExports
// removes this line and relies on font-grid.js being concatenated before this
// file (see readLib in build.js), while `bun test` imports it for real.
import { ALL_SIZES, sizesFor } from './font-grid.js'
import { HS_PLAT_COLORS } from './palette.js'
import { namePaintsOn } from './utils.js'

// settings registry — every multichat setting as one declarative entry.
// pure data + pure validators only: no DOM, no chrome.*, no i18n calls.
// bundled at IIFE scope (build.js lib list) so main.js, every multichat
// module, and content.js read the same catalog; bun tests import it.
//
// entry fields:
//   key        EXACT storage key — never rename, existing users' synced
//              data lives under these names
//   type       'bool' | 'enum' | 'range' | 'text' | 'multiselect' | 'boolmap' | 'json'
//              boolmap = one storage key holding {subkey: bool} (the
//              inlineNotifs / hermesEvents nested savers); options list the
//              subkeys, each with {value, default, color, tag?, label(/Key)?,
//              tip(/Key)?}; coercion merges partial stored maps over default
//              json = structured array/object stored raw (state blobs like
//              hiddenPaintUsers); validated as JSON-serializable, size-capped
//              via maxLen (stringified length)
//   default    value assumed when storage is empty; written by reset
//   scope      'sync'         → ui_settings.<key> in chrome.storage.sync
//              'local'        → chrome.storage.local.<key> (per-device)
//              'local-mirror' → saveUiSetting() splits to local via
//                               UI_SYNC_BLOCKLIST; mirrorKey names the
//                               actual local storage key
//   category   settings subtab id (display|chat|notifs|mod|filters|system)
//   section    group title within the subtab (sectionKey when i18n'd)
//   label/tip  literal lowercase strings — or labelKey/tipKey when the
//              string is i18n'd (renderer resolves via t(); not available here)
//   control    'pill' | 'select' | 'sizebtns' | 'range' | 'text' | 'textarea' | 'custom'
//   options    [{value,label|labelKey}] for enum/multiselect;
//              {min,max,step} for range
//   basic      true → row shows in the default "basic" settings view. Absent =
//              only under "all". Search always covers every row regardless.
//   alias      extra search keywords (originally the legacy data-setting
//              attribute names) — fed into the settings search haystack
//   dependsOn  {key, equals?} — row hidden unless the named setting matches
//              (equals omitted = truthy)
//   runtimeVar legacy module-level var name bridged by main-settings.js _RUNTIME_BRIDGE
//   apply      id into main-settings.js _APPLIERS — side-effect run on set
//   applyOnLoad  also run the applier once during loadAllSettings hydration
//   syncSilent   skip the applier on REMOTE (cross-tab/device) changes —
//              for set-time-only effects like the volume preview ping
//   rerender   true → re-render chat messages after a change
//   rerenderSettings  true → re-render the settings panel after a change
//   migrate    one-shot guard key in ui_settings (default-flip migrations)
//   legacy     (ui, local) → value | undefined — pull from a retired key
//              when this entry's own storage is empty
//   legacySyncFallback  local-mirror only: hydrate from the old sync copy
//              (and persist to local) when the local key is empty
//   firstRunPersist  local only: persist the default on first load so
//              other surfaces (options page) render the real state
//   invertDisplay    multiselect of hidden ids rendered as "visible" pills
//   maxLen     string cap for text/textarea
//   placeholder/placeholderKey  textarea placeholder
//   displayScale  range only: UI shows value × scale (storage stays raw)
//   tweak      true → twitch-ui-noise CSS-hide flag; content.js
//              applyUiSettings() owns the actual hide rules
//   noReset    excluded from resetSettingsToDefaults: session state and lists the
//              user built (open tabs, hide/highlight rules), not preferences
//   reloadApply  value fully applies only after a page reload — renderer
//              shows a [reload] chip when current differs from boot
//   hosts      ['twitch'|'kick'|'youtube'] — the sites the row affects; the
//              settings page shows it only there (absent = every site)
//   noRow      no settings row at all; the key, default and stored value stay (nothing deleted). On a boolmap
//              option: that one switch has no row of its own
//   merged     id of a MERGED_ROWS row this entry (or boolmap option) carries: ONE row that writes several stored
//              keys at once, drawn where the carrier is; the other keys it writes are noRow
//   chromeOnly row shows only where the extension has a service worker (chrome); firefox has no push
//   cw         {stateKey, serverBody, noun} — per-viewer content-warning
//              filter: local bool + server PATCH /api/user/settings with
//              rollback; main-settings.js reads these (CW_ACCOUNT_HALVES)

/**
 * @typedef {{ value: *, label?: string, labelKey?: string, tip?: string, tipKey?: string, default?: boolean, tag?: string, tagKey?: string, color?: string, borderColor?: string, applies?: 'live'|'reload', noRow?: boolean, merged?: string }} SettingOption
 */

/**
 * @typedef {Object} SettingDef
 * @property {string} key EXACT storage key — never rename
 * @property {'bool'|'enum'|'range'|'text'|'multiselect'|'boolmap'|'json'} type
 * @property {*} default
 * @property {'sync'|'local'|'local-mirror'} scope
 * @property {string} category settings subtab id
 * @property {string} [section] group title ([sectionKey] when i18n'd)
 * @property {string} [sectionKey] i18n key for section title
 * @property {string} [label] lowercase literal
 * @property {string} [labelKey] i18n key for label
 * @property {string} [tip] hover tooltip
 * @property {string} [tipKey] i18n key for tip
 * @property {'pill'|'select'|'sizebtns'|'range'|'text'|'textarea'|'custom'} [control]
 * @property {SettingOption[]|{min:number,max:number,step:number}} [options]
 * @property {(get: (key: string) => any) => SettingOption[]} [optionsFor]
 *   Render-time narrowing of `options` for the CURRENT settings state — used by
 *   fontSize so a bitmap family only offers the sizes it has. `options` stays
 *   the static union because validate/coerce/lint read it with no state in hand.
 * @property {boolean} [basic] show in the default (basic) settings view
 * @property {string} [alias] extra search keywords
 * @property {{key:string,equals?:*}} [dependsOn]
 * @property {string} [runtimeVar] legacy module var bridged in main-settings.js
 * @property {string} [apply] id into main-settings.js _APPLIERS
 * @property {boolean} [applyOnLoad]
 * @property {boolean} [syncSilent] skip applier on remote cross-tab changes
 * @property {boolean} [rerender]
 * @property {boolean} [rerenderSettings]
 * @property {string} [migrate] one-shot default-flip guard key
 * @property {function(Object,Object):*} [legacy] retired-key migration
 * @property {function(*):*} [coerce] same-key type migration, runs pre-coercion
 * @property {boolean} [legacySyncFallback]
 * @property {boolean} [firstRunPersist]
 * @property {boolean} [invertDisplay]
 * @property {number} [maxLen]
 * @property {string} [placeholder]
 * @property {string} [placeholderKey]
 * @property {string} [mirrorKey] local-mirror storage key
 * @property {boolean} [tweak]
 * @property {boolean} [noReset]
 * @property {boolean} [reloadApply]
 * @property {number} [displayScale]
 * @property {('twitch'|'kick'|'youtube')[]} [hosts] sites the row affects
 * @property {boolean} [noRow] no settings row; the key, default and stored value stay
 * @property {string} [merged] id of a MERGED_ROWS row this entry carries: the one row that writes this key and its
 *   siblings is drawn here, in this entry's section (the siblings are noRow)
 * @property {boolean} [chromeOnly] row shows only where the extension has a service worker (chrome)
 * @property {boolean} [account] needs an account: signed out (or before the account's values are read) the rows give way to one line that says so (account-rows-ui.js), as the site's do
 * @property {boolean} [accountFirst] the row that carries that line
 * @property {string} [accountKey] the account setting this row is (apply 'accountPref'): PUT /api/settings { patches }
 * @property {string} [pushKey] the account's push preference this row is (apply 'pushPref'): PUT /api/push/preferences
 * @property {{stateKey:string,serverBody:string,noun:string}} [cw]
 */

/** @type {SettingDef[]} */
const SETTINGS = [
  // ── display — the headline toggle first ──────────────────────────────

  // ── display / font ────────────────────────────────────────────────────
  {
    key: 'fontFamily',
    basic: true,
    type: 'enum',
    // the site's own font (twitch / kick: Inter, youtube: Roboto) reads as part of the page; monospace is one pick away
    default: 'twitch',
    coerce: (v) => (v === 'CozetteVector' || v === 'GohuFont' || v === 'DepartureMono' ? 'monospace' : undefined),
    scope: 'sync',
    category: 'display',
    section: 'font',
    sectionKey: 'lib_sec_font',
    labelKey: 'mc_settings_font_family',
    tipKey: 'mc_settings_font_family_desc',
    control: 'select',
    alias: 'fontfamily',
    apply: 'fonts',
    applyOnLoad: true,
    rerenderSettings: true,
    options: [
      { value: 'monospace', label: 'system monospace', labelKey: 'lib_opt_system_monospace' },
      { value: 'twitch', label: 'platform default', labelKey: 'lib_opt_platform_default' },
      { value: 'custom', label: 'custom...', labelKey: 'lib_opt_custom' },
    ],
  },
  {
    key: 'customFontName',
    type: 'text',
    default: '',
    scope: 'sync',
    category: 'display',
    section: 'font',
    sectionKey: 'lib_sec_font',
    labelKey: 'mc_settings_custom_font_name',
    control: 'text',
    alias: 'customfontname',
    apply: 'fonts',
    applyOnLoad: true,
    maxLen: 64,
    dependsOn: { key: 'fontFamily', equals: 'custom' },
  },
  {
    key: 'fontSize',
    basic: true, // day-one row — shows in the default (basic) settings view
    // enum, not range: a face may declare SIZES, not a continuum (see
    // src/lib/font-grid.js; today every face is a vector face). `options` is the static UNION of every size any family may hold —
    // validateSettingValue/coerceSettingValue/lint read it directly and have no
    // access to the current family — and `optionsFor` narrows it to the
    // selected family at render time. See src/lib/font-grid.js.
    type: 'enum',
    default: 15,
    scope: 'sync',
    category: 'display',
    section: 'font',
    sectionKey: 'lib_sec_font',
    labelKey: 'mc_settings_font_size',
    tipKey: 'mc_settings_font_size_desc',
    alias: 'fontsize',
    apply: 'fonts',
    applyOnLoad: true,
    control: 'sizebtns',
    options: ALL_SIZES.map((px) => ({ value: px, label: `${px}px` })),
    optionsFor: (get) => sizesFor(get('fontFamily')).map((px) => ({ value: px, label: `${px}px` })),
  },

  // ── display / display ─────────────────────────────────────────────────
  {
    key: 'hs_emote_size',
    basic: true, // day-one row — shows in the default (basic) settings view
    type: 'enum',
    default: 1,
    scope: 'local',
    category: 'display',
    section: 'chat messages',
    sectionKey: 'lib_sec_chat_messages',
    labelKey: 'mc_settings_emote_size',
    tipKey: 'mc_settings_emote_size_desc',
    control: 'sizebtns',
    runtimeVar: 'emoteSize',
    apply: 'emoteSize',
    applyOnLoad: true,
    alias: 'native chat emote scale',
    options: [
      { value: 1, label: '1x' },
      { value: 2, label: '2x' },
      { value: 4, label: '4x' },
    ],
  },
  {
    key: 'hs_emoji_size',
    basic: true,
    type: 'enum',
    default: 2,
    scope: 'local',
    category: 'display',
    section: 'chat messages',
    sectionKey: 'lib_sec_chat_messages',
    labelKey: 'mc_settings_emoji_size',
    tipKey: 'mc_settings_emoji_size_desc',
    control: 'sizebtns',
    runtimeVar: 'emojiSize',
    apply: 'emojiSize',
    applyOnLoad: true,
    legacy: (ui) => (ui.bigEmoji === false ? 1 : undefined),
    options: [
      { value: 1, label: '1x' },
      { value: 2, label: '2x' },
      { value: 4, label: '4x' },
    ],
  },
  {
    // A plain chat line of nothing but 1 to 5 pictures draws them twice as big (shared/emote-only.ts,
    // the one rule every app runs). Read when a row is drawn, so a change rebuilds the rows. The same
    // account setting as heatsync.org's bigEmoteLinesOptIn (server/lib/settings-bridge.ts).
    key: 'bigEmoteLinesOptIn',
    type: 'bool',
    // off by default (11-26): a big line takes 2 to 4 rows, and chat reads one row per line. a new
    // key, so the `true` every device saved while it was on by default is not read as a choice
    default: false,
    scope: 'sync',
    category: 'display',
    section: 'chat messages',
    sectionKey: 'lib_sec_chat_messages',
    labelKey: 'mc_settings_big_emote_lines',
    tipKey: 'mc_settings_big_emote_lines_desc',
    control: 'pill',
    rerender: true,
    alias: 'emote only lines large giant pictures twice size',
  },
  {
    // October and December: the emote law (shared/emote-law.ts, seasons in emote-seasons.ts) leads
    // halloween / christmas emotes inside their match bucket in Tab, the `:` list and the picker.
    // Only what is OFFERED changes, never what a typed word draws as. Off = the law's order untouched.
    // Same account setting as heatsync.org's holidayEmotesFirst.
    key: 'holidayEmotesFirst',
    apply: 'holidayWarm',
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'display',
    section: 'cosmetics',
    sectionKey: 'btn_settings_cosmetics',
    labelKey: 'mc_settings_holiday_emotes_first',
    tipKey: 'mc_settings_holiday_emotes_first_desc',
    control: 'pill',
    alias: 'christmas halloween xmas santa pumpkin season seasonal holiday emotes first',
  },
  {
    // The emote picker's "here" switch (emotes.js mcRoomOnly, alt+h in the picker): only what works in this
    // room without a pick, the room's emotes, the globals and yours. No 7tv/bttv/ffz/hs search result is asked
    // for or drawn, and typing still filters the local ones. Tab completion does not read it. Off = as before.
    // noRow: the chip is the only control; it writes the synced value. Key, default and stored value stay.
    key: 'pickerRoomOnly',
    noRow: true,
    apply: 'pickerRoomOnly',
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'chat',
    section: 'input',
    sectionKey: 'btn_settings_input',
    label: "picker: only this room's emotes",
  },
  {
    key: 'timestamps',
    basic: true, // day-one row — shows in the default (basic) settings view
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'display',
    section: 'chat messages',
    sectionKey: 'lib_sec_chat_messages',
    labelKey: 'mc_settings_timestamps',
    tipKey: 'mc_settings_timestamps_desc',
    merged: 'clock', // one pick (off, 24h, 12h) over this key and timestampFormat
    alias: 'timestamps',
    runtimeVar: 'timestampsEnabled',
    rerender: true,
  },
  {
    // no row of its own: the clock row (MERGED_ROWS.clock) writes it with timestamps
    key: 'timestampFormat',
    noRow: true,
    type: 'enum',
    default: '24h',
    scope: 'sync',
    category: 'display',
    section: 'chat messages',
    sectionKey: 'lib_sec_chat_messages',
    label: 'clock format',
    rerender: true,
    options: [
      { value: '24h', label: '24h' },
      { value: '12h', label: '12h' },
    ],
  },
  {
    key: 'avatars',
    basic: true, // day-one row — shows in the default (basic) settings view
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'display',
    section: 'chat messages',
    sectionKey: 'lib_sec_chat_messages',
    labelKey: 'mc_settings_show_avatars',
    tipKey: 'mc_settings_avatars_desc',
    control: 'pill',
    alias: 'avatars',
    runtimeVar: 'avatarsEnabled',
    rerender: true,
  },
  {
    key: 'zebra',
    basic: true,
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'display',
    section: 'chat messages',
    sectionKey: 'lib_sec_chat_messages',
    labelKey: 'mc_settings_zebra',
    tipKey: 'mc_settings_zebra_desc',
    control: 'pill',
    alias: 'zebra',
    runtimeVar: 'zebraEnabled',
    rerender: true,
    // the default moved on -> off; every install holds a seeded true nobody typed, so the flip runs
    // once for everyone (a stripe someone wants is one tap to bring back)
    migrate: 'zebraOff_v1',
  },
  {
    // Off: the chat paints ANSI black, as always. On: the overlay stops painting its own backdrop so
    // the host page's own dark theme shows through (no gray of ours). A light host falls back to
    // black. Per browser: a look for this screen, not a preference the other clients carry.
    key: 'hs_page_bg',
    basic: true,
    type: 'bool',
    default: false,
    scope: 'local',
    category: 'display',
    section: 'chat messages',
    sectionKey: 'lib_sec_chat_messages',
    labelKey: 'mc_settings_page_bg',
    tipKey: 'mc_settings_page_bg_desc',
    control: 'pill',
    alias: 'background bg gray grey black twitch color oled',
    apply: 'pageBg',
    applyOnLoad: true,
  },
  {
    // The colour theme: a preset id or an hs1: code (shared/theme.js is the engine and the format). Always dark:
    // the engine clamps any eight colours. Follows the account, so every app wears the same one. hs_page_bg
    // above is a different job (this browser's page behind the chat) and is untouched by it.
    key: 'theme',
    basic: true,
    type: 'text',
    default: 'heatsync',
    scope: 'sync',
    category: 'display',
    section: 'theme',
    sectionKey: 'lib_sec_theme',
    labelKey: 'mc_settings_theme',
    tipKey: 'mc_settings_theme_desc',
    control: 'custom',
    maxLen: 80,
    alias: 'colour color palette dark gruvbox nord dracula solarized tokyo catppuccin soft black tint background',
    apply: 'theme',
    applyOnLoad: true,
    rerender: true,
  },
  {
    key: 'hoverReply',
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'display',
    section: 'chat messages',
    sectionKey: 'lib_sec_chat_messages',
    labelKey: 'mc_settings_hover_reply',
    tipKey: 'mc_settings_hover_reply_desc',
    control: 'pill',
    alias: 'reply copy button hover',
    runtimeVar: 'hoverReplyEnabled',
  },
  {
    key: 'hs_readable_names',
    basic: true,
    type: 'bool',
    default: true,
    scope: 'local',
    category: 'display',
    section: 'chat messages',
    sectionKey: 'lib_sec_chat_messages',
    labelKey: 'mc_settings_readable_names',
    tipKey: 'mc_settings_readable_names_desc',
    control: 'pill',
    alias: 'readablenames',
    runtimeVar: 'readableNamesEnabled',
    rerender: true,
  },
  {
    key: 'firstChatterGlow',
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'display',
    section: 'chat messages',
    sectionKey: 'lib_sec_chat_messages',
    labelKey: 'mc_settings_first_chatter',
    tipKey: 'mc_settings_first_chatter_desc',
    control: 'pill',
    alias: 'firstchatter',
    runtimeVar: 'firstChatterGlow',
    rerender: true,
  },
  {
    key: 'autoHideEmpty',
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'display',
    section: 'chat messages',
    sectionKey: 'lib_sec_chat_messages',
    labelKey: 'mc_settings_auto_hide',
    tipKey: 'mc_settings_auto_hide_desc',
    control: 'pill',
    alias: 'autohide',
    runtimeVar: 'autoHideInput',
    apply: 'autoHide',
  },
  {
    key: 'showPlatformBadges',
    basic: true,
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'display',
    section: 'chat messages',
    sectionKey: 'lib_sec_chat_messages',
    labelKey: 'mc_settings_platform_badges',
    tipKey: 'mc_settings_platform_badges_desc',
    control: 'pill',
    alias: 'showplatformbadges',
    runtimeVar: 'platformBadgesEnabled',
    rerender: true,
  },
  {
    key: 'textBadges',
    basic: true,
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'display',
    section: 'chat messages',
    sectionKey: 'lib_sec_chat_messages',
    labelKey: 'mc_settings_text_badges',
    tipKey: 'mc_settings_text_badges_desc',
    control: 'pill',
    alias: 'textbadges',
    runtimeVar: 'textBadgesEnabled',
    rerender: true,
  },
  {
    key: 'tabCounter',
    basic: true,
    type: 'enum',
    default: 'off',
    scope: 'sync',
    category: 'display',
    section: 'chat messages',
    sectionKey: 'lib_sec_chat_messages',
    labelKey: 'mc_settings_tab_counter',
    tipKey: 'mc_settings_tab_counter_desc',
    control: 'sizebtns',
    alias: 'tabcounter unread heat',
    options: [
      { value: 'off', label: 'off', labelKey: 'mc_cm_off' },
      { value: 'unread', label: 'unread', labelKey: 'lib_opt_unread' },
      { value: 'heat', label: 'heat', labelKey: 'lib_opt_heat' },
    ],
    apply: 'tabCounter',
    // the default moved unread → off; every install holds a seeded 'unread' nobody typed, so the
    // flip runs once for everyone (a deliberate pick is re-picked in one tap)
    migrate: 'tabCounterOff_v1',
  },

  // ── display / layout ──────────────────────────────────────────────────
  // Written by the rotate buttons too — registry + buttons share one
  // setSetting write path. chatPosition includes 'hidden' (the \\ toggle
  // stores it) so hydration never un-hides a deliberately hidden chat.
  {
    key: 'tabPosition',
    basic: true,
    type: 'enum',
    default: 'top',
    scope: 'sync',
    category: 'display',
    section: 'layout',
    sectionKey: 'lib_sec_layout',
    labelKey: 'mc_settings_tab_position',
    tipKey: 'mc_settings_tab_position_desc',
    control: 'sizebtns',
    runtimeVar: 'tabPosition',
    apply: 'tabPosition',
    rerender: true,
    options: [
      { value: 'top', label: 'top', labelKey: 'lib_opt_top' },
      { value: 'right', label: 'right', labelKey: 'lib_opt_right' },
      { value: 'bottom', label: 'bottom', labelKey: 'lib_opt_bottom' },
      { value: 'left', label: 'left', labelKey: 'lib_opt_left' },
    ],
  },
  {
    key: 'chatPosition',
    basic: true, // day-one row — shows in the default (basic) settings view
    type: 'enum',
    default: 'right',
    scope: 'sync',
    category: 'display',
    section: 'layout',
    sectionKey: 'lib_sec_layout',
    labelKey: 'mc_settings_chat_position',
    tipKey: 'mc_settings_chat_position_desc',
    control: 'sizebtns',
    runtimeVar: 'chatPosition',
    apply: 'chatPosition',
    options: [
      { value: 'right', label: 'right', labelKey: 'lib_opt_right' },
      { value: 'bottom', label: 'bottom', labelKey: 'lib_opt_bottom' },
      { value: 'left', label: 'left', labelKey: 'lib_opt_left' },
      { value: 'top', label: 'top', labelKey: 'lib_opt_top' },
      { value: 'hidden', label: 'hidden', labelKey: 'lib_opt_hidden' },
    ],
  },
  {
    // every tab opens with chat hidden; \ shows it in that tab (tab-local, like the \ hide itself)
    key: 'startChatHidden',
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'display',
    section: 'layout',
    sectionKey: 'lib_sec_layout',
    labelKey: 'mc_settings_start_hidden',
    tipKey: 'mc_settings_start_hidden_desc',
    control: 'pill',
    apply: 'startChatHidden',
    applyOnLoad: true,
    alias: 'hide hidden backslash start collapsed off',
  },
  {
    // the filter box over the message list ships hidden: ctrl+f, / or <Space> / open it, esc puts it
    // away (multichat/search-bar.js). On keeps it showing on every tab. Extension only: the site's
    // chat has no such box.
    key: 'chatFilterBar',
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'display',
    section: 'layout',
    sectionKey: 'lib_sec_layout',
    labelKey: 'mc_settings_chat_filter_bar',
    tipKey: 'mc_settings_chat_filter_bar_desc',
    control: 'pill',
    apply: 'chatFilterBar',
    applyOnLoad: true,
    alias: 'search filter find box bar messages regex ctrl f slash hide show',
  },
  {
    key: 'ytShowSuggestions',
    hosts: ['youtube'],
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'display',
    section: 'layout',
    sectionKey: 'lib_sec_layout',
    labelKey: 'mc_settings_yt_suggestions',
    tipKey: 'mc_settings_yt_suggestions_desc',
    control: 'pill',
    apply: 'ytSuggestions',
    applyOnLoad: true,
  },
  {
    key: 'ytChatOnNonLive',
    hosts: ['youtube'],
    type: 'bool',
    default: false,
    // default is OFF: panel shows only on a page's own live stream (or a
    // followed-live channel) unless the user opts into chat on every YT
    // page. A prior migration force-flipped this true for everyone
    // (including explicit opt-outs) — removed; no migration needed to
    // reach the schema default, and forcing a flip in either direction
    // stomps a user's real choice.
    scope: 'sync',
    category: 'display',
    section: 'layout',
    sectionKey: 'lib_sec_layout',
    labelKey: 'mc_settings_yt_chat_non_live',
    tipKey: 'mc_settings_yt_chat_non_live_desc',
    control: 'pill',
    apply: 'ytNonLiveChat',
    applyOnLoad: true,
  },

  // ── display / cosmetics (per-provider) ────────────────────────────────
  {
    key: 'showNamePaints',
    basic: true,
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'display',
    section: 'cosmetics',
    sectionKey: 'btn_settings_cosmetics',
    labelKey: 'mc_settings_name_paints',
    tipKey: 'mc_settings_name_paints_desc',
    control: 'pill',
    rerender: true,
    apply: 'namePaints',
    // the site's modes (full/static/off) map without inverting
    coerce: (v) => (typeof v === 'string' ? namePaintsOn(v) : v),
  },
  {
    key: 'sevenTvPaints',
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'display',
    section: 'cosmetics',
    sectionKey: 'btn_settings_cosmetics',
    labelKey: 'mc_settings_seventv_paints',
    tipKey: 'mc_settings_seventv_paints_desc',
    control: 'pill',
    rerender: true,
  },
  {
    // one switch for other tools' badges on chatters (bttv, ffz, chatterino)
    key: 'thirdPartyBadges',
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'display',
    section: 'cosmetics',
    sectionKey: 'btn_settings_cosmetics',
    labelKey: 'mc_settings_third_party_badges',
    tipKey: 'mc_settings_third_party_badges_desc',
    control: 'pill',
    rerender: true,
    // the three retired per-provider switches: any turned off carries over as off
    legacy: (ui) =>
      ['bttvBadges', 'ffzBadges', 'chatterinoBadges'].some((k) => typeof ui[k] === 'boolean')
        ? ui.bttvBadges !== false && ui.ffzBadges !== false && ui.chatterinoBadges !== false
        : undefined,
  },

  {
    key: 'animateEmotes',
    basic: true,
    type: 'enum',
    default: 'always',
    scope: 'sync',
    category: 'display',
    section: 'cosmetics',
    sectionKey: 'btn_settings_cosmetics',
    labelKey: 'mc_settings_animate_emotes',
    tipKey: 'mc_settings_animate_emotes_desc',
    control: 'sizebtns',
    runtimeVar: 'emoteAnimationMode',
    apply: 'emoteAnimation',
    // Needed for the boot pass: the applier stamps data-hs-emote-anim on <html>,
    // which is what gates the hs-fx-* modifier animations in CSS. Without it the
    // attribute only appeared after the user touched the setting, so 'hover' and
    // 'never' silently behaved like 'always' on every fresh load. The applier
    // early-returns on the load pass, so no rerender is triggered here.
    applyOnLoad: true,
    // pre-1.7.16 installs stored a bool under this key — map, never drop
    coerce: (v) => (typeof v === 'boolean' ? (v ? 'always' : 'never') : v),
    options: [
      { value: 'always', label: 'always', labelKey: 'lib_opt_always' },
      { value: 'hover', label: 'hover', labelKey: 'lib_opt_hover' },
      { value: 'never', label: 'never', labelKey: 'lib_opt_never' },
    ],
  },
  {
    // Paint motion. Deliberately NOT gated on prefers-reduced-motion — that is
    // a browser flag rather than a per-site preference, and a chromium run with
    // --force-prefers-reduced-motion froze every paint on every page at frame 0
    // with nothing that could turn them back on. Same call already made for
    // emote modifiers above; this is the control that replaces the media query.
    // Two states, not the emote trio: 'hover' is already taken for paints and
    // means the opposite — hovering a painted name FREEZES it and flattens it
    // to a readable white chip (see ensureHsPaintSheet).
    key: 'animatePaints',
    basic: true,
    type: 'enum',
    default: 'always',
    scope: 'sync',
    category: 'display',
    section: 'cosmetics',
    sectionKey: 'btn_settings_cosmetics',
    labelKey: 'mc_settings_animate_paints',
    tipKey: 'mc_settings_animate_paints_desc',
    control: 'sizebtns',
    apply: 'paintAnimation',
    // The applier stamps data-hs-paint-anim on <html>, which is what the paint
    // sheet gates on. Without the boot pass the attribute would only appear
    // after the user touched the setting, so 'never' would silently behave like
    // 'always' on every fresh load — the same trap animateEmotes hit.
    applyOnLoad: true,
    options: [
      { value: 'always', label: 'always', labelKey: 'lib_opt_always' },
      { value: 'never', label: 'never', labelKey: 'lib_opt_never' },
    ],
  },

  // name marks (name-marks.js): sub flair, heat bar before a twitch chatter's name
  {
    key: 'subFlair',
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'display',
    section: 'cosmetics',
    sectionKey: 'btn_settings_cosmetics',
    labelKey: 'mc_settings_sub_flair',
    tipKey: 'mc_settings_sub_flair_desc',
    control: 'pill',
    rerender: true,
  },
  {
    key: 'heatBars',
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'display',
    section: 'cosmetics',
    sectionKey: 'btn_settings_cosmetics',
    labelKey: 'mc_settings_heat_bars',
    tipKey: 'mc_settings_heat_bars_desc',
    control: 'pill',
    rerender: true,
  },

  {
    // Inventory emotes (yours and every other sender's) render as images.
    // Off = the plain word, exactly as it went over the wire. Channel/global
    // pools are unaffected — those render for the whole platform anyway.
    key: 'renderInventoryEmotes',
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'display',
    section: 'cosmetics',
    sectionKey: 'btn_settings_cosmetics',
    labelKey: 'mc_settings_render_inventory_emotes',
    tipKey: 'mc_settings_render_inventory_emotes_desc',
    control: 'pill',
    alias: 'personal inventory emotes render',
    rerender: true,
  },
  {
    // A 7tv subscriber's personal emotes (the per-user set they carry) draw in their own lines.
    // Off = plain words, and the ext stops asking 7tv for those sets at all. Same label and default
    // as the desktop app's personal_emotes; heatsync/channel/global emotes are unaffected.
    key: 'personalEmotes',
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'display',
    section: 'cosmetics',
    sectionKey: 'btn_settings_cosmetics',
    labelKey: 'mc_settings_personal_emotes',
    tipKey: 'mc_settings_personal_emotes_desc',
    control: 'pill',
    alias: 'personal emote set seventv 7tv subscriber',
    rerender: true,
  },
  {
    key: 'hs_show_pronouns',
    basic: true,
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'display',
    section: 'cosmetics',
    sectionKey: 'btn_settings_cosmetics',
    labelKey: 'mc_settings_show_pronouns',
    tipKey: 'mc_settings_show_pronouns_desc',
    control: 'pill',
    runtimeVar: 'pronounsEnabled',
  },

  // ── display / accessibility ───────────────────────────────────────────
  {
    // How much of the chat a screen reader says out loud (multichat/sr-announce.js). The message
    // list is a polite live region, so on a busy channel `all` is a firehose: `mentions` silences
    // it and says only the lines that @ you, through a separate region. `all` is how it always was.
    key: 'hs_sr_announce',
    basic: true, // whoever needs it can't be expected to dig through "show all" to find it
    type: 'enum',
    default: 'all',
    scope: 'local',
    category: 'display',
    section: 'accessibility',
    sectionKey: 'lib_sec_accessibility',
    labelKey: 'mc_settings_sr_announce',
    tipKey: 'mc_settings_sr_announce_desc',
    control: 'select',
    alias: 'screen reader aria live announce read aloud nvda jaws voiceover orca accessibility blind quiet',
    apply: 'srAnnounce',
    applyOnLoad: true,
    options: [
      { value: 'all', label: 'all messages', labelKey: 'lib_opt_sr_all' },
      { value: 'mentions', label: 'mentions only', labelKey: 'lib_opt_sr_mentions' },
      { value: 'off', label: 'off', labelKey: 'mc_cm_off' },
    ],
  },

  // ── chat / input ──────────────────────────────────────────────────────
  {
    // Whether your inventory feeds tab-complete / inline suggestions. Off, a
    // name that lives only in your inventory stops being offered; names the
    // channel or globals also define still complete.
    key: 'suggestInventoryEmotes',
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'chat',
    section: 'input',
    sectionKey: 'btn_settings_input',
    labelKey: 'mc_settings_suggest_inventory_emotes',
    tipKey: 'mc_settings_suggest_inventory_emotes_desc',
    control: 'pill',
    alias: 'personal inventory emotes tab complete autocomplete',
  },
  {
    // Match emotes regardless of capitalisation ('pogchamp' draws PogChamp). Off = case is exact.
    // The same switch as the site's; the emote-refs builder reads it live through its probe.
    key: 'caseInsensitiveEmotes',
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'chat',
    section: 'input',
    sectionKey: 'btn_settings_input',
    labelKey: 'mc_settings_case_insensitive_emotes',
    tipKey: 'mc_settings_case_insensitive_emotes_desc',
    control: 'pill',
    alias: 'case sensitive capitalization uppercase lowercase emote names match',
  },
  {
    // Tab on a word opens the ranked suggestion list above the composer (the
    // same list ":kek" pops) instead of completing in place. Arrows move, Tab
    // or Enter takes the highlighted emote, Esc closes. Off keeps the classic
    // in-place Tab cycle. Read per keypress in input.js, so no applier.
    key: 'tabOpensEmoteList',
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'chat',
    section: 'input',
    sectionKey: 'btn_settings_input',
    labelKey: 'mc_settings_tab_list',
    tipKey: 'mc_settings_tab_list_desc',
    control: 'pill',
    alias: 'tab complete autocomplete dropdown list suggestions popup',
  },
  {
    // The `:` list only (emote-law-offer.js findEmoteMatches → the law's emojiFirst / emojiOnly): emoji first
    // puts every emoji above the emotes, each part in the law's order; emoji only drops the emotes. Tab and
    // the picker search keep the one order. Bridged to heatsync.org's colonListOrder (server/lib/settings-bridge.ts).
    key: 'colonListOrder',
    type: 'enum',
    default: 'emotes',
    scope: 'sync',
    category: 'chat',
    section: 'input',
    sectionKey: 'btn_settings_input',
    labelKey: 'mc_settings_colon_list',
    tipKey: 'mc_settings_colon_list_desc',
    control: 'select',
    alias: 'colon emoji emote order list first',
    options: [
      { value: 'emotes', label: 'emotes first', labelKey: 'lib_opt_colon_emotes' },
      { value: 'emoji', label: 'emoji first', labelKey: 'lib_opt_colon_emoji' },
      { value: 'emojiOnly', label: 'emoji only', labelKey: 'lib_opt_colon_emoji_only' },
    ],
  },
  {
    key: 'wysiwygEnabled',
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'chat',
    section: 'input',
    sectionKey: 'btn_settings_input',
    labelKey: 'mc_settings_input_preview',
    tipKey: 'mc_settings_input_preview_desc',
    control: 'pill',
    alias: 'wysiwyg',
    runtimeVar: 'wysiwygEnabled',
    apply: 'rebuildInput',
    migrate: 'wysiwygDefaultOn_v1',
    // the emote picker's retired panel stored the same switch as emoteWysiwyg
    legacy: (ui) => (typeof ui.emoteWysiwyg === 'boolean' ? ui.emoteWysiwyg : undefined),
  },
  {
    key: 'viMode',
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'chat',
    section: 'input',
    sectionKey: 'btn_settings_input',
    labelKey: 'mc_settings_vi_mode',
    tipKey: 'mc_settings_vi_mode_desc',
    control: 'pill',
    alias: 'vi',
    runtimeVar: 'viModeEnabled',
    apply: 'viMode',
  },
  {
    // Up/Down in the composer bring back what you sent. On: the list also survives a reload,
    // kept in chrome.storage.local only (sent-history.js). Off: this page only, nothing stored.
    // sent-history.js watches this key itself, so there is no applier.
    key: 'hs_remember_sent',
    basic: true,
    type: 'bool',
    default: true,
    scope: 'local',
    category: 'chat',
    section: 'input',
    sectionKey: 'btn_settings_input',
    labelKey: 'mc_settings_remember_sent',
    tipKey: 'mc_settings_remember_sent_desc',
    control: 'pill',
    alias: 'history up down arrow recall sent messages privacy',
  },
  {
    // Signed out of heatsync, a send files its emote picks (or the day's hello) with heatsync.org so other
    // heatsync apps draw them and mark the name (emote-ticket-send.js). Off: nothing is filed and the line
    // leaves exactly as typed. Device only, read from storage at each send, so there is no applier.
    key: 'hs_share_emotes',
    basic: true,
    type: 'bool',
    default: true,
    scope: 'local',
    category: 'chat',
    section: 'input',
    sectionKey: 'btn_settings_input',
    labelKey: 'mc_settings_share_emotes',
    tipKey: 'mc_settings_share_emotes_desc',
    control: 'pill',
    alias: 'privacy ticket hello signed out send tell',
  },
  {
    // Default off, as the composer has always been. Read at build time of the composer and
    // pushed live by the applier, so it takes effect without a reload.
    key: 'hs_spellcheck',
    type: 'bool',
    default: false,
    scope: 'local',
    category: 'chat',
    section: 'input',
    sectionKey: 'btn_settings_input',
    labelKey: 'mc_settings_spellcheck',
    tipKey: 'mc_settings_spellcheck_desc',
    control: 'pill',
    alias: 'spell check squiggle typo red underline',
    apply: 'spellcheck',
    applyOnLoad: true,
  },
  {
    // Your own slash commands (`/gg` → `good game {1}`): name → text. Edited in its own block under
    // chat › input (user-commands-ui.js); the rules are the site's shared/user-commands.ts, which the reader
    // (user-commands.js) applies, so a damaged list expands nothing. This device only, like the site's: a list
    // you built, so "reset to defaults" keeps it. 200 commands of 500 characters stay far under the cap.
    key: 'hs_user_commands',
    type: 'json',
    default: {},
    scope: 'local',
    category: 'chat',
    section: 'input',
    sectionKey: 'btn_settings_input',
    labelKey: 'mc_usercmd_title',
    tipKey: 'mc_usercmd_hint',
    control: 'custom',
    alias: 'slash commands shortcuts macros text expansion custom your own',
    maxLen: 300000,
    noReset: true,
  },

  // ── chat / messages ───────────────────────────────────────────────────
  {
    key: 'linksEnabled',
    basic: true, // day-one row — shows in the default (basic) settings view
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'chat',
    section: 'messages',
    sectionKey: 'lib_sec_messages',
    labelKey: 'mc_settings_clickable_links',
    tipKey: 'mc_settings_clickable_links_desc',
    control: 'pill',
    alias: 'links',
    runtimeVar: 'linksEnabled',
    rerender: true,
  },

  {
    key: 'linkPreviewsEnabled',
    basic: true,
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'chat',
    section: 'messages',
    sectionKey: 'lib_sec_messages',
    labelKey: 'mc_settings_link_previews',
    tipKey: 'mc_settings_link_previews_desc',
    control: 'pill',
    alias: 'linkpreviews',
    runtimeVar: 'linkPreviewsEnabled',
  },
  {
    key: 'mediaEmbedsEnabled',
    basic: true, // day-one row — shows in the default (basic) settings view
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'chat',
    section: 'messages',
    sectionKey: 'lib_sec_messages',
    labelKey: 'mc_settings_media_embeds',
    tipKey: 'mc_settings_media_embeds_desc',
    control: 'pill',
    alias: 'mediaembeds',
    runtimeVar: 'mediaEmbedsEnabled',
    rerender: true,
  },
  {
    // Which image and video links turn into pictures in chat and the feed (multichat/ext-images.js): the
    // site's `extImagesMode`. Defaults to `all`, how the extension always drew them (a picture from another
    // host goes through heatsync.org's proxy); the site's default is `trusted`. This device only, as the site's.
    key: 'hs_ext_images',
    type: 'enum',
    default: 'all',
    scope: 'local',
    category: 'chat',
    section: 'messages',
    sectionKey: 'lib_sec_messages',
    labelKey: 'mc_settings_ext_images',
    tipKey: 'mc_settings_ext_images_desc',
    control: 'sizebtns',
    alias: 'extimagesmode external images pictures links hosts trusted strangers',
    rerender: true,
    dependsOn: { key: 'mediaEmbedsEnabled' },
    options: [
      { value: 'off', label: 'off', labelKey: 'mc_cm_off' },
      { value: 'trusted', label: 'trusted', labelKey: 'lib_opt_ext_images_trusted' },
      { value: 'all', label: 'all', labelKey: 'lib_opt_ext_images_all' },
    ],
  },
  {
    key: 'hs_auto_claim_points',
    basic: true,
    type: 'bool',
    default: true,
    scope: 'local',
    category: 'chat',
    section: 'messages',
    sectionKey: 'lib_sec_messages',
    labelKey: 'mc_settings_auto_claim',
    tipKey: 'mc_settings_auto_claim_desc',
    control: 'pill',
    alias: 'autoclaim',
    runtimeVar: 'autoClaimPoints',
    apply: 'autoClaim',
    applyOnLoad: true,
    firstRunPersist: true,
  },
  {
    key: 'hs_dim_timeouts',
    type: 'bool',
    default: true,
    scope: 'local',
    category: 'chat',
    section: 'messages',
    sectionKey: 'lib_sec_messages',
    labelKey: 'mc_settings_dim_timeouts',
    tipKey: 'mc_settings_dim_timeouts_desc',
    control: 'pill',
    alias: 'dimtimeouts',
    runtimeVar: 'dimTimeouts',
  },
  {
    // A red line under the last row you read, set when you leave a tab (or the page goes to the
    // background) at its newest row; alt l jumps to it (multichat/read-line.js). On, like the
    // site's, the desktop app's and the terminal's `read line`. This device only, as theirs.
    key: 'hs_read_line',
    type: 'bool',
    default: true,
    scope: 'local',
    category: 'chat',
    section: 'messages',
    sectionKey: 'lib_sec_messages',
    labelKey: 'mc_settings_read_line',
    tipKey: 'mc_settings_read_line_desc',
    control: 'pill',
    alias: 'readline read line marker unread where i left off bookmark',
    apply: 'readLine',
  },

  // ── chat / privacy ────────────────────────────────────────────────────
  {
    key: 'anonChat',
    // twitch's gql typing/presence is the only signal it suppresses
    hosts: ['twitch'],
    basic: true,
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'chat',
    section: 'privacy',
    sectionKey: 'welcome_privacy',
    labelKey: 'mc_settings_anon_chat_twitch',
    tipKey: 'mc_settings_anon_chat_desc',
    control: 'pill',
  },
  {
    // streamer.js: whisper and dm words, previews, pictures, popup text and sounds held back. This
    // browser only (a phone must not go quiet because the desktop is live), so scope:'local' and
    // never in the settings sync. noReset: a reset of preferences must never un-hold a live stream.
    key: 'hs_streamer_mode',
    basic: true,
    type: 'bool',
    default: false,
    scope: 'local',
    category: 'chat',
    section: 'privacy',
    sectionKey: 'welcome_privacy',
    labelKey: 'mc_settings_streamer_mode',
    tipKey: 'mc_settings_streamer_mode_desc',
    control: 'pill',
    alias: 'streamer',
    apply: 'streamer', // run once by loadAllSettings after hydration, not in its applier pass
    noReset: true,
  },
  {
    key: 'hs_streamer_sounds',
    type: 'bool',
    default: false,
    scope: 'local',
    category: 'chat',
    section: 'privacy',
    sectionKey: 'welcome_privacy',
    labelKey: 'mc_settings_streamer_sounds',
    tipKey: 'mc_settings_streamer_sounds_desc',
    control: 'pill',
    alias: 'streamersounds',
    noReset: true,
  },

  // ── chat / native chat — the platform's own chat input + messages ─────
  // Consumed by heatsync-button.js + autocomplete-hook.js (via the
  // localStorage mirror) — same ui_settings keys the picker popup writes.

  // ── notifs / inline notifications ─────────────────────────────────────
  {
    key: 'streamEventTabHighlight',
    basic: true,
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'notifs',
    sectionKey: 'mc_settings_twitch_events',
    labelKey: 'mc_settings_stream_tab_highlight',
    control: 'pill',
    runtimeVar: 'streamEventTabHighlight',
  },
  {
    key: 'inlineNotifs',
    basic: true,
    type: 'boolmap',
    scope: 'sync',
    category: 'notifs',
    sectionKey: 'mc_settings_inline_notifs',
    labelKey: 'mc_settings_inline_notifs',
    control: 'pill',
    runtimeVar: 'inlineNotifs',
    default: { op: true, mop: true, re: true, moment: true },
    options: [
      {
        value: 'op',
        default: true,
        tag: '[OP]',
        color: 'var(--hs-red)',
        borderColor: 'var(--hs-red)',
        labelKey: 'mc_settings_notif_op',
        tipKey: 'mc_settings_notif_op_desc',
      },
      {
        value: 'mop',
        default: true,
        tag: '[OP]',
        color: 'var(--hs-magenta)',
        borderColor: 'var(--hs-magenta)',
        labelKey: 'mc_settings_notif_op_reply',
        tipKey: 'mc_settings_notif_op_reply_desc',
      },
      {
        value: 're',
        default: true,
        tag: '[RE]',
        color: 'var(--hs-cyan)',
        borderColor: 'var(--hs-cyan)',
        labelKey: 'mc_settings_notif_re',
        tipKey: 'mc_settings_notif_re_desc',
      },
      {
        value: 'moment',
        default: true,
        tag: '[🔥]',
        color: 'var(--hs-fg)',
        borderColor: 'var(--hs-fg)',
        labelKey: 'mc_settings_notif_moment',
        tipKey: 'mc_settings_notif_moment_desc',
      },
    ],
  },

  // ── notifs / stream events (twitch + youtube) ─────────────────────────
  {
    key: 'hermesEvents',
    basic: true,
    type: 'boolmap',
    scope: 'sync',
    category: 'notifs',
    sectionKey: 'mc_settings_twitch_events',
    labelKey: 'mc_settings_twitch_events',
    control: 'pill',
    runtimeVar: 'hermesToggles',
    default: {
      online: true,
      offline: false,
      gameSwitch: true,
      raid: true,
      hype: true,
      sub: true,
      redeem: true,
      pred: true,
      poll: true,
      ytSuperchat: true,
      ytSupersticker: true,
      ytMembership: true,
      ytMilestone: true,
      ytGiftMemberships: true,
    },
    options: [
      {
        value: 'online',
        default: true,
        color: 'var(--hs-red)',
        labelKey: 'mc_settings_evt_online',
        tipKey: 'mc_settings_evt_online_desc',
      },
      {
        value: 'offline',
        default: false,
        color: 'var(--hs-fg)',
        labelKey: 'mc_settings_evt_offline',
        tipKey: 'mc_settings_evt_offline_desc',
      },
      {
        value: 'gameSwitch',
        default: true,
        color: 'var(--hs-yellow)',
        labelKey: 'mc_settings_evt_game_switch',
        tipKey: 'mc_settings_evt_game_switch_desc',
      },
      {
        value: 'raid',
        default: true,
        color: HS_PLAT_COLORS.twitch,
        labelKey: 'mc_settings_raids',
        tipKey: 'mc_settings_raids_desc',
      },
      {
        value: 'hype',
        default: true,
        color: 'var(--hs-fg)',
        labelKey: 'mc_settings_hype_trains',
        tipKey: 'mc_settings_hype_trains_desc',
      },
      {
        value: 'sub',
        default: true,
        color: 'var(--hs-green)',
        labelKey: 'mc_settings_gift_subs',
        tipKey: 'mc_settings_gift_subs_desc',
      },
      {
        value: 'redeem',
        default: true,
        color: 'var(--hs-cyan)',
        labelKey: 'mc_settings_redeems',
        tipKey: 'mc_settings_redeems_desc',
      },
      {
        value: 'pred',
        default: true,
        color: 'var(--hs-fg)',
        labelKey: 'mc_settings_prediction_banner',
        tipKey: 'mc_settings_prediction_banner_desc',
      },
      {
        value: 'poll',
        default: true,
        color: 'var(--hs-green)',
        labelKey: 'mc_settings_poll_banner',
        tipKey: 'mc_settings_poll_banner_desc',
      },
      // the five youtube paid events are ONE row (MERGED_ROWS.ytPaid), drawn here; each flag stays stored and synced
      { value: 'ytSuperchat', default: true, color: 'var(--hs-yellow)', merged: 'ytPaid' },
      { value: 'ytSupersticker', default: true, color: 'var(--hs-red)', noRow: true },
      { value: 'ytMembership', default: true, color: 'var(--hs-green)', noRow: true },
      { value: 'ytMilestone', default: true, color: 'var(--hs-cyan)', noRow: true },
      { value: 'ytGiftMemberships', default: true, color: 'var(--hs-red)', noRow: true },
    ],
  },

  // ── notifs / on @mention ──────────────────────────────────────────────
  {
    key: 'hs_notifications',
    basic: true, // day-one row — shows in the default (basic) settings view
    type: 'bool',
    default: false,
    scope: 'local',
    category: 'notifs',
    section: 'when you get @mentioned',
    sectionKey: 'lib_sec_mentioned',
    labelKey: 'mc_settings_browser_notification',
    tipKey: 'mc_settings_browser_notification_desc',
    control: 'pill',
    apply: 'notifPermission',
  },
  // push + went-live toasts: opt-in and pickable, the site's model (see background/08-diag-push.js).
  // the push switch is the click that subscribes; nothing else ever does
  {
    key: 'hs_push_on',
    basic: true,
    type: 'bool',
    default: false,
    scope: 'local',
    category: 'notifs',
    section: 'alerts',
    sectionKey: 'lib_sec_alerts',
    labelKey: 'mc_set_push',
    tipKey: 'mc_set_push_desc',
    control: 'pill',
    alias: 'push notifications subscribe',
    apply: 'pushToggle',
    chromeOnly: true, // firefox has no push api in an extension; its live socket covers it
  },
  // went-live toasts: every channel, or only the ones picked in each tab's edit panel
  // (the same list the site's going-live push uses: hs_golive_picks is a cache of it)
  {
    key: 'hs_golive_mode',
    basic: true,
    type: 'enum',
    default: 'all',
    scope: 'local',
    category: 'notifs',
    section: 'alerts',
    sectionKey: 'lib_sec_alerts',
    labelKey: 'mc_set_golive',
    tipKey: 'mc_set_golive_desc',
    control: 'select',
    alias: 'went live toast going live pick channels',
    apply: 'goLiveMode',
    options: [
      { value: 'all', label: 'all channels', labelKey: 'mc_set_golive_all' },
      { value: 'picked', label: 'only picked channels', labelKey: 'mc_set_golive_picked' },
    ],
  },
  // what the push may tell you about: the account's own switches (the site's "notify me for"), kept on the account
  // by PUT /api/push/preferences; hs_push_* here are a cache of them, refreshed at sign-in (background/08-diag-push.js)
  {
    key: 'hs_push_mentions',
    type: 'bool',
    default: true,
    scope: 'local',
    category: 'notifs',
    section: 'alerts',
    sectionKey: 'lib_sec_alerts',
    labelKey: 'mc_set_push_mentions',
    control: 'pill',
    alias: 'push notify me for mentions',
    apply: 'pushPref',
    pushKey: 'mentions_enabled',
    dependsOn: { key: 'hs_push_on' },
    chromeOnly: true,
  },
  {
    key: 'hs_push_dms',
    type: 'bool',
    default: true,
    scope: 'local',
    category: 'notifs',
    section: 'alerts',
    sectionKey: 'lib_sec_alerts',
    labelKey: 'mc_set_push_dms',
    control: 'pill',
    alias: 'push notify me for dms',
    apply: 'pushPref',
    pushKey: 'dms_enabled',
    dependsOn: { key: 'hs_push_on' },
    chromeOnly: true,
  },
  {
    key: 'hs_push_live',
    type: 'bool',
    default: true,
    scope: 'local',
    category: 'notifs',
    section: 'alerts',
    sectionKey: 'lib_sec_alerts',
    labelKey: 'mc_set_push_live',
    control: 'pill',
    alias: 'push notify me for going live',
    apply: 'pushPref',
    pushKey: 'going_live_enabled',
    dependsOn: { key: 'hs_push_on' },
    chromeOnly: true,
  },
  {
    key: 'hs_push_streamer',
    type: 'bool',
    default: false,
    scope: 'local',
    category: 'notifs',
    section: 'alerts',
    sectionKey: 'lib_sec_alerts',
    labelKey: 'mc_set_push_streamer',
    control: 'pill',
    alias: 'push notify me for streamer events',
    apply: 'pushPref',
    pushKey: 'streamer_events_enabled',
    dependsOn: { key: 'hs_push_on' },
    chromeOnly: true,
  },
  // the site's own test (POST /api/push/test): one push to the devices the account holds; a button, not a value
  {
    key: 'hs_push_test',
    type: 'bool',
    default: false,
    scope: 'local',
    category: 'notifs',
    section: 'alerts',
    sectionKey: 'lib_sec_alerts',
    labelKey: 'mc_set_push_test',
    tipKey: 'mc_set_push_test_tip',
    control: 'custom',
    alias: 'push test notification send try',
    dependsOn: { key: 'hs_push_on' },
    chromeOnly: true,
    noReset: true,
  },
  {
    key: 'mentionTitleFlash',
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'notifs',
    section: 'when you get @mentioned',
    sectionKey: 'lib_sec_mentioned',
    labelKey: 'mc_settings_tab_title_flash',
    tipKey: 'mc_settings_tab_title_flash_desc',
    control: 'pill',
  },
  {
    key: 'mentionSound',
    basic: true,
    type: 'enum',
    default: 'ping',
    scope: 'sync',
    category: 'notifs',
    section: 'when you get @mentioned',
    sectionKey: 'lib_sec_mentioned',
    labelKey: 'mc_settings_mention_sound',
    tipKey: 'mc_settings_mention_sound_desc',
    control: 'select',
    alias: 'mentionsound ping blip knock chime audio custom file',
    apply: 'mentionSoundPick',
    syncSilent: true,
    // the first four are the built-in presets (SFX_PRESETS in multichat/sounds.js,
    // pinned by tests/chat-sounds.test.js); 'custom' plays the file picked on this device
    options: [
      { value: 'ping', label: 'ping', labelKey: 'mc_set_snd_ping' },
      { value: 'blip', label: 'blip', labelKey: 'mc_set_snd_blip' },
      { value: 'knock', label: 'knock', labelKey: 'mc_set_snd_knock' },
      { value: 'chime', label: 'chime', labelKey: 'mc_set_snd_chime' },
      { value: 'custom', label: 'my file', labelKey: 'mc_sfx_opt_file' },
    ],
  },
  {
    // Name of the file picked for the @mention sound. The bytes never sync or
    // export — they sit in chrome.storage.local on the device that picked them
    // (hs_sfx_mention); only this label travels. Emptying it (remove, or
    // reset to defaults) deletes the file. Rendered by sound-ui.js, not auto.
    key: 'mentionSoundName',
    basic: true,
    type: 'text',
    default: '',
    scope: 'sync',
    category: 'notifs',
    section: 'when you get @mentioned',
    sectionKey: 'lib_sec_mentioned',
    labelKey: 'mc_settings_mention_sound_file',
    tipKey: 'mc_sfx_note',
    control: 'custom',
    alias: 'mentionsoundfile upload audio mp3 wav ogg custom sound file',
    apply: 'mentionSoundFile',
    syncSilent: true,
    maxLen: 60,
  },
  {
    key: 'mentionSoundVolume',
    basic: true, // day-one row — shows in the default (basic) settings view
    type: 'range',
    default: 0,
    scope: 'sync',
    category: 'notifs',
    section: 'when you get @mentioned',
    sectionKey: 'lib_sec_mentioned',
    labelKey: 'mc_settings_mention_volume',
    tipKey: 'mc_settings_mention_volume_desc',
    control: 'range',
    alias: 'mentionsoundvolume',
    apply: 'mentionPing',
    displayScale: 100,
    syncSilent: true,
    options: { min: 0, max: 1, step: 0.05 },
    // silent until someone turns it up (it was 0.3), like twitch, 7tv and ffz. no migrate: ui_settings only holds
    // a volume someone moved the slider to, so a stored value is a choice and stays; nothing is seeded
  },
  {
    // The @mention sound only ever played while this window was in the background;
    // highlight-rule sounds always play. 'away' is that old behaviour (the default).
    key: 'mentionSoundWhen',
    basic: true,
    type: 'enum',
    default: 'away',
    scope: 'sync',
    category: 'notifs',
    section: 'when you get @mentioned',
    sectionKey: 'lib_sec_mentioned',
    labelKey: 'mc_settings_mention_sound_when',
    tipKey: 'mc_settings_mention_sound_when_desc',
    control: 'select',
    alias: 'mentionsoundwhen away focused always sound play',
    options: [
      { value: 'away', label: "only when i'm away", labelKey: 'mc_set_msw_away' },
      { value: 'always', label: 'always', labelKey: 'mc_set_msw_always' },
    ],
  },

  // ── notifs / cross-platform follow ────────────────────────────────────
  {
    key: 'crossFollowKick',
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'notifs',
    section: 'cross-platform follow',
    sectionKey: 'lib_sec_cross_follow',
    label: 'also follow on kick',
    merged: 'followBoth', // one switch over this key and crossFollowTwitch
  },
  {
    // no row of its own: the follow row (MERGED_ROWS.followBoth) writes it with crossFollowKick
    key: 'crossFollowTwitch',
    noRow: true,
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'notifs',
    section: 'cross-platform follow',
    sectionKey: 'lib_sec_cross_follow',
    label: 'also follow on twitch',
  },

  // ── mod / mod toolbar ─────────────────────────────────────────────────
  // Hover actions on chat rows when you mod the channel. Option tags are
  // the button glyphs (rendered orange, matching the toolbar itself);
  // MOD_BUTTON_CATALOG in mod-toolbar.js keeps the action wiring — ids are the
  // contract between the two.
  {
    key: 'hs_mod_toolbar_buttons',
    type: 'multiselect',
    default: [],
    scope: 'local',
    category: 'mod',
    section: 'mod toolbar',
    sectionKey: 'lib_sec_mod_toolbar',
    labelKey: 'mc_settings_mod_toolbar_buttons',
    tipKey: 'mc_settings_mod_toolbar_buttons_desc',
    control: 'pill',
    runtimeVar: 'modToolbarButtons',
    apply: 'modToolbar',
    applyOnLoad: true,
    options: [
      { value: 'delete_message', tag: 'x', labelKey: 'mc_settings_mod_btn_delete' },
      { value: 'timeout_1m', tag: '1m', labelKey: 'mc_settings_mod_btn_timeout_1m' },
      { value: 'timeout_10m', tag: '10m', labelKey: 'mc_settings_mod_btn_timeout_10m' },
      { value: 'timeout_1h', tag: '1h', labelKey: 'mc_settings_mod_btn_timeout_1h' },
      { value: 'timeout_24h', tag: '24h', labelKey: 'mc_settings_mod_btn_timeout_24h' },
      { value: 'timeout_7d', tag: '7d', labelKey: 'mc_settings_mod_btn_timeout_7d' },
      { value: 'purge', tagKey: 'mc_mtb_l_purge', labelKey: 'mc_settings_mod_btn_purge' },
      { value: 'ban', tag: '⊘', labelKey: 'mc_settings_mod_btn_ban' },
      { value: 'unban', tag: '✓', labelKey: 'mc_settings_mod_btn_unban' },
      { value: 'blocked_terms', tagKey: 'mc_mtb_l_bt', labelKey: 'mc_settings_mod_btn_blocked_terms' },
      { value: 'mod_tools', tagKey: 'mc_mtb_l_mt', labelKey: 'mc_ms_title' },
    ],
  },

  {
    key: 'modConfirmBan',
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'mod',
    section: 'mod toolbar',
    sectionKey: 'lib_sec_mod_toolbar',
    labelKey: 'mc_settings_confirm_ban',
    tipKey: 'mc_settings_confirm_ban_desc',
    control: 'pill',
    runtimeVar: 'modConfirmBan',
    applyOnLoad: true,
  },
  {
    key: 'modBanReasons',
    type: 'text',
    default: '',
    maxLen: 4096, // the website's box holds the same: the two are one list
    scope: 'sync',
    category: 'mod',
    section: 'mod toolbar',
    sectionKey: 'lib_sec_mod_toolbar',
    labelKey: 'mc_settings_ban_reasons',
    tipKey: 'mc_settings_ban_reasons_desc',
    control: 'textarea',
    runtimeVar: 'modBanReasons',
    applyOnLoad: true,
  },

  // set when the account's privacy values were read (background/08-diag-push.js accountPrefsRefresh): until then the
  // rows would show the defaults as if they were the account's, so they say "couldn't load" instead (as the site's do)
  {
    key: 'hs_acct_loaded',
    type: 'bool',
    default: false,
    scope: 'local',
    category: 'filters',
    section: 'privacy',
    sectionKey: 'lib_sec_privacy',
    labelKey: 'mc_set_priv_unloaded',
    control: 'pill',
    noRow: true,
    noReset: true,
  },
  // ── filters / privacy — the account's privacy switches (the site's settings › safety › privacy) ──
  // kept on the account by PUT /api/settings { patches } (NOT PATCH /api/user/settings: that route drops them);
  // hs_* here is a cache of them, refreshed at sign-in (background/08-diag-push.js accountPrefsRefresh).
  // account: true = the rows are not drawn signed out (there is no account to hold them)
  {
    key: 'hs_public_cross_platform',
    type: 'bool',
    default: false,
    scope: 'local',
    category: 'filters',
    section: 'privacy',
    sectionKey: 'lib_sec_privacy',
    labelKey: 'mc_set_priv_public',
    tipKey: 'mc_set_priv_public_desc',
    control: 'pill',
    alias: 'privacy public cross platform id',
    apply: 'accountPref',
    accountKey: 'public_cross_platform',
    account: true,
    accountFirst: true,
    noReset: true, // the account's, not this device's: a reset here would only repaint them
  },
  {
    key: 'hs_hide_chatter_stats',
    type: 'bool',
    default: false,
    scope: 'local',
    category: 'filters',
    section: 'privacy',
    sectionKey: 'lib_sec_privacy',
    labelKey: 'mc_set_priv_stats',
    tipKey: 'mc_set_priv_stats_desc',
    control: 'pill',
    alias: 'privacy hide chatter stats wrapped',
    apply: 'accountPref',
    accountKey: 'hide_chatter_stats',
    account: true,
    noReset: true, // the account's, not this device's: a reset here would only repaint them
  },
  {
    key: 'hs_hide_chat_logs',
    type: 'bool',
    default: false,
    scope: 'local',
    category: 'filters',
    section: 'privacy',
    sectionKey: 'lib_sec_privacy',
    labelKey: 'mc_set_priv_logs',
    tipKey: 'mc_set_priv_logs_desc',
    control: 'pill',
    alias: 'privacy hide lines chat logs',
    apply: 'accountPref',
    accountKey: 'hide_chat_logs',
    account: true,
    noReset: true, // the account's, not this device's: a reset here would only repaint them
  },
  {
    key: 'hs_delist_channel_logs',
    type: 'bool',
    default: false,
    scope: 'local',
    category: 'filters',
    section: 'privacy',
    sectionKey: 'lib_sec_privacy',
    labelKey: 'mc_set_priv_delist',
    tipKey: 'mc_set_priv_delist_desc',
    control: 'pill',
    alias: 'privacy delist channel logs',
    apply: 'accountPref',
    accountKey: 'delist_channel_logs',
    account: true,
    noReset: true, // the account's, not this device's: a reset here would only repaint them
  },
  {
    key: 'hs_own_name_alerts',
    type: 'bool',
    default: true,
    scope: 'local',
    category: 'filters',
    section: 'privacy',
    sectionKey: 'lib_sec_privacy',
    labelKey: 'mc_set_priv_ownname',
    tipKey: 'mc_set_priv_ownname_desc',
    control: 'pill',
    alias: 'privacy own name said your name lines keep',
    apply: 'accountPref',
    accountKey: 'ownNameAlerts',
    account: true,
    noReset: true, // the account's, not this device's: a reset here would only repaint them
  },

  // ── filters / content — per-viewer content-warning emote filters ──────
  // local bool + server PATCH with rollback; every category is hidden
  // by default, so `default` resets them (switching off needs no age check)
  {
    key: 'viewer_show_sexual',
    basic: true,
    type: 'bool',
    default: false,
    scope: 'local',
    category: 'filters',
    section: 'content',
    sectionKey: 'lib_sec_content',
    labelKey: 'mc_settings_show_sexual',
    tipKey: 'mc_settings_show_sexual_desc',
    control: 'pill',
    apply: 'cwServerPatch',
    syncSilent: true,
    cw: { stateKey: 'sexual', serverBody: 'show_sexual_emotes', noun: 'sexual emotes setting' },
  },
  {
    key: 'viewer_show_gore',
    basic: true,
    type: 'bool',
    default: false,
    scope: 'local',
    category: 'filters',
    section: 'content',
    sectionKey: 'lib_sec_content',
    labelKey: 'mc_settings_show_gore',
    tipKey: 'mc_settings_show_gore_desc',
    control: 'pill',
    apply: 'cwServerPatch',
    syncSilent: true,
    cw: { stateKey: 'gore', serverBody: 'show_gore_emotes', noun: 'gore emotes setting' },
  },
  {
    key: 'viewer_show_drug',
    basic: true,
    type: 'bool',
    default: false,
    scope: 'local',
    category: 'filters',
    section: 'content',
    sectionKey: 'lib_sec_content',
    labelKey: 'mc_settings_show_drug',
    tipKey: 'mc_settings_show_drug_desc',
    control: 'pill',
    apply: 'cwServerPatch',
    syncSilent: true,
    cw: { stateKey: 'drug', serverBody: 'show_drug_emotes', noun: 'drugs setting' },
  },
  {
    key: 'viewer_show_hate',
    basic: true,
    type: 'bool',
    default: false,
    scope: 'local',
    category: 'filters',
    section: 'content',
    sectionKey: 'lib_sec_content',
    labelKey: 'mc_settings_show_hate',
    tipKey: 'mc_settings_show_hate_desc',
    control: 'pill',
    apply: 'cwServerPatch',
    syncSilent: true,
    cw: { stateKey: 'hate', serverBody: 'show_hate_emotes', noun: 'hate setting' },
  },

  // ── filters / messages — render-time content filters ──────────────────
  // Hidden at render, not dropped from buffers — toggling off un-hides
  // retroactively. Mentions/unread state still counts hidden messages.
  {
    key: 'hideBots',
    basic: true, // day-one row — shows in the default (basic) settings view
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'filters',
    section: 'messages',
    sectionKey: 'lib_sec_messages',
    labelKey: 'mc_settings_hide_bots',
    tipKey: 'mc_settings_hide_bots_desc',
    control: 'pill',
    rerender: true,
  },
  {
    key: 'hideCommands',
    basic: true,
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'filters',
    section: 'messages',
    sectionKey: 'lib_sec_messages',
    labelKey: 'mc_settings_hide_commands',
    tipKey: 'mc_settings_hide_commands_desc',
    control: 'pill',
    rerender: true,
  },
  {
    key: 'hideDuplicates',
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'filters',
    section: 'messages',
    sectionKey: 'lib_sec_messages',
    labelKey: 'mc_settings_hide_duplicates',
    tipKey: 'mc_settings_hide_duplicates_desc',
    control: 'pill',
    rerender: true,
  },
  {
    // The people many others muted in a channel, hidden in that channel (multichat/community-mutes.js,
    // GET /api/community-mutes/:channel, anonymous). Off, like the site's `useCommunityMutes` and the
    // terminal's `community_mutes`. This device only, as theirs; the lists are never stored.
    key: 'hs_community_mutes',
    type: 'bool',
    default: false,
    scope: 'local',
    category: 'filters',
    section: 'messages',
    sectionKey: 'lib_sec_messages',
    labelKey: 'mc_settings_community_mutes',
    tipKey: 'mc_settings_community_mutes_desc',
    control: 'pill',
    alias: 'communitymutes crowd muted many people spam bots hide muted by others',
    apply: 'communityMutes',
  },
  {
    // How many people must have muted a name in a channel before it is hidden there: the site's
    // `communityMuteThreshold` (2 to 500, 25 to start).
    key: 'hs_community_mute_threshold',
    type: 'range',
    default: 25,
    scope: 'local',
    category: 'filters',
    section: 'messages',
    sectionKey: 'lib_sec_messages',
    labelKey: 'mc_settings_community_mute_count',
    tipKey: 'mc_settings_community_mute_count_desc',
    control: 'range',
    alias: 'communitymutethreshold how many people muted',
    apply: 'communityMutes',
    dependsOn: { key: 'hs_community_mutes' },
    options: { min: 2, max: 500, step: 1 },
  },

  // ── filters / rules — per-rule highlight/hide engine ─────────────────
  // Stored as a JSON string in chrome.storage.local (array can be large).
  // Rendered as a custom UI; control:'custom' suppresses the auto row.
  {
    key: 'chatFilterRules',
    type: 'text',
    default: '[]',
    scope: 'local-mirror',
    mirrorKey: 'chat_filter_rules',
    category: 'filters',
    section: 'rules',
    sectionKey: 'lib_sec_rules',
    labelKey: 'mc_settings_filter_rules',
    tipKey: 'mc_settings_filter_rules_desc',
    control: 'custom',
    alias: 'filterrules highlight hide rules',
    apply: 'filterRules',
    applyOnLoad: true,
    maxLen: 524288,
    // a list the user built, like mutes and blocks: "reset to defaults" keeps it
    noReset: true,
  },

  {
    // BTTV-style scroll-wheel volume — not a CSS-hide flag (no `tweak: true`),
    // gated live by the wheel listener reading scrollWheelVolumeEnabled.
    key: 'scrollWheelVolume',
    basic: true,
    type: 'bool',
    default: false,
    scope: 'sync',
    category: 'display',
    section: 'player',
    sectionKey: 'lib_sec_player',
    control: 'pill',
    runtimeVar: 'scrollWheelVolumeEnabled',
    labelKey: 'mc_settings_scroll_wheel_volume',
    tipKey: 'mc_settings_scroll_wheel_volume_desc',
  },

  {
    // Read by src/content/player-volume.js, a content script that runs inside the
    // player frames themselves and reads ui_settings straight from storage —
    // so no runtimeVar/apply here, and it follows a change live via
    // storage.onChanged.
    key: 'channelVolumeMemory',
    basic: true,
    type: 'bool',
    default: true,
    scope: 'sync',
    category: 'display',
    section: 'player',
    sectionKey: 'lib_sec_player',
    control: 'pill',
    labelKey: 'mc_settings_channel_volume',
    tipKey: 'mc_settings_channel_volume_desc',
    alias: 'volume memory channel remember',
  },

  {
    key: 'channelVolumeDefault',
    type: 'range',
    default: 0,
    scope: 'sync',
    category: 'display',
    section: 'player',
    sectionKey: 'lib_sec_player',
    control: 'range',
    labelKey: 'mc_settings_channel_volume_default',
    tipKey: 'mc_settings_channel_volume_default_desc',
    alias: 'default volume new channel starting',
    displayScale: 100,
    syncSilent: true,
    options: { min: 0, max: 1, step: 0.05 },
  },

  // ── mod / native chat ─────────────────────────────────────────────────

  // ── system / tabs ─────────────────────────────────────────────────────
  {
    key: 'hiddenTabs',
    type: 'multiselect',
    default: ['pinned', 'modlog', 'discover'],
    scope: 'sync',
    category: 'system',
    section: 'tabs',
    sectionKey: 'lib_sec_tabs',
    labelKey: 'mc_settings_visible_tabs',
    control: 'pill',
    runtimeVar: 'hiddenTabs',
    apply: 'hiddenTabs',
    invertDisplay: true,
    options: [
      { value: 'feed', labelKey: 'mc_tab_feed' },
      { value: 'discover', labelKey: 'mc_tab_discover' },
      { value: 'whispers', labelKey: 'mc_tab_whispers' },
      { value: 'mentions', labelKey: 'mc_tab_mentions' },
      { value: 'pinned', labelKey: 'mc_tab_pinned' },
      { value: 'modlog', labelKey: 'mc_tab_modlog' },
    ],
  },

  // ── system / language ─────────────────────────────────────────────────
  // Option labels hydrate at runtime from I18N_LOCALE_NAMES (browser-api.js
  // stays the single source of locale display names). The locale applier
  // re-inits i18n live; full UI re-labels on reload (reloadApply chip).
  {
    key: 'hs_ui_locale',
    basic: true, // day-one row — shows in the default (basic) settings view
    type: 'enum',
    default: '',
    scope: 'local',
    category: 'system',
    section: 'language',
    sectionKey: 'lib_sec_language',
    labelKey: 'mc_settings_ui_locale',
    tipKey: 'mc_settings_ui_locale_desc',
    control: 'select',
    apply: 'locale',
    reloadApply: true,
    options: [
      { value: '' },
      { value: 'ar' },
      { value: 'bg' },
      { value: 'cs' },
      { value: 'da' },
      { value: 'de' },
      { value: 'el' },
      { value: 'en' },
      { value: 'es' },
      { value: 'fi' },
      { value: 'fr' },
      { value: 'he' },
      { value: 'hi' },
      { value: 'hu' },
      { value: 'id' },
      { value: 'it' },
      { value: 'ja' },
      { value: 'ko' },
      { value: 'ms' },
      { value: 'nl' },
      { value: 'no' },
      { value: 'pl' },
      { value: 'pt_BR' },
      { value: 'pt_PT' },
      { value: 'ro' },
      { value: 'ru' },
      { value: 'sk' },
      { value: 'sv' },
      { value: 'th' },
      { value: 'tl' },
      { value: 'tr' },
      { value: 'uk' },
      { value: 'vi' },
      { value: 'zh_CN' },
      { value: 'zh_TW' },
    ],
  },

  // ── system / privacy — the install check-in ────────────────────────────
  // Every few minutes the background asks heatsync.org for update + kill-switch
  // info. With this on it also carries a daily-rotating random id, the version,
  // which surfaces were opened and a coarse install age (privacy policy: "the
  // extension check-in"). Off = the same poll, plain: no id, nothing about you.
  // Read by the background (mayCountInstall), so local storage, not ui_settings.
  {
    key: 'hs_checkin',
    basic: true,
    type: 'bool',
    default: true,
    scope: 'local',
    category: 'system',
    section: 'privacy',
    sectionKey: 'mc_settings_sec_privacy',
    labelKey: 'mc_settings_checkin',
    tipKey: 'mc_settings_checkin_desc',
    control: 'pill',
    alias: 'checkin telemetry analytics count install id ping',
  },

  // Plumbing that stays on: no panel toggle (nobody wants chat without tab-complete
  // or the native-chat tap), but the gates still exist in code. Anything stored
  // `false` for these from an older panel is reset on boot (snapshotGates in main-settings.js).
  // ── system / subsystems — heatsync chat on or off, per site ───────────
  // Off = heatsync never mounts there and the page keeps its own chat;
  // decided at boot, so it applies on reload. The other gates (feed,
  // whispers, cosmetics, ...) are no longer the user's: they stay on unless
  // the server health kill-switch (__hsHealth.disabled) turns one off.
  {
    key: 'subsystems',
    type: 'boolmap',
    scope: 'sync',
    category: 'system',
    section: 'subsystems',
    sectionKey: 'mc_settings_subsystems',
    labelKey: 'mc_settings_subsystems',
    apply: 'subsystemToggle',
    control: 'pill',
    default: {
      'overlay-twitch': true,
      'overlay-kick': true,
      'overlay-youtube': true,
    },
    options: [
      // The whole overlay, per site: off = heatsync never mounts there and the page keeps its own chat
      // untouched. Decided once at boot (before anything paints), so there is nothing to hide or give back.
      {
        value: 'overlay-twitch',
        default: true,
        color: HS_PLAT_COLORS.twitch,
        applies: 'reload',
        labelKey: 'mc_settings_sub_overlay_twitch',
        tipKey: 'mc_settings_sub_overlay_desc',
      },
      {
        value: 'overlay-kick',
        default: true,
        color: HS_PLAT_COLORS.kick,
        applies: 'reload',
        labelKey: 'mc_settings_sub_overlay_kick',
        tipKey: 'mc_settings_sub_overlay_desc',
      },
      {
        value: 'overlay-youtube',
        default: true,
        color: HS_PLAT_COLORS.youtube,
        applies: 'reload',
        labelKey: 'mc_settings_sub_overlay_youtube',
        tipKey: 'mc_settings_sub_overlay_desc',
      },
    ],
  },

  // ── system / state — ui state persisted via saveUiSetting, no settings
  // row (control:'custom' suppresses auto-row + search; 'state' section is
  // not in the system subtab's rendered-sections list). declared so the
  // registry stays the single source of truth for every ui_settings key.
  // noReset: these are session state / user data, not preferences — "reset
  // to defaults" must not close the user's tab.
  {
    key: 'activeTab',
    type: 'text',
    default: 'live',
    scope: 'sync',
    category: 'system',
    section: 'state',
    label: 'active tab',
    tip: 'last active multichat tab — restored on load (built-in tab id or channel tab id)',
    control: 'custom',
    maxLen: 128,
    noReset: true,
  },
  {
    key: 'liveChannel',
    type: 'text',
    default: '',
    scope: 'sync',
    category: 'system',
    section: 'state',
    label: 'live tab channel',
    tip: 'live-tab channel override — popout-scoped; empty/null means use the url channel',
    control: 'custom',
    maxLen: 128,
    noReset: true,
  },

  {
    key: 'chatPositionPrevious',
    type: 'enum',
    default: 'right',
    scope: 'sync',
    category: 'system',
    section: 'state',
    label: 'previous chat dock side',
    tip: 'last non-hidden dock side — the \\ hide toggle restores to it',
    control: 'custom',
    options: [{ value: 'right' }, { value: 'bottom' }, { value: 'left' }, { value: 'top' }],
    noReset: true,
  },
  {
    // Paint uids whose name paint this viewer hides. Same key + shape as
    // heatsync.org, managed from the row menu (hide/show <user>'s paint).
    key: 'hiddenPaintUsers',
    type: 'json',
    default: [],
    scope: 'sync',
    category: 'display',
    section: 'cosmetics',
    sectionKey: 'btn_settings_cosmetics',
    label: 'hidden paint users',
    tip: 'users whose name paint you have hidden — toggle via right-click on their name',
    control: 'custom',
    maxLen: 3000,
    // people, not a preference — a display reset must not wipe it (and the
    // wipe would sync to heatsync.org)
    noReset: true,
  },
]

// ── merged rows ───────────────────────────────────────────────────────────
// One row over several stored keys (the 12-24 settings trim). Every stored key stays: its own entry (noRow) or
// its own boolmap option (noRow), still synced and still bridged to the site, so only the CONTROL is one. The
// entry or option that names a row with `merged` is where it draws. read/write/isDefault are pure over `get`
// (a key -> its current value); write returns { storedKey: value } for EVERY key the row sets, and the caller
// writes each through the one write path (setMerged in main-settings.js).

/** the five youtube paid events, as they are stored in the hermesEvents map */
const YT_PAID_FLAGS = ['ytSuperchat', 'ytSupersticker', 'ytMembership', 'ytMilestone', 'ytGiftMemberships']

/**
 * @typedef {Object} MergedRow
 * @property {'bool'|'enum'} type
 * @property {*} default what the row reads on a fresh install
 * @property {string[]} keys the stored keys this row writes (hermesEvents: the five flags inside it)
 * @property {string} labelKey
 * @property {string} tipKey
 * @property {string} [alias] extra search words
 * @property {string} [color] the diamond before a switch row's label
 * @property {SettingOption[]} [options] enum only
 * @property {(get: (key: string) => any) => *} read
 * @property {(value: *, get: (key: string) => any) => Record<string, *>} write
 * @property {(get: (key: string) => any) => boolean} isDefault
 */

/** @type {Readonly<Record<string, MergedRow>>} */
const MERGED_ROWS = Object.freeze({
  // on while any of the five shows a line; a click sets all five the same way, so it is the same state after
  ytPaid: {
    type: 'bool',
    default: true,
    keys: ['hermesEvents'],
    labelKey: 'mc_settings_yt_paid',
    tipKey: 'mc_settings_yt_paid_desc',
    alias: 'youtube super chat super sticker membership member milestone gift memberships paid',
    color: 'var(--hs-yellow)',
    read: (get) => YT_PAID_FLAGS.some((f) => get('hermesEvents')?.[f] === true),
    write: (v, get) => ({
      hermesEvents: { ...get('hermesEvents'), ...Object.fromEntries(YT_PAID_FLAGS.map((f) => [f, v])) },
    }),
    isDefault: (get) => YT_PAID_FLAGS.every((f) => get('hermesEvents')?.[f] === true),
  },
  // off, or on in the chosen clock. Off leaves the chosen clock alone, so turning it back on remembers it
  clock: {
    type: 'enum',
    default: 'off',
    keys: ['timestamps', 'timestampFormat'],
    labelKey: 'mc_settings_timestamps',
    tipKey: 'mc_settings_timestamps_desc',
    alias: 'timestamps time clock 12h 24h am pm',
    options: [
      { value: 'off', labelKey: 'mc_cm_off' },
      { value: '24h', label: '24h' },
      { value: '12h', label: '12h' },
    ],
    read: (get) => (!get('timestamps') ? 'off' : get('timestampFormat') === '12h' ? '12h' : '24h'),
    write: (v) => (v === 'off' ? { timestamps: false } : { timestamps: true, timestampFormat: v }),
    isDefault: (get) => !get('timestamps'),
  },
  // on while either follow is on; a click sets both the same way
  followBoth: {
    type: 'bool',
    default: true,
    keys: ['crossFollowKick', 'crossFollowTwitch'],
    labelKey: 'mc_settings_cross_follow',
    tipKey: 'mc_settings_cross_follow_desc',
    alias: 'cross follow kick twitch both',
    read: (get) => get('crossFollowKick') === true || get('crossFollowTwitch') === true,
    write: (v) => ({ crossFollowKick: v, crossFollowTwitch: v }),
    isDefault: (get) => get('crossFollowKick') === true && get('crossFollowTwitch') === true,
  },
})

/**
 * The writes a merged row's new value comes to, or null when the id or the value is not the row's.
 * @param {string} id
 * @param {*} value
 * @param {(key: string) => any} get
 * @returns {Record<string, *>|null}
 */
function mergedWrites(id, value, get) {
  const row = MERGED_ROWS[id]
  if (!row) return null
  if (row.type === 'bool' ? typeof value !== 'boolean' : !row.options?.some((o) => o.value === value)) return null
  return row.write(value, get)
}

// ── pure validators / helpers ─────────────────────────────────────────────

/**
 * @param {SettingDef} def
 * @param {*} v
 * @returns {boolean}
 */
/**
 * The option list to RENDER for a def, given the current settings.
 *
 * `def.options` is the static union — validateSettingValue/coerceSettingValue/
 * lintSettings read it directly and have no other settings in hand, so it must
 * stay the full set of legally storable values. `def.optionsFor` narrows that
 * to the current state for display: fontSize uses it so a bitmap family only
 * ever offers the sizes it has.
 *
 * Lives here rather than inline in the renderer so it is testable without a
 * browser — the extension's settings UI only exists inside the multichat
 * overlay on twitch/kick/youtube, which is not something a test should need.
 *
 * @param {SettingDef} def
 * @param {(key: string) => any} get
 * @returns {SettingOption[]}
 */
export function resolveOptions(def, get) {
  if (def && typeof def.optionsFor === 'function') {
    try {
      const narrowed = def.optionsFor(get)
      if (Array.isArray(narrowed) && narrowed.length) return narrowed
    } catch (_) {
      // A throwing narrower must not blank the control — fall back to the union.
    }
  }
  return /** @type {SettingOption[]} */ (def && def.options) || []
}

const SETTING_HOSTS = ['twitch', 'kick', 'youtube']

/**
 * Does this row belong on the current site? `host` is the overlay's
 * hostPlatform ('twitch' | 'kick' | 'yt'); unknown/absent shows everything.
 * @param {SettingDef} def
 * @param {string} [host]
 * @returns {boolean}
 */
function settingShowsOnHost(def, host) {
  if (!def || !def.hosts || !host) return true
  const h = /** @type {'twitch' | 'kick' | 'youtube'} */ (host === 'yt' ? 'youtube' : host)
  return def.hosts.includes(h)
}

/**
 * The user's subsystem gates: the stored map's per-site overlay switches over
 * their defaults. Anything else an older panel stored (feed: false, ...) is
 * no longer a switch and must not gate anything.
 * @param {*} stored raw ui_settings.subsystems
 * @returns {Record<string, boolean>}
 */
function userSubsystemGates(stored) {
  const def = /** @type {SettingDef} */ (SETTINGS.find((d) => d.key === 'subsystems'))
  return coerceSettingValue(def, stored && typeof stored === 'object' ? stored : {}) || { ...def.default }
}

function validateSettingValue(def, v) {
  if (!def) return false
  switch (def.type) {
    case 'bool':
      return typeof v === 'boolean'
    case 'enum': {
      const opts = /** @type {SettingOption[]} */ (def.options)
      return !!opts && opts.some((o) => o.value === v)
    }
    case 'range': {
      const range = /** @type {{min:number,max:number,step:number}} */ (def.options)
      return typeof v === 'number' && Number.isFinite(v) && !!range && v >= range.min && v <= range.max
    }
    case 'text':
      return typeof v === 'string' && v.length <= (def.maxLen || 4096)
    case 'multiselect': {
      const opts = /** @type {SettingOption[]} */ (def.options)
      return !!opts && Array.isArray(v) && v.every((x) => opts.some((o) => o.value === x))
    }
    case 'boolmap': {
      const opts = /** @type {SettingOption[]} */ (def.options)
      return (
        !!v &&
        typeof v === 'object' &&
        !Array.isArray(v) &&
        !!opts &&
        Object.keys(v).every((k) => typeof v[k] === 'boolean' && opts.some((o) => o.value === k))
      )
    }
    case 'json': {
      // structured state blob — any JSON-serializable array/object under the
      // size cap. shape-specific filtering stays at the consumer (it owns the
      // semantics); this guards type + serializability + size only.
      if (v === null || typeof v !== 'object') return false
      try {
        return JSON.stringify(v).length <= (def.maxLen || 524288)
      } catch {
        return false
      }
    }
    default:
      return false
  }
}

// normalize a raw value toward validity; returns undefined when unsalvageable
/**
 * @param {SettingDef} def
 * @param {*} v
 * @returns {*} normalized value, or undefined
 */
function coerceSettingValue(def, v) {
  if (!def || v === undefined || v === null) return undefined
  // per-def pre-coercion — type migrations (e.g. a retired bool living under
  // the same key as its enum successor) run before generic type handling so
  // every ingest path (hydrate, setSetting, storage-change, ws sync) maps
  // legacy values instead of dropping them to the default
  if (def.coerce) {
    try {
      const cv = def.coerce(v)
      if (cv !== undefined) v = cv
    } catch (_) {}
  }
  switch (def.type) {
    case 'bool':
      return !!v
    case 'enum': {
      const opts = /** @type {SettingOption[]} */ (def.options)
      if (opts?.some((o) => o.value === v)) return v
      // tolerate string/number mismatch ('2' vs 2) from DOM datasets
      var loose = opts?.find((o) => String(o.value) === String(v))
      return loose ? loose.value : undefined
    }
    case 'range': {
      const range = /** @type {{min:number,max:number,step:number}} */ (def.options)
      var n = typeof v === 'number' ? v : parseFloat(v)
      if (!Number.isFinite(n) || !range) return undefined
      return Math.min(range.max, Math.max(range.min, n))
    }
    case 'text': {
      if (typeof v !== 'string') return undefined
      return v.length > (def.maxLen || 4096) ? v.slice(0, def.maxLen || 4096) : v
    }
    case 'multiselect': {
      const opts = /** @type {SettingOption[]} */ (def.options)
      if (!Array.isArray(v) || !opts) return undefined
      return v.filter((x) => opts.some((o) => o.value === x))
    }
    case 'boolmap': {
      const opts = /** @type {SettingOption[]} */ (def.options)
      if (!v || typeof v !== 'object' || Array.isArray(v) || !opts) return undefined
      // merge known stored subkeys over the full default map — legacy
      // installs persisted partial maps and expect default-fill semantics
      var merged = {}
      for (var dk in def.default) merged[dk] = def.default[dk]
      for (var sk in v) {
        if (opts.some((o) => o.value === sk)) merged[sk] = !!v[sk]
      }
      return merged
    }
    case 'json':
      // no partial salvage for structured blobs — either the value is a
      // valid serializable object/array or the consumer's default stands
      return validateSettingValue(def, v) ? v : undefined
    default:
      return undefined
  }
}

// build/test-time lint — returns an array of problem strings (empty = clean).
// syncBlocklist is utils.js UI_SYNC_BLOCKLIST (passed in to keep this pure).
function lintSettings(syncBlocklist) {
  var problems = []
  var seen = new Set()
  var aliases = new Set()
  var syncDefaults = {}
  for (var i = 0; i < SETTINGS.length; i++) {
    var def = SETTINGS[i]
    if (seen.has(def.key)) problems.push(`duplicate key: ${def.key}`)
    seen.add(def.key)
    if (def.alias) {
      if (aliases.has(def.alias)) problems.push(`duplicate alias: ${def.alias}`)
      aliases.add(def.alias)
    }
    if (!validateSettingValue(def, def.default)) problems.push(`default fails validate: ${def.key}`)
    if (!['sync', 'local', 'local-mirror'].includes(def.scope)) problems.push(`bad scope: ${def.key}`)
    if (def.scope === 'sync' && syncBlocklist && syncBlocklist.has(def.key)) {
      problems.push(`sync-scoped key is in UI_SYNC_BLOCKLIST: ${def.key}`)
    }
    if (def.scope === 'local-mirror') {
      if (!def.mirrorKey) problems.push(`local-mirror without mirrorKey: ${def.key}`)
      if (syncBlocklist && !syncBlocklist.has(def.key)) {
        problems.push(`local-mirror key missing from UI_SYNC_BLOCKLIST: ${def.key}`)
      }
    }
    if (def.scope === 'local' && !/^(hs|viewer)_/.test(def.key)) {
      problems.push(`local key outside hs_/viewer_ namespace (breaks export/import): ${def.key}`)
    }
    if (!def.label && !def.labelKey) problems.push(`no label: ${def.key}`)
    if (def.type === 'boolmap') {
      var boolmapOpts = /** @type {SettingOption[]} */ (def.options)
      var optVals = boolmapOpts ? boolmapOpts.map((o) => o.value) : []
      var defKeys = Object.keys(def.default)
      if (optVals.length !== defKeys.length || !optVals.every((k) => defKeys.indexOf(k) !== -1)) {
        problems.push(`boolmap default/options key mismatch: ${def.key}`)
      }
      if (boolmapOpts)
        boolmapOpts.forEach((o) => {
          if (def.default[o.value] !== o.default)
            problems.push(`boolmap per-option default disagrees with default map: ${def.key}.${o.value}`)
        })
    }
    if (def.cw && (!def.cw.stateKey || !def.cw.serverBody || !def.cw.noun)) {
      problems.push(`cw sub-shape incomplete: ${def.key}`)
    }
    if (def.hosts && (!def.hosts.length || !def.hosts.every((h) => SETTING_HOSTS.includes(h)))) {
      problems.push(`bad hosts: ${def.key}`)
    }
    if (def.dependsOn) {
      const depKey = def.dependsOn.key
      if (!SETTINGS.some((d) => d.key === depKey)) problems.push(`dependsOn unknown key: ${def.key}`)
    }
    if (def.scope === 'sync') syncDefaults[def.key] = def.default
  }
  // merged rows: each has ONE carrier (an entry or a boolmap option) and every other key it writes has no row
  var carriers = {}
  var carry = (id, who) => {
    if (!MERGED_ROWS[id]) problems.push(`merged names no row: ${who} -> ${id}`)
    else (carriers[id] = carriers[id] || []).push(who)
  }
  SETTINGS.forEach((d) => {
    if (d.merged) carry(d.merged, d.key)
    if (Array.isArray(d.options))
      d.options.forEach((o) => {
        if (o && o.merged) carry(o.merged, `${d.key}.${o.value}`)
      })
  })
  Object.keys(MERGED_ROWS).forEach((id) => {
    if ((carriers[id] || []).length !== 1) problems.push(`merged row needs exactly one carrier: ${id}`)
    MERGED_ROWS[id].keys.forEach((k) => {
      var d = SETTINGS.find((x) => x.key === k)
      if (!d) problems.push(`merged row writes an unknown key: ${id} -> ${k}`)
      else if (d.type !== 'boolmap' && d.merged !== id && !d.noRow)
        problems.push(`merged row's key still has a row: ${id} -> ${k}`)
    })
  })
  // 8 KB sync quota headroom — defaults must leave room for user values
  var size = JSON.stringify(syncDefaults).length
  if (size > 7000) problems.push(`sync defaults too large: ${size} bytes`)
  return problems
}

// Global export (IIFE bundle path — mirrors utils.js)
if (typeof window !== 'undefined') {
  window.heatsyncSettingsSchema = {
    SETTINGS,
    MERGED_ROWS,
    mergedWrites,
    validateSettingValue,
    coerceSettingValue,
    lintSettings,
    settingShowsOnHost,
  }
}

const SUBSYSTEMS_ALWAYS_ON = [
  'profile-cards',
  'emote-render',
  'tab-complete',
  'picker-button',
  'native-takeover',
  'kick-native-tap',
  'yt-innertube-tap',
  'automod-queue',
]

export {
  coerceSettingValue,
  lintSettings,
  MERGED_ROWS,
  mergedWrites,
  SETTINGS,
  SUBSYSTEMS_ALWAYS_ON,
  settingShowsOnHost,
  userSubsystemGates,
  validateSettingValue,
}
