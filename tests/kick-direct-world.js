/**
 * The kick relay code carved out of the background parts (with the shared wire
 * helpers) and run against a fake browser + a scripted fetch. No kick bridge
 * exists: any window or tab the code opens is recorded in `opened`, and every
 * test that cares asserts it stays empty. Tokens are placeholders.
 */
import { bgLibSource, bgSource } from './bg-src.js'

const SRC = bgSource()
function carve(from, to) {
  const a = SRC.indexOf(from)
  const b = SRC.indexOf(to, a)
  if (a < 0 || b < a) throw new Error(`carve: ${from} … ${to} not found — a part moved`)
  return SRC.slice(a, b)
}
export const KICK_SRC = carve('function rankKickRelayTabs', 'const kickChatroomIdCache')
const PROGRAM = `${bgLibSource()}\n${KICK_SRC}\nreturn { sendKickMessageViaTab, setKickChatModeViaTab, relayViaKickTab, kickModDirect }`

/**
 * A world with no kick tab (or the tabs given). `fetchFn(url, init)` answers the
 * service worker's own call.
 */
export function world({ tabs = [], fetchFn, xsrf = true } = {}) {
  const opened = []
  const fetches = []
  const tabMessages = []
  const browser = {
    cookies: {
      get: async ({ name }) => (name === 'XSRF-TOKEN' ? (xsrf ? { value: 'x%20s' } : null) : { value: 's%20t' }),
    },
    tabs: {
      query: async () => tabs.map((t) => ({ status: 'complete', ...t })),
      sendMessage: async (id, msg) => {
        tabMessages.push({ id, msg })
        const t = tabs.find((x) => x.id === id)
        return t.onMessage ? t.onMessage(msg) : undefined
      },
      create: async (o) => {
        opened.push(o)
        throw new Error('no tab may be created for kick')
      },
    },
    windows: {
      create: async (o) => {
        opened.push(o)
        throw new Error('no window may be created for kick')
      },
    },
  }
  const fakeFetch = async (url, init) => {
    fetches.push({ url, init })
    return fetchFn(url, init)
  }
  const api = new Function('browser', 'fetch', 'log', PROGRAM)(browser, fakeFetch, () => {})
  return { ...api, opened, fetches, tabMessages, browser }
}

export const reply = (status, body) => async () =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
