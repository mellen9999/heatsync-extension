/**
 * What a canary run sends to heatsync.org, said in the summary and checked: the extension in the
 * browser must never be counted as an install. It is not: a load from disk is an unpacked
 * "development" install, and src/background/01-core.js mayCountInstall() sends the kill-switch
 * poll with no id for those (isDevInstall), so the site's check-in counter
 * (server/routes/extension-health.ts, which counts only a request that carries `id`) sees nothing.
 * If that ever stopped being true, 144 runs a day would read as 144 installs: this says so.
 */

export type Sent = { total: number; paths: Record<string, number>; withId: number }

/** every request to heatsync.org by its first two path segments (no query, no names, no ids), and how many check-ins carried an install id */
export function sentOf(urls: string[]): Sent {
  const out: Sent = { total: 0, paths: {}, withId: 0 }
  for (const raw of urls) {
    let u: URL
    try {
      u = new URL(raw)
    } catch {
      continue
    }
    if (u.hostname !== 'heatsync.org' && !u.hostname.endsWith('.heatsync.org')) continue
    out.total++
    // two segments, never the third: /api/profile/<a chatter> and /api/channel/<a channel> carry names
    const path = `/${u.pathname.split('/').filter(Boolean).slice(0, 2).join('/')}`
    out.paths[path] = (out.paths[path] ?? 0) + 1
    if (u.pathname === '/api/extension/health' && u.searchParams.has('id')) out.withId++
  }
  return out
}

const seen = new WeakMap<object, string[]>()

/** record every request the browser context makes (pages and the extension's worker) */
// biome-ignore lint/suspicious/noExplicitAny: a playwright context
export function watchSent(ctx: any) {
  const urls: string[] = []
  seen.set(ctx, urls)
  ctx.on('request', (r: { url(): string }) => urls.push(r.url()))
}

// biome-ignore lint/suspicious/noExplicitAny: a playwright context
export const sentBy = (ctx: any): Sent => sentOf(seen.get(ctx) ?? [])
