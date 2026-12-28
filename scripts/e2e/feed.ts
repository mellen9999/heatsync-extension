/** An independent read of a twitch room, to tell a quiet chat from one the panel lost. */

type Line = { id: string; ts: number; user: string }
/** An anonymous read-only irc socket on a channel. Never sends a chat line. */
export function openFeed(channel: string) {
  const lines: Line[] = []
  const deletedIds = new Set<string>()
  const clearedUsers = new Set<string>() // user ids a timeout or ban hit
  const userOf = new Map<string, string>() // message id → user id
  let alive = false
  const ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443')
  ws.onopen = () => {
    ws.send('CAP REQ :twitch.tv/tags twitch.tv/commands\r\n')
    ws.send(`NICK justinfan${Math.floor(10_000 + Math.random() * 89_999)}\r\n`)
    ws.send(`JOIN #${channel}\r\n`)
  }
  ws.onmessage = (e) => {
    for (const raw of String(e.data).split('\r\n')) {
      if (!raw) continue
      if (raw.startsWith('PING')) {
        ws.send(raw.replace('PING', 'PONG') + '\r\n')
        continue
      }
      if (!raw.startsWith('@')) continue
      const sp = raw.indexOf(' ')
      const tags: Record<string, string> = {}
      for (const kv of raw.slice(1, sp).split(';')) {
        const i = kv.indexOf('=')
        tags[kv.slice(0, i)] = kv.slice(i + 1)
      }
      const rest = raw.slice(sp + 1)
      const cmd = rest.split(' ')[rest.startsWith(':') ? 1 : 0]
      if (cmd === 'PRIVMSG' && tags.id) {
        alive = true
        lines.push({ id: tags.id, ts: Number(tags['tmi-sent-ts']) || Date.now(), user: tags['user-id'] || '' })
        userOf.set(tags.id, tags['user-id'] || '')
      } else if (cmd === 'CLEARMSG' && tags['target-msg-id']) deletedIds.add(tags['target-msg-id'])
      else if (cmd === 'CLEARCHAT' && tags['target-user-id']) clearedUsers.add(tags['target-user-id'])
    }
  }
  return {
    lines,
    deletedIds,
    clearedUsers,
    isAlive: () => alive,
    gone: (l: Line) => deletedIds.has(l.id) || (!!l.user && clearedUsers.has(l.user)),
    close: () => {
      try {
        ws.close()
      } catch {}
    },
  }
}

/** The busiest of a few live twitch rooms, by the lines each says in 12s. */
export async function busiestTwitch(candidates: string[]): Promise<string> {
  const feeds = candidates.map(openFeed)
  await new Promise((r) => setTimeout(r, 12_000))
  const counts = feeds.map((f) => f.lines.length)
  for (const f of feeds) f.close()
  return candidates[counts.indexOf(Math.max(...counts))]
}
