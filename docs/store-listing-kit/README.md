# store listing kit

prepared only. nothing here is submitted and no store metadata was changed. `docs/STORE-LISTING.md` stays the live source of truth (`scripts/amo-update-listing.js` reads it); swap its blocks for these when you decide.

## what goes where

| file | chrome web store | edge add-ons | firefox amo |
|---|---|---|---|
| `short.txt` (125, limit 132) | summary (comes from the manifest `description`) | same | manifest description |
| `amo-summary.txt` (≤250) | | | summary |
| `long.txt` | description | description | description |
| `images/01..08-*.png` 1280x800 | screenshots (up to 5: use 01, 06, 03, 07, 02) | screenshots (up to 10: all eight) | screenshots (all eight) |
| `images/small-440x280.png` | small promo tile | small promo tile | |
| `images/marquee-1400x560.png` | marquee promo tile | large promo tile | |

- category: cws social & communication, edge social. cws tags: `chat, streaming, twitch, kick, youtube, emotes, 7tv`. edge search terms (≤7): `twitch chat, kick chat, youtube live chat, multichat, 7tv emotes, bttv, ffz`. amo tags (fixed list): `chat, social media, streaming, twitch, youtube`.
- translated long descriptions in `docs/store-description/<locale>.txt` follow the english block in `docs/STORE-LISTING.md` (the lead line and the emotes bullet): re-translate them in the same commit that changes it.
- words people search (multichat, twitch, kick, youtube, 7tv, bttv, ffz) are used where they are literally true. the copy never prices or compares against any emote tool, never says how much is stored or how youtube is read.

## the pictures

every picture is fixture data (invented channel, chatters, and pixel emotes drawn by `scripts/render/store-art.ts`) in the real built panel. regenerate with `OUT=docs/store-listing-kit/images bun scripts/render-store-shots.ts` after `bun run build.js chrome --minify --no-test` (`ONLY=6,7` redoes some). each is checked for exact size, 24-bit rgb (no alpha) and no orange outside the heatsync mark. losslessly shrunk with zopflipng.

1. `01-one-panel` merged twitch, kick and youtube lines in one panel
2. `02-emotes-on-kick-and-youtube` emotes drawn on all three, tab-complete in the box
3. `03-who-sees-it` the emote picker, corner letter = where each comes from
4. `04-big-emote-lines` emote-only lines draw twice as big
5. `05-events-and-mentions` raids, subs, mentions and a first message in their own colors
6. `06-send-without-an-account` the box on a profile with no heatsync login (twitch cookie only)
7. `07-user-card` a name's card
8. `08-settings` settings, with search

shots 01-06 were retaken on 1.7.209 for the `[T] [K] [Y]` chips at the box's left (the old tag and send row are gone). the fixture browser holds a twitch and a kick login and sends one real first line (`prove()` in `scripts/render/store-stage.ts`), which is what makes the panel draw `[K]` as available, not struck; that line is left out of the picture. 07, 08 and both tiles are unchanged. no shot has ever shown zebra: it is off by default. the github readme picture `docs/img/panel.png` comes from `bun scripts/render-readme-panel.ts` the same way.

## claims checked in code

- save on the device, no account: `src/lib/emote-list-store.js`, `tests/emote-list-store.test.js`; the guard on its size is a silent cap, never copy
- read with no account: `tests/youtube-reads-signed-out.test.js` and the signed-out multichat tests
- send with the browser's own login: twitch irc in `src/multichat/auth-irc.js` + `src/background/09-irc.js`, kick `kick_send_message`, youtube `youtube_send_message` (`src/background/07-handle-message.js`)
- needs an account, says so: emote upload (`mc_needs_account`), mention rules (`mc_mr_signin`)
- free, MIT: `package.json`, `LICENSE`; no analytics: no third-party hosts in the manifests

## not rendered

- nothing was skipped from the ask. the user card shot has no heatsync profile data (no account in the fixture), so it shows the plain card: session, first seen, recent line, note, actions.
- 07 shows the card's own `logs` and `chatter` buttons: they are the real ui, never part of any caption or copy. drop 07 if that is a worry.
- no firefox-specific or edge-specific frame: all three take the same 1280x800 files.
- the translated long descriptions were redrafted with the english lead line and emotes bullet (12-22).
