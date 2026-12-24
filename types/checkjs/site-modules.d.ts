// Site byte-copy modules the build wraps in a scope (scopeSiteModule) instead of concatenating bare: the name
// is a global to the bundle's siblings. Typed any: the file is the site's, byte for byte, and importing its
// type here would put its own (site-checked) JSDoc slips on this repo's ratchet.
declare const hsTheme: any
declare const hsPictureReady: any
declare const hsPointerKind: any
declare const hsLabelTip: any
declare const hsUserRegex: any
declare const hsEmoteList: any // the esbuild bundle of shared/emote-list.ts (scripts/lib/emote-list-bundle.mjs): the list's code, union and words
declare const hsEmoteHistory: any // the esbuild bundle of shared/emote-history.ts (scripts/lib/emote-history-bundle.mjs): undo, redo, removed pictures, named sets
declare const hsEmoteLaw: any // the esbuild bundle of shared/emote-law.ts and its siblings (scripts/lib/emote-law-bundle.mjs): one namespace global
