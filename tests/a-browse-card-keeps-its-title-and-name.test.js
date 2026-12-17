/**
 * A twitch browse card keeps its title and its channel name, whatever the title says.
 *
 * "the extension hides twitch titles and names when I go into a game category. not all of them but some":
 * the rules that hide twitch's chat-column clutter are on for everyone, and five of them matched on a label
 * with no place named (`[aria-label*="Drops"i]`, Prediction, Hype Chat, Cheer with Bits, Get Bits). Outside the
 * chat column a label is content: a card's one link is labelled with the stream's title and the channel, a tag
 * with the tag's name. So every "DropsEnabled" tag went, and with it the title and name of every card whose
 * title said drops, which in a game with a drops campaign is most of the page.
 *
 * The rule: a selector that reads a label names the chat column and stays out of chat lines, or is twitch's
 * own button by the start of its label. Checked twice: by the shape of every selector, and on a page.
 * happy-dom does not read `:not(.line *)`, so what sits INSIDE a chat line is checked in a real browser
 * (scripts/render/browse-cards.ts, the same page with a badge in the line).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'content.js'), 'utf8')
const from = SRC.indexOf("  const CHAT_COLUMN = '")
const to = SRC.indexOf('  function applyUiSettings(settings) {')
const { rules, CHAT_COLUMN } = new Function(
  `${SRC.slice(from, to)}\nreturn { rules: nativeHideRules(new Proxy({}, { get: () => true })), CHAT_COLUMN }`,
)()

/** a selector list split on its own commas, not the ones inside :is() or :not() */
function parts(list) {
  const out = []
  let depth = 0
  let cur = ''
  for (const ch of list) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      out.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}
const selectors = rules.flatMap((r) => parts(r.slice(0, r.indexOf('{'))))

describe('the rules that hide twitch chat clutter', () => {
  test('the slice found the rule builder, and every switch gave rules', () => {
    expect(from).toBeGreaterThan(0)
    expect(to).toBeGreaterThan(from)
    expect(rules.length).toBeGreaterThanOrEqual(13)
    expect(selectors.length).toBeGreaterThan(rules.length)
  })

  test('a selector that reads a label names the chat column and stays out of chat lines, or is a button by its first words', () => {
    const readsLabel = selectors.filter((s) => /\[(aria-label|title|alt)/.test(s))
    expect(readsLabel.length).toBeGreaterThanOrEqual(6)
    for (const s of readsLabel) {
      const inColumn = s.startsWith(`${CHAT_COLUMN} `) && s.endsWith(':not(.chat-line__message, .chat-line__message *)')
      const ownButton = /^button\[aria-label\^="[^"]+"i\]$/.test(s)
      expect(inColumn || ownButton, s).toBe(true)
    }
  })

  test('on a page: cards and tags stay, the chat column clutter goes, a chat line stays', () => {
    const doc = new Window().document
    doc.body.innerHTML = `
      <nav><button id="getbits" aria-label="Get Bits">bits</button></nav>
      <main>
        <article>
          <a id="card-drops" aria-label="DROPS ON !drops come hang somechannel" data-a-target="preview-card-channel-link"><h3>t</h3><p>n</p></a>
          <button id="tag-drops" aria-label="Tag, DropsEnabled" data-a-target="DropsEnabled">DropsEnabled</button>
          <a id="card-prediction" aria-label="big prediction tonight otherchannel"><h3>t</h3></a>
          <a id="card-hype" aria-label="hype chat only thirdchannel"><h3>t</h3></a>
          <a id="card-bits" aria-label="get bits and cheer with bits fourthchannel"><h3>t</h3></a>
          <button id="tag-bits" aria-label="Tag, GetBitsHere">GetBitsHere</button>
          <button id="tag-points" aria-label="Tag, Channel Points">x</button>
        </article>
        <a id="tag-link" aria-label="Tag, DropsEnabled" href="/directory/all/tags/DropsEnabled">DropsEnabled</a>
      </main>
      <div class="stream-chat">
        <div class="chat-room__content">
          <button id="chat-drops" aria-label="Drops">d</button>
          <div id="chat-prediction" aria-label="Predictions">p</div>
          <button id="chat-hype" aria-label="Hype Chat">h</button>
          <button id="chat-points" aria-label="Channel Points Balance">c</button>
          <button id="chat-cheer" aria-label="Cheer with Bits">b</button>
          <div id="line" class="chat-line__message" aria-label="somechatter: when are drops and the prediction">when are drops</div>
        </div>
      </div>`
    const hidden = (id) => selectors.some((s) => doc.getElementById(id).matches(s))
    for (const id of [
      'card-drops',
      'tag-drops',
      'card-prediction',
      'card-hype',
      'card-bits',
      'tag-bits',
      'tag-points',
      'tag-link',
      'line',
    ])
      expect(hidden(id), id).toBe(false)
    for (const id of ['chat-drops', 'chat-prediction', 'chat-hype', 'chat-points', 'chat-cheer', 'getbits'])
      expect(hidden(id), id).toBe(true)
  })
})
