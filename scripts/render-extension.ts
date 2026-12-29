/**
 * Assert the overlay's real geometry in a real browser.
 *
 *   bun run test:render
 *
 * Why this exists: most test files never touch a DOM. Many assert that source
 * text contains expected substrings, which is a drift tripwire, not a safety
 * net — and every expensive bug in this project's history has been a
 * RENDERING bug found by eye, days later. Chip smear, blurry text, paints frozen
 * at frame 0, white video, the player-collapse trio, and an overlay showing an
 * inch of chat. Not one of them was catchable by grepping source.
 *
 * How it gets a page: Chrome matches content scripts on URL, not on who served
 * the bytes. So the request for a twitch URL is fulfilled locally with a
 * fixture, the page URL stays `https://www.twitch.tv/...`, and the extension
 * injects for real. A NON-CHANNEL twitch url is used deliberately — main.js has
 * a body-mount path for those (`Twitch non-channel page — body-mount overlay`),
 * so no React tree has to be faked.
 *
 * heatsync.org is routed to abort: the harness must never depend on, or write
 * to, production.
 *
 * Opt-in, like smoke-extension.ts: it needs a real browser binary, which the
 * unit suite deliberately does not depend on.
 */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { assertBuilt, launchWithExtension } from './lib/chromium'
import { badgeTipCheck } from './render/badge-tip'
import { emoteTipLabelsCheck } from './render/emote-tip-labels'
import { emoteTipStaleCheck } from './render/emote-tip-stale'
import { browseCardsCheck } from './render/browse-cards'
import { composerAndPickerCheck } from './render/composer'
import { composerChipCheck } from './render/composer-chip'
import { diagQuietCheck } from './render/diag-quiet'
import { emoteEffectsCheck } from './render/emote-effects'
import { gateCheck } from './render/gate'
import { gifsTabCheck } from './render/gifs'
import { hostConsoleCheck } from './render/host-console'
import { kickModCheck } from './render/kick-mod'
import { modHoverCheck } from './render/mod-hover'
import { kickSendCheck } from './render/kick-send'
import { mentionJumpCheck } from './render/mention-jump'
import { mentionTitleCheck } from './render/mention-title'
import { copyMessageCheck } from './render/copy-message'
import { emoteComebackCheck } from './render/emote-comeback'
import { menuColoursCheck } from './render/menu-colours'
import { mentionRulesPreviewCheck } from './render/mention-rules'
import { checks, closeContext, errors, fail, section, sectionCount, watchdog } from './render/lib'
import { pickerClickCheck } from './render/picker'
import { platformsGeometry } from './render/platforms-geometry'
import { readLineCheck } from './render/read-line'
import { rowKeysCheck } from './render/row-keys'
import { settingsDoorsCheck } from './render/settings-doors'
import { settingsLabelTipCheck } from './render/settings-label-tip'
import { sendStripHeightCheck } from './render/send-strip-height'
import { sidePanelCheck } from './render/side-panel'
import { signedOutCheck } from './render/signed-out'
import { simulcastModCheck } from './render/simulcast-mod'
import { soundCheck } from './render/sounds'
import { tabCompleteCheck } from './render/tab-complete'
import { tabLegsCheck, tabLegsYtModCheck } from './render/tab-legs'
import { editLegsPlusCheck } from './render/edit-legs-plus'
import { tourCheck } from './render/tour'
import { tourPlatformsCheck } from './render/tour-platforms'
import { twitchIrcCheck } from './render/twitch-send'
import { followLinksCheck } from './render/follow-links'
import { kickChatroomLostCheck } from './render/kick-chatroom-lost'
import { twitchColumnLostCheck } from './render/twitch-column-lost'
import { twitchStreamTitleCheck } from './render/twitch-stream-title'
import { twitchTheatreHiddenCheck } from './render/twitch-theatre-hidden'
import { youtubeDockFitCheck } from './render/dock-fit'
import { emoteUploadCheck } from './render/upload'
import { whisperEmotesCheck } from './render/whisper-emotes'
import { youtubeDeleteCheck } from './render/youtube-delete'
import { ytInsertCheck } from './render/youtube-insert'
import { youtubeSendCheck } from './render/youtube-send'
import { mkTmp } from './lib/tmp'

