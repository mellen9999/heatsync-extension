/**
 * The fixture web for the firefox render rig (render-firefox.ts): every host the add-on talks to answered by ONE
 * local https server, so real Firefox loads the same fixture pages the chromium rig fulfils with route(), with no
 * network and nothing ever sent to a real platform or to heatsync.org.
 *
 * Firefox has no request interception an extension test can lean on, so the hosts are moved instead:
 *   - network.dns.localDomains  every host below resolves to 127.0.0.1
 *   - network.socket.forcePort  443 goes to the server's port (one port for pages, api and the irc socket)
 *   - a throwaway CA, trusted in the profile's NSS db with certutil, and a leaf it signed (SANs for every host)
 * The page URL stays `https://www.twitch.tv/...`, so the content scripts inject for real.
 *
 * The server speaks: the three platform fixtures (render/lib.ts PLATFORMS), the twitch irc socket (the same mock
 * the chromium rig uses), and a stand-in heatsync.org that keeps emote tickets in memory (POST files a ticket, GET
 * answers one). Needs openssl and certutil (nss-tools); the caller says out loud when they are missing.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ONE_PX_PNG, PLATFORMS, fixtureHtml } from '../render/lib'
import { ircRespond } from './mock-irc'
import { mkTmp } from './tmp'

const IRC_HOST = 'irc-ws.chat.twitch.tv'
const PAGE_HOSTS: Record<string, (typeof PLATFORMS)[number]> = {
  'www.twitch.tv': PLATFORMS[0],
  'kick.com': PLATFORMS[1],
  'www.youtube.com': PLATFORMS[2],
}
const IMAGE_HOSTS = [
  'cdn.heatsync.org',
  'static-cdn.jtvnw.net',
  'cdn.7tv.app',
  'cdn.betterttv.net',
  'cdn.frankerfacez.com',
  'files.kick.com',
]
const API_HOSTS = [
  'heatsync.org',
  'api.twitch.tv',
  'gql.twitch.tv',
  'web.kick.com',
  '7tv.io',
  'api.7tv.app',
  'api.betterttv.net',
  'api.frankerfacez.com',
]
const SOCKET_HOSTS = ['wss.heatsync.org', 'eventsub.wss.twitch.tv', 'events.7tv.io', 'sockets.betterttv.net']
export const HOSTS = [IRC_HOST, ...Object.keys(PAGE_HOSTS), ...IMAGE_HOSTS, ...API_HOSTS, ...SOCKET_HOSTS]

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS })

export type TicketRefs = Record<string, { p: string; id: string; url?: string; z?: boolean; a?: boolean }>

export function haveCertTools() {
  return !!Bun.which('openssl') && !!Bun.which('certutil')
}

/** Start the server and make a profile dir that trusts it. `prefs` go to launchFirefox, `profile` is its kept profile. */
/** `imageDelayMs`: every picture host answers that much later (a slow cdn); `history`: the backlog a room sends on join; `recent`: the lines heatsync's recent-messages route answers for a room; `roomEmotes`: the list a twitch room's emote route answers (or a function of the room); `globals`: the twitch globals' route; `pageExtra`: html added to every fixture page; `cards`: the profile a person's card route answers, by login */
export function startFixtureWeb(opts: { imageDelayMs?: number; history?: (chan: string) => string[]; recent?: (room: string) => string[]; roomEmotes?: unknown[] | ((room: string) => unknown[]); globals?: unknown[]; pageExtra?: string; cards?: Record<string, unknown> } = {}) {
  const dir = mkTmp('hs-ext-ffweb-')
  const profile = join(dir, 'profile')
  execFileSync('mkdir', [profile])
  // a throwaway CA (the only thing the profile trusts) and a leaf for every host, signed by it: firefox will not
  // take a self-signed leaf as its own anchor
  const sh = (cmd: string, ...args: string[]) => execFileSync(cmd, args, { stdio: 'ignore', cwd: dir })
  sh('openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '1', '-nodes', '-subj', '/CN=heatsync-fixture-ca', '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign')
  sh('openssl', 'req', '-newkey', 'rsa:2048', '-keyout', 'key.pem', '-out', 'leaf.csr', '-nodes', '-subj', '/CN=heatsync-fixture')
  writeFileSync(join(dir, 'leaf.ext'), `subjectAltName=${HOSTS.map((h) => `DNS:${h}`).join(',')}\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n`)
  sh('openssl', 'x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'cert.pem', '-days', '1', '-extfile', 'leaf.ext')
  const [cert, key] = [join(dir, 'cert.pem'), join(dir, 'key.pem')]
  execFileSync('certutil', ['-N', '-d', `sql:${profile}`, '--empty-password'], { stdio: 'ignore' })
  execFileSync('certutil', ['-A', '-d', `sql:${profile}`, '-n', 'hs-fixture-ca', '-t', 'CT,,', '-i', join(dir, 'ca.pem')], {
    stdio: 'ignore',
  })

  const frames: string[] = []
  /** every request that reached the server, "METHOD host/path" */
  const requests: string[] = []
  const posted: Array<{ path: string; body: any }> = []
  const irc = new Set<any>()
  const hs = new Set<any>()
  const tickets = new Map<string, TicketRefs>()
  /** what the catalog search knows under ffz (a Tab's answer): {id, name}; a pick from here is one a room cannot read back */
  const ffz: Array<{ id: number; name: string; zeroWidth?: boolean }> = []
  let filed = 0
  let echoes = 0

  const server = Bun.serve({
    port: 0,
    tls: { key: readFileSync(key), cert: readFileSync(cert) },
    async fetch(req: Request, srv: any) {
      const url = new URL(req.url)
      const host = url.hostname
      if (srv.upgrade(req, { data: { host } })) return undefined as any
      requests.push(`${req.method} ${host}${url.pathname}`)
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
      if (host === 'heatsync.org') {
        if (url.pathname === '/api/emote-tickets' && req.method === 'POST') {
          const body = await req.json().catch(() => null)
          posted.push({ path: url.pathname, body })
          // a ticket is a number under 240^3; its id is that number in base 36
          const id = (4242 + filed++).toString(36)
          tickets.set(id, body?.refs ?? {})
          return json({ id })
        }
        const t = url.pathname.match(/^\/api\/emote-tickets\/([0-9a-z]+)$/)
        if (t && req.method === 'GET') {
          const refs = tickets.get(t[1])
          return refs ? json({ refs }) : json({ error: 'no such ticket' }, 404)
        }
        // the cosmetics batch: only user 77 has a badge, so a row shows it and others do not
        // the catalog search Tab and the picker ask first (and only: a provider direct call would carry no scan flag)
        if (url.pathname === '/api/emote-search') {
          const q = (url.searchParams.get('q') || '').toLowerCase()
          const hits = ffz.filter((e) => e.name.toLowerCase().includes(q))
          const rows = hits.map((e) => ({ id: e.id, name: e.name, url: `https://cdn.frankerfacez.com/emote/${e.id}/1`, ...(e.zeroWidth && { zeroWidth: true }) }))
          return json({ results: { '7tv': [], bttv: [], ffz: rows } })
        }
        // a room's own emote list, when the run gave one (the latency bench's catalog)
        if (opts.roomEmotes && /^\/api\/emotes\/twitch\/channel\/[^/]+$/.test(url.pathname)) {
          const room = url.pathname.split('/').pop() || ''
          return json({ emotes: typeof opts.roomEmotes === 'function' ? opts.roomEmotes(room) : opts.roomEmotes })
        }
        if (opts.globals && url.pathname === '/api/emotes/twitch/global') return json({ emotes: opts.globals })
        const recent = url.pathname.match(/^\/api\/recent-messages\/([^/]+)$/)
        if (opts.recent && recent) return json({ messages: opts.recent(recent[1]).map((l) => l.trimEnd()) })
        // a person's card: the profile a login maps to in the run's `cards`, none for anyone else
        if (url.pathname === '/api/card' && req.method === 'POST' && opts.cards) {
          const body = await req.json().catch(() => null)
          return json({ profile: opts.cards[String(body?.login || '')] ?? null, followage: null, corpus: null, note: null, recent: null })
        }
        if (url.pathname === '/api/paints') return json({ paints: {}, plus: {}, colors: {}, badges: { '77': 'early_supporter' } })
        if (/\.(png|webp|gif)$/.test(url.pathname)) return new Response(ONE_PX_PNG, { headers: { ...CORS, 'content-type': 'image/png' } })
        return json({}, 404)
      }
      if (IMAGE_HOSTS.includes(host)) {
        if (opts.imageDelayMs) await new Promise((r) => setTimeout(r, opts.imageDelayMs))
        return new Response(ONE_PX_PNG, { headers: { ...CORS, 'content-type': 'image/png' } })
      }
      const page = PAGE_HOSTS[host]
      if (page) {
        // twitch's own cookies, set here so the add-on finds a signed-in twitch the way a person's browser has
        if (url.pathname === '/__prime') {
          const h = new Headers({ 'content-type': 'text/html' })
          h.append('set-cookie', 'auth-token=harnesstoken0000; Domain=.twitch.tv; Path=/; Secure')
          h.append('set-cookie', 'login=probeuser; Domain=.twitch.tv; Path=/; Secure')
          return new Response('<!doctype html><title>prime</title>', { headers: h })
        }
        if (url.pathname.startsWith('/api/')) return json({}, 404)
        return new Response(fixtureHtml(page.body + (opts.pageExtra ?? '')), { headers: { 'content-type': 'text/html' } })
      }
      return json({}, 404)
    },
    websocket: {
      open(ws: any) {
        if (ws.data.host === IRC_HOST) irc.add(ws)
        else if (ws.data.host === 'heatsync.org') hs.add(ws)
      },
      close(ws: any) {
        irc.delete(ws)
        hs.delete(ws)
      },
      message(ws: any, msg: any) {
        if (ws.data.host !== IRC_HOST) return
        for (const line of String(msg).split('\r\n')) {
          if (!line) continue
          frames.push(line)
          ircRespond(line, ws, irc, () => ++echoes, opts.history)
        }
      },
    },
  })

  return {
    profile,
    /** launchFirefox prefs that move every host to this server */
    prefs: {
      'network.dns.localDomains': HOSTS.join(','),
      'network.socket.forcePort': `443=${server.port}`,
      // no DNS-over-https or proxy between the add-on and the local server
      'network.trr.mode': 5,
      'network.proxy.type': 0,
    },
    /** what the add-on sent the irc socket, line by line */
    frames,
    requests,
    /** bodies POSTed to the stand-in heatsync.org */
    posted,
    /** tickets the stand-in holds: id -> refs. Set one to have a line's ticket answer. */
    tickets,
    ffz,
    /** a line from the room (twitch irc) to every connected add-on */
    push(raw: string) {
      for (const c of irc) {
        try {
          c.send(raw)
        } catch (_) {}
      }
    },
    /** how many add-on sockets are open on the stand-in heatsync.org */
    hsSockets: () => hs.size,
    /** a push from heatsync.org's socket (what the server tells a room live: chat:refs, chat:origin) */
    pushHeatsync(frame: unknown) {
      for (const c of hs) {
        try {
          c.send(JSON.stringify(frame))
        } catch (_) {}
      }
    },
    stop() {
      server.stop(true)
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
