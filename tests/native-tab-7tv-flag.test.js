// twitch's own chat box (the page-world Tab hook, autocomplete-hook.js) pages the catalog when local matches run out.
// That hook cannot read the viewer's content settings or the scanner's flags, so it asks content.js (isolated world),
// which asks heatsync's /api/emote-search (scanner + 7tv's own flag folded into cw_cats) and leaves out what the
// viewer has not opted in to (both halves, nativeCwShow). A server that cannot answer offers nothing. Real code on
// both sides, carved out: fetch7tvCycleMatches (page) and the heatsync-remote-search handler (content.js).
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CW_SETTING_BY_CAT, cwCatsOf, cwHiddenCat } from '../src/lib/emote-cw.js'

const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'content', f), 'utf8')
const between = (src, a, b) => {
  const i = src.indexOf(a)
  const j = src.indexOf(b, i)
  if (i === -1 || j === -1) throw new Error(`carve markers moved: ${a} .. ${b}`)
  return src.slice(i, j)
}
const PAGE = between(
  read('autocomplete-hook.js'),
  '  const _remoteWaiters = new Map()',
  '  // A Tab on a word with no local match',
)
const HANDLER = between(
  read('content.js'),
  "      if (event.data?.type === 'heatsync-remote-search'",
  '      // Predictions/polls chip',
)

// content.js half: what a search message posts back, given the server's answer and the viewer's opt-ins
async function contentAnswer(answer, show = {}) {
  const posted = []
  const run = new Function('event', 'browser', 'nativeCwHidden', 'window', `return (async () => {\n${HANDLER}\n})()`)
  const nativeCwHidden = (e) => !!cwHiddenCat(cwCatsOf(e), (key) => show[key])
  const browser = {
    runtime: {
      sendMessage: async () => {
        if (answer instanceof Error) throw answer
        return answer
      },
    },
  }
  await run({ data: { type: 'heatsync-remote-search', rid: 7, search: 'lew' } }, browser, nativeCwHidden, {
    location: { origin: 'https://x' },
    postMessage: (m) => posted.push(m),
  })
  return posted[0]
}

const row = (name, extra = {}) => ({ name, url: `https://cdn.7tv.app/emote/${name}/1x.webp`, id: name, ...extra })
const served = {
  ok: true,
  data: {
    results: {
      '7tv': [row('clean'), row('spicy', { cw_cats: ['sexual'], nsfw: true }), row('gory', { cw_cats: ['gore'] })],
    },
  },
}

test('content half: flagged emotes are left out until the viewer opted in to that category', async () => {
  const none = await contentAnswer(served)
  expect(none.rows.map((r) => r.name)).toEqual(['clean'])
  const sexualOnly = await contentAnswer(served, { [CW_SETTING_BY_CAT.sexual]: true })
  expect(sexualOnly.rows.map((r) => r.name)).toEqual(['clean', 'spicy'])
  const all = await contentAnswer(served, { viewer_show_sexual: true, viewer_show_gore: true })
  expect(all.rows.map((r) => r.name)).toEqual(['clean', 'spicy', 'gory'])
  expect(none.rid).toBe(7)
})

test('content half: a server that cannot answer sends null, never an unfiltered list', async () => {
  expect((await contentAnswer({ ok: false, status: 503 })).rows).toBeNull()
  expect((await contentAnswer(new Error('down'))).rows).toBeNull()
})

// page half: the hook offers what content.js sent back and nothing it did not
function pageRun(reply) {
  const cycleState = { matches: [], searchTerm: 'lew', lastCycledEmote: null }
  const listeners = []
  const win = {
    addEventListener: (_t, fn) => listeners.push(fn),
    postMessage: (m) =>
      queueMicrotask(() =>
        listeners.forEach((fn) => {
          fn({
            source: win,
            origin: 'https://x',
            data: { type: 'heatsync-remote-search-result', rid: m.rid, rows: reply },
          })
        }),
      ),
  }
  win.self = win
  const run = new Function(
    'fetch',
    'window',
    'location',
    'acSignal',
    'cycleState',
    'showCycleTooltip',
    'replayWaitingTab',
    `${PAGE}\nreturn fetch7tvCycleMatches`,
  )(
    () => {
      throw new Error('the page world must not call a provider')
    },
    win,
    { origin: 'https://x' },
    undefined,
    cycleState,
    () => {},
    () => {},
  )
  return { run, cycleState }
}

test('page half: offers the rows content.js sent, and no network call of its own', async () => {
  const { run, cycleState } = pageRun([{ name: 'lewdB', url: 'https://cdn.7tv.app/emote/B/1x.webp', zeroWidth: false }])
  await run('lew')
  expect(cycleState.matches.map((m) => m.name)).toEqual(['lewdB'])
  expect(cycleState.remoteFetched).toBe(true)
})

test('page half: a null answer offers nothing and stops asking', async () => {
  const { run, cycleState } = pageRun(null)
  await run('lew')
  expect(cycleState.matches).toEqual([])
  expect(cycleState.remoteFetched).toBe(true)
})
