# heatsync

<img src="docs/img/panel.png" width="339" align="right" alt="the heatsync panel: one tab with a streamer's twitch and kick chat merged, each line marked [T] or [K]">

twitch, kick and youtube live chat in one panel — read all your channels at once and reply into any of them without alt-tabbing. a streamer live on all three is one tab. plus your own emotes in any channel: saved on your device, no account, no streamer setup. other heatsync users see them; everyone else sees the plain name.

## install

- **chrome, edge, brave and other chromium browsers** — [chrome web store](https://chromewebstore.google.com/detail/heatsync/afadollcanjpemaonbgnkhjddaebjeja). one click, updates itself.
- **firefox** — [firefox add-ons](https://addons.mozilla.org/firefox/addon/heatsync-chat/). one click, updates itself. or open the signed [heatsync-firefox.xpi](https://github.com/mellen9999/heatsync-extension/releases/latest/download/heatsync-firefox.xpi) with firefox — same code, updates itself from this repo's releases.

then open any twitch, kick or youtube stream: the panel takes over the chat column and a short tour shows you around. no heatsync account to read, and none to send: a line goes out with the twitch, kick or youtube login your browser already has. a free [heatsync.org](https://heatsync.org/?ref=gh) account keeps your saved emotes everywhere and adds uploads, synced settings, mention rules and twitch mod tools. twitch whispers need no account: open the whispers tab and connect twitch once. what you keep on this device (saved emotes, saved posts, favourite emotes, follows, hidden event lines) moves to your account the day you sign in.

## use

- `alt+1..9` — jump to a tab. `alt+[` and `alt+]` — previous and next.
- `alt+r` — row mode: move through chat lines and act on one with the keyboard.
- `alt+t` — send to the tab's next channel. `alt+shift+1..6` — add that channel to, or take it out of, the send. a click on a channel's chip sends to it alone; ctrl, shift or cmd + click adds it.
- `/help` — every slash command. `f1` — every key, in settings.
- vim keys are opt-in — normal and insert mode in every chat box, turned on in settings.

what's in the panel:

- **one panel, every chat** — a tab per channel, or one tab per streamer with their twitch, kick and youtube merged. several channels of one platform fit in a single tab, and a strip above the box shows where a line goes. mentions and whispers tabs, a live-follows list. resize it, dock it to any edge, or pop it out.
- **your emotes, any channel** — save any 7tv, bttv or ffz emote on your device and type it in twitch's and kick's own chat and in the panel, no account needed. tab-complete any 7tv emote and it's saved for you. rename, remove and pin them, copy the list as a code to move it to another browser, or save a channel's whole emote list in one click. sign in to keep them everywhere; uploading your own needs an account.
- **7tv, bttv and ffz built in** — their emotes, paints and badges render next to heatsync's own. no other extension needed.
- **themes** — dark colour themes or your own colours, shared with your account on the site and the desktop app.
- **your own slash commands** — short commands that expand into longer text when you send.
- **moderation** — hover buttons you pick, mod slash commands, twitch's automod queue, a mod tools panel and a mod log, as far as each platform allows.
- **people, filters, alerts** — profile cards with your private notes, mute and block that follow linked accounts, rules that highlight or hide messages, mention sounds, and stream events (live, raids, hype trains, subs, polls) you can switch off one by one.

## privacy

no ad trackers and no third-party analytics. signed in, your saved emotes and settings sync through heatsync.org. a line you send tells heatsync.org its message id and the emotes in it, so other heatsync users see them. with no heatsync account it sends only the emotes in the line, with no login attached, and once a day a marker so the heatsync mark shows on your name for other heatsync users: for that heatsync keeps your platform id and chat name until 30 days after your last line. the "tell heatsync the emotes you send" switch in settings turns that off: the line leaves exactly as typed and heatsync is told nothing. the one usage count is the update check, every few minutes: a random id that changes every day (never stored), the version, which parts you opened (multichat, feed, dm, mentions), whether a follow went through on twitch or kick, and a rough install age (first day, week, month, older) — opt-in on firefox, a switch in settings on chromium; off, it sends none of that.

heatsync.org keeps the public chat of channels you open — never whispers — and anyone can erase their own messages at [heatsync.org/erase](https://heatsync.org/erase). [docs/PRIVACY.md](docs/PRIVACY.md) points to the full policy: exactly what goes where.

## build from source

needs [bun](https://bun.sh), plus node for the syntax check.

```bash
bun install
bun run build.js chrome    # → dist/chrome/
bun run build.js firefox   # → dist/firefox/
bun run build.js --package # both, minified, + store zips + source zip
```

load it: chrome `chrome://extensions` → developer mode → load unpacked → `dist/chrome`. firefox `about:debugging` → this firefox → load temporary add-on → `dist/firefox/manifest.json`.

every github release carries a source zip: unpack it, run the same steps, and you get the shipped files byte for byte. every build runs the unit tests first, then a syntax check, and swaps into `dist/` only when everything passes. the bundled multichat and background scripts are build output — edit `src/multichat/` and `src/background/`.

contributing: `bun test`, `bun run lint` and `bun run typecheck` are the gates; `bun run test:render` loads the built add-on onto fixture pages, opt-in. `git config core.hooksPath .githooks` runs them before every push. [CONTRIBUTING.md](CONTRIBUTING.md) has the setup, [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) what runs where, [CHANGELOG.md](CHANGELOG.md) what changed, [docs/RELEASING.md](docs/RELEASING.md) how a release goes out.

some files are copied from heatsync.org's own code — the user card, stream event wording, gif search, emote refs, the emote law, the brand tokens, the name-paint compiler. `scripts/sync-site-copies.sh` and `scripts/sync-paint-compiler.sh` list them, and a parity test fails in ci if one drifts. don't edit them here: they are copied from the site repo, so say what you need in an issue or your pr and the change is made there.

---

[MIT](LICENSE) · [security](SECURITY.md) · [trademark](TRADEMARK.md) — not affiliated with twitch, kick, youtube, 7tv, bttv or ffz.
