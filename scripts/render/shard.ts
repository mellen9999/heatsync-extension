/**
 * Sharding for scripts/render-extension.ts. CI runs the render suite as N parallel jobs, each
 * with RENDER_SHARD=<i>/<n>; section number k (in call order) belongs to shard (k mod n) + 1.
 * Every section is in exactly one shard, so the shards together run the whole suite once.
 * Unset, everything runs: `bun run test:render` locally is unchanged.
 */
export type Shard = { index: number; total: number }

export function parseShard(raw: string | undefined): Shard | null {
  if (raw === undefined || raw === '') return null
  const m = /^([1-9]\d*)\/([1-9]\d*)$/.exec(raw)
  if (!m || Number(m[1]) > Number(m[2])) throw new Error(`RENDER_SHARD must look like 2/3 (shard 2 of 3), got "${raw}"`)
  return { index: Number(m[1]), total: Number(m[2]) }
}

/** Does the section called k-th (from 0) run in this shard? */
export function inShard(k: number, shard: Shard | null): boolean {
  return !shard || k % shard.total === shard.index - 1
}