// the whole run takes about 6 min on the CI runner; 25 is for a loaded box, and past it something is stuck
watchdog(25 * 60_000)

// the sections that take the one shared browser context lean on what the ones before them left in it
// (emoteEffectsCheck alone times out cold), so a shard runs them together or not at all
const shared = (name: string, run: () => Promise<unknown>) => section(name, run, undefined, 'shared-context')

const profile = mkTmp('hs-ext-render-')
let ctx: any = null

try {
  assertBuilt()
  ctx = await launchWithExtension(profile, ['--window-size=1600,900'])
  ctx.on('page', (p: any) => p.on('pageerror', (e: unknown) => errors.push(`page: ${String(e).slice(0, 300)}`)))
  // Same reason as in the picker check: nothing below may navigate until the
  // extension is live, or there is no content-script injection to wait for.
  if (!ctx.serviceWorkers()[0]) await ctx.waitForEvent('serviceworker', { timeout: 20_000 })

  await shared('platformsGeometry', () => platformsGeometry(ctx))
  await shared('twitchTheatreHiddenCheck', () => twitchTheatreHiddenCheck(ctx))
  // a browse card keeps its title and name when the title says drops: the chat-clutter rules stay in the chat column
  await shared('browseCardsCheck', () => browseCardsCheck(ctx))
  await shared('youtubeDockFitCheck', () => youtubeDockFitCheck(ctx))
  await shared('hostConsoleCheck', () => hostConsoleCheck(ctx))
  await shared('emoteEffectsCheck', () => emoteEffectsCheck(ctx))
  await shared('youtubeDeleteCheck', () => youtubeDeleteCheck(ctx))
  await shared('diagQuietCheck', () => diagQuietCheck(ctx))

  // ── the chat kill-switches, in both directions ───────────────────────────
  // Every source test around subsystem gates is a grep. This is the only check
  // that answers the question the user actually asks: "I turned twitch chat
  // off — is it off?" It was NOT, and no grep could have told us: the switch
  // gated `irc.connect()`, which is a no-op because the background owns the
  // socket, so the listener that renders twitch rows was registered anyway.
  //
  // Both polarities, because a gate fix that only proves the OFF half is
  // indistinguishable from having broken chat. Runs in its own contexts —
  // the subsystem map has to be seeded before the content script boots.
  await section('gateCheck', () => gateCheck())

  // ── the youtube picker's emote insert ────────────────────────────────────
  // Proves the transport, with a control, against the real listener: the same
  // message sent both ways in one run. runtime.sendMessage — what the picker
  // used — never arrives at a content script, and nothing reports that.
  await section('ytInsertCheck', () => ytInsertCheck())

  // ── and the same thing through the actual UI, on every platform ──────────
  // The check above drives the message by hand. This one clicks the button,
  // opens the panel and clicks a tile — the path a person takes. Reverting the
  // youtube fix and re-running it leaves that input empty, which is what the
  // bug was; twitch and kick are here because nothing had ever driven them.
  await section('pickerClickCheck', () => pickerClickCheck())

  // ── the gifs tab, in a real browser ──────────────────────────────────────
  // The grid PAINTS STILLS and animates exactly the tile under the pointer.
  // Nothing about that is visible to a source test, and getting it wrong is
  // 24 gif decoders running over a live video player.
  await section('gifsTabCheck', () => gifsTabCheck())
  await section('emoteUploadCheck', () => emoteUploadCheck())

  // ── the whole point of the product, end to end ───────────────────────────
  // Compose a message, press Enter, watch it leave on the IRC wire, echo it
  // back the way twitch does, and see it render. Against a LOCAL mock server —
  // twitch is never contacted.
  // Twice, because `dim timed-out messages` picks between two treatments and
  // the OFF one — hide — did not exist in the overlay until today.
  await section('twitchIrcCheck', () => twitchIrcCheck({ dim: true, full: true }))
  await section('twitchIrcCheck', () => twitchIrcCheck({ dim: false, full: false }))
  // follow on twitch / kick, subscribe on youtube: the card's links, and the link in a followers-only refusal
  await section('followLinksCheck', () => followLinksCheck())
  // twitch drops the chat column for a moment: one panel comes out of it, in the column, on the newest line
  await section('twitchColumnLostCheck', () => twitchColumnLostCheck())
  // the stream title under the player stays on screen beside the panel
  await section('twitchStreamTitleCheck', () => twitchStreamTitleCheck())
  // and kick, whose panel sits beside the chatroom: the same, one panel, the one that was
  await section('kickChatroomLostCheck', () => kickChatroomLostCheck())
  // a tab holding two twitch channels: the strip, the tiles, the default target, a reply to one channel
  await section('tabLegsCheck', () => tabLegsCheck())
  await section('tabLegsYtModCheck', () => tabLegsYtModCheck())
  // the edit panel's + is a square the height of its field, whole inside the panel, the glyph in its middle
  await section('editLegsPlusCheck', () => editLegsPlusCheck())
  // the [T] [K] [Y] chips are the box's height on every page and width they are drawn at
  await section('sendStripHeightCheck', () => sendStripHeightCheck())

  // ── the other two send paths ─────────────────────────────────────────────
  // Three platforms, three completely different transports. Twitch is a socket
  // (above), kick is an authenticated POST relayed through a kick.com tab, and
  // youtube drives youtube's own composer. Only the first was covered.
  await section('kickSendCheck', () => kickSendCheck())
  await section('kickModCheck', () => kickModCheck())
  await section('modHoverCheck', () => modHoverCheck())
  await section('badgeTipCheck', () => badgeTipCheck())
  await section('emoteTipLabelsCheck', () => emoteTipLabelsCheck())
  // the tooltip never wears the last emote: a picture still loading for A never lands under B's name
  await section('emoteTipStaleCheck', () => emoteTipStaleCheck())
  // a setting's explanation for a finger: a tap on the dotted label opens it in the row, a mouse still hovers
  await section('settingsLabelTipCheck', () => settingsLabelTipCheck())
  await section('youtubeSendCheck', () => youtubeSendCheck())

  // ── one send on three platforms is one row; a mod removes ONE copy ───────
  // Often a copy folded into another platform's row, with no row of its own.
  // Both treatments, since "hide" drops the line before the fold ever sees it.
  await section('simulcastModCheck', () => simulcastModCheck({ dim: true }))
  await section('simulcastModCheck', () => simulcastModCheck({ dim: false }))

  // ── the most-pressed key in the composer ─────────────────────────────────
  // Tab-complete carries four recorded incidents in its ranking alone and had
  // never been pressed by a test — every existing check reads the comparator's
  // source and confirms it still says what it used to. This one types, presses
  // Tab, and reads what came out.
  await section('tabCompleteCheck', () => tabCompleteCheck())

  // ── the chat rows, for someone who never touches the mouse ───────────────
  // Row mode (alt+r), the row's right-click menu as a real ARIA menu, reply by
  // key, a tab's "move" items, and the screen reader modes. All of it is focus,
  // paint and key handling — nothing a grep of the source can vouch for.
  await section('rowKeysCheck', () => rowKeysCheck())

  // ── copy message: the hover ⧉ and the row menu put a line's words on the clipboard ──
  // Read back from the real clipboard on real rows (plain, emotes, filled, reply, kick, youtube).
  await section('copyMessageCheck', () => copyMessageCheck())
  await section('menuColoursCheck', () => menuColoursCheck())

  // ── the read line: leave a tab and the line under its newest row turns red ───────────────────────
  // Real rows from a mock irc, a real tab switch, the 1px inset line (no height moves), alt+l's scroll and its
  // plain words when there is no line, and the switch found by search.
  await section('readLineCheck', () => readLineCheck())

  // ── settings rows that point at the site or sit beside others: the privacy doors, community mutes, images ──
  await section('settingsDoorsCheck', () => settingsDoorsCheck())

  // ── an emote that fell to its name comes back with the network ───────────
  // The emote host is made to fail and to answer; the row is read for a picture or a name. Whether a
  // failed <img> can be drawn again is the browser's business, which no fake dom knows.
  await section('emoteComebackCheck', () => emoteComebackCheck())

  // ── a twitch whisper draws its sender's emotes ───────────────────────────
  // Text is all that travels, so the words read as the sender's own set (yours on your own row), and
  // a sender who holds nothing stays text. Real whispers tab, the sender-set batch answered locally.
  await section('whisperEmotesCheck', () => whisperEmotesCheck())

  // ── the chat in the browser's own side panel ─────────────────────────────
  // Opened by the popup's button, as a person would. A page with no tab under it: its rows, its twitch login for a
  // send and its cleanup on close all come down its port from the worker, and a side panel is not a playwright page.
  await section('sidePanelCheck', () => sidePanelCheck())

  // ── a mention goes to the line it was said in ────────────────────────────
  // Click, Enter in row mode and the row menu each open the room's tab with the line scrolled
  // into view and marked in reverse video. Where it sits and what paints it are layout.
  await section('mentionJumpCheck', () => mentionJumpCheck())
  // a mention's title flash gives the title back as the page has it now: never stale, never blank
  await section('mentionTitleCheck', () => mentionTitleCheck())

  // ── a word alert previews its last 24h before it is armed ────────────────
  // The site shows what a word would have caught before you save it. The editor's button, enter in
  // its pattern box, the site's own words, one request each, and a failed preview never blocks the save.
  await section('mentionRulesPreviewCheck', () => mentionRulesPreviewCheck())

  // ── the first-run tour card ───────────────────────────────────────────────
  // A fresh profile is a first run: the card must be there, change the real
  // chat through the real settings, and never come back once it is closed.
  await section('tourCheck', () => tourCheck())
  await section('tourPlatformsCheck', () => tourPlatformsCheck())

  // ── highlight rule sounds: a picked file, a volume, one rate limit ───────
  // A rule's own audio file through the real Web Audio, the real autoplay
  // policy and the real settings form, and an export that stays small.
  await section('soundCheck', () => soundCheck())

  // ── the composer and the picker, for someone who never touches the mouse ──
  // Sent history across a reload, the live spellcheck setting, the autocomplete
  // list as an ARIA combobox, and the picker's arrow-key cursor on both the
  // main grid and search results.
  await section('composerAndPickerCheck', () => composerAndPickerCheck())

  // a modified chip (`LICK w!`) stays inside the composer and the caret stays after it
  await section('composerChipCheck', () => composerChipCheck())

  // ── signed out: what needs an account says so, once, in plain words ──────
  // No login, so the feed's own nudge, a post from the feed, /op and /re and the filters reset are all
  // driven with no token: posts go out as anonymous, and nothing else asks for an account.
  await section('signedOutCheck', () => signedOutCheck())

  if (errors.length) fail(`runtime errors:\n  ${errors.join('\n  ')}`)
  if (!sectionCount.ran) fail(`RENDER_SHARD=${process.env.RENDER_SHARD} was handed no section of ${sectionCount.all}: a shard that runs nothing passes nothing`)
  console.log(`\n✓ render checks passed — ${checks.length} assertions, ${sectionCount.ran} of ${sectionCount.all} sections${process.env.RENDER_SHARD ? ` (shard ${process.env.RENDER_SHARD})` : ''}`)
} catch (e) {
  console.error(`\n✗ render checks FAILED: ${(e as Error).message}`)
  process.exitCode = 1
} finally {
  // Bounded, like every other context here. A plain close() on a persistent
  // context can hang forever, and on the failure path that turned a 2-minute
  // run into a 10-minute wedge with the real error already printed and nothing
  // left to do.
  if (ctx) await closeContext(ctx, 'main harness', profile)
  rmSync(profile, { recursive: true, force: true })
  // a leaked listener or child must never keep a finished run alive
  process.exit(process.exitCode ?? 0)
}