import { errors, fail, fixtureHtml, ok, until } from './lib'

// Twitch's browse page as far as the hide rules care. A card's one link is labelled with the stream's title and
// the channel, a tag with the tag's name. The chat column is here too, so the same run sees the rules still hide
// twitch's own controls there, and leave a chat line (a chatter's words, a badge's name) alone.
const BODY =
  '<nav><button id="getbits" aria-label="Get Bits">bits</button></nav>' +
  '<main><article>' +
  '<a id="card-drops" href="/probechan" aria-label="DROPS ON !drops come hang probechan"><h3>DROPS ON !drops come hang</h3><p>probechan</p></a>' +
  '<button id="tag-drops" aria-label="Tag, DropsEnabled">DropsEnabled</button>' +
  '<a id="card-prediction" href="/otherchan" aria-label="big prediction tonight otherchan"><h3>big prediction tonight</h3><p>otherchan</p></a>' +
  '<a id="card-hype" href="/thirdchan" aria-label="hype chat only thirdchan"><h3>hype chat only</h3><p>thirdchan</p></a>' +
  '<a id="card-bits" href="/fourthchan" aria-label="get bits and cheer with bits fourthchan"><h3>get bits</h3><p>fourthchan</p></a>' +
  '<button id="tag-bits" aria-label="Tag, GetBitsHere">GetBitsHere</button>' +
  '</article><a id="tag-link" href="/directory/all/tags/DropsEnabled" aria-label="Tag, DropsEnabled">DropsEnabled</a></main>' +
  '<div class="stream-chat"><div class="chat-room__content">' +
  '<button id="chat-drops" aria-label="Drops">d</button>' +
  '<div id="chat-prediction" aria-label="Predictions">p</div>' +
  '<button id="chat-hype" aria-label="Hype Chat">h</button>' +
  '<button id="chat-points" aria-label="Channel Points Balance">c</button>' +
  '<button id="chat-cheer" aria-label="Cheer with Bits">b</button>' +
  '<div id="line" class="chat-line__message" aria-label="somechatter: when are drops and the prediction">' +
  '<img id="line-badge" alt="" aria-label="Game Drops badge"><span>when are drops</span></div>' +
  '</div></div>'

const STAYS = ['card-drops', 'tag-drops', 'card-prediction', 'card-hype', 'card-bits', 'tag-bits', 'tag-link', 'line', 'line-badge']
const GOES = ['chat-drops', 'chat-prediction', 'chat-hype', 'chat-points', 'chat-cheer', 'getbits']

/**
 * A browse card keeps its title and its name, whatever the title says.
 * The rules that hide twitch's chat clutter matched a label anywhere on the page, so a title that said drops
 * took the card's link (title and channel name) with it, and every DropsEnabled tag went too.
 */
export async function browseCardsCheck(ctx: any) {
  const p = await ctx.newPage()
  p.on('pageerror', (e: unknown) => errors.push(`browse cards: ${String(e).slice(0, 300)}`))
  await p.route('https://www.twitch.tv/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(BODY) }))
  await p.route('https://heatsync.org/**', (r: any) => r.abort())
  await p.goto('https://www.twitch.tv/directory/category/probegame', { waitUntil: 'domcontentloaded' })
  if (!(await until(p, () => p.evaluate(() => (document.getElementById('heatsync-ui-hiding')?.textContent ?? '').length > 0))))
    fail('browse cards: the hide rules never landed on the page')
  const shown: Record<string, boolean> = await p.evaluate(
    (ids: string[]) => Object.fromEntries(ids.map((id) => [id, getComputedStyle(document.getElementById(id)!).display !== 'none'])),
    [...STAYS, ...GOES],
  )
  const gone = STAYS.filter((id) => !shown[id])
  if (gone.length) fail(`browse cards: hidden by a chat-clutter rule, and it is not chat clutter: ${gone.join(', ')}`)
  ok(`browse cards: ${STAYS.length} cards, tags and chat-line parts whose label says drops, prediction, hype chat or bits all stay`)
  const kept = GOES.filter((id) => shown[id])
  if (kept.length) fail(`browse cards: twitch's own chat-column control is no longer hidden: ${kept.join(', ')}`)
  ok(`browse cards: twitch's ${GOES.length} own controls (drops, predictions, hype chat, channel points, bits) are still hidden`)
  await p.close()
}
