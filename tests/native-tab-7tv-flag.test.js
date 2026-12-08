// twitch's own chat box (the page-world Tab hook, autocomplete-hook.js) pages 7tv's catalog directly when local
// matches run out. That hook cannot read the viewer's content settings, so an emote 7tv flags sexual is never
// offered there; it asks 7tv for the flag. Real code: fetch7tvCycleMatches carved out, 7tv stubbed.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'autocomplete-hook.js'), 'utf8')
const between = (a, b) => {
  const i = src.indexOf(a)
  const j = src.indexOf(b, i)
  if (i === -1 || j === -1) throw new Error(`carve markers moved: ${a} .. ${b}`)
  return src.slice(i, j)
}
const FETCH = between('  const SEVEN_TV_GQL =', '  // A Tab on a word with no local match')

test("a 7tv-flagged emote never joins the native Tab cycle; 7tv's flag is asked for", async () => {
  const bodies = []
  const cycleState = { matches: [], searchTerm: 'lew', lastCycledEmote: null }
  const run = new Function(
    'fetch',
    'cycleState',
    'showCycleTooltip',
    'replayWaitingTab',
    `${FETCH}\nreturn fetch7tvCycleMatches`,
  )(
    async (_url, init) => {
      bodies.push(JSON.parse(init.body))
      const items = [
        { id: 'A', defaultName: 'lewdA', flags: { nsfw: true } },
        { id: 'B', defaultName: 'lewdB', flags: { nsfw: false } },
      ]
      return { ok: true, json: async () => ({ data: { emotes: { search: { items } } } }) }
    },
    cycleState,
    () => {},
    () => {},
  )
  await run('lew')
  expect(bodies[0].query).toContain('nsfw')
  expect(cycleState.matches.map((m) => m.name)).toEqual(['lewdB'])
})
