// Globals that exist at runtime but that tsc cannot see from a single file.
// Declared so `bun run typecheck:signal` reports only names that are genuinely
// missing — a signal buried in known-good noise is a signal nobody reads.

// Build-time defines. esbuild substitutes them when packaging; an unminified
// dev build leaves them free, which is why every use site is typeof-guarded.
declare const __HS_DEV_BUILD__: boolean
declare const __HS_HOST__: 'twitch' | 'kick' | 'youtube'

// src/content/shared-utils.js assigns window.HS and the manifest loads it before
// every consumer in the same isolated world, so the bare name resolves.
declare const HS: any

// scripts/lib/chat-gifs-bundle.mjs: the twitch gif-keyboard rules as one global in the multichat bundle
declare const hsChatGifs: any
// scripts/lib/tab-legs-bundle.mjs: the channels a tab holds (shared/tab-legs.ts) as one global in the multichat bundle
declare const hsTabLegs: any
// scripts/lib/user-commands-bundle.mjs: your own slash commands (shared/user-commands.ts) as one global in the multichat bundle
declare const hsUserCmds: any
// scripts/lib/fav-lru-bundle.mjs: the favorites rule (shared/emote-fav-lru.ts) as one global in the multichat bundle
declare const hsFavLru: any
// scripts/lib/follow-event-filters-bundle.mjs: the edit rules for which followed channels show event lines (shared/follow-event-filters.ts), one global in the multichat bundle
declare const hsFollowEvt: any

// irc.js: asks the worker to hold / drop one more room (not exported there, a bare name in the bundle)
declare function joinExtraChannel(platform: string, channel: string, opts?: { scoped?: boolean }): void
declare function leaveExtraChannel(platform: string, channel: string, opts?: { scoped?: boolean }): void
// emotes.js: the screen's picture rung and the viewer's flagged-emote switches (not exported there, bare names in the bundle; emote-warm.js reads both)
declare function hsWantedRung(): any
declare function hsEmoteHiddenForViewer(emote: any): boolean
