// seed-legs.js — the first-run channel seed gets the same-name other leg.
//
// A twitch page seeds {twitch:x}, a kick page {kick:x}. Left single-leg the
// panel shows one platform, and the two hosts' entries (same id) overwrote each
// other. Mirror of the site's tab heal (client/managers/chat-tabs-manager.js):
// adopt the same-name other platform only when heatsync says the channel
// EXISTS (live or offline). Never on a guess — a negative or failed probe
// leaves the entry single-leg. twitch<->kick only; youtube has no such probe.
// Pure and fetch-injected so it is unit-tested alone.
//
// "Exists" is not enough for kick: kick lets anyone hold a name, so a streamer's tab grew a leg onto an
// empty room and every kick send went into it. A guessed kick leg (the twitch name, no kickExplicit) stays
// only if heatsync says the kick channel is a streamer (/api/live/info `streamer`). One rule for every app:
// shared/kick-leg.vectors.json, run by tests/kick-leg-vectors.test.js against mcKickLegVerdict.

const MC_SEED_INFO_PATH = '/api/live/info'

/** The kick leg nobody typed: it is the twitch name and kickExplicit is absent. */
export function mcGuessedKickLeg(e) {
  const kick = String(e?.kick || '').toLowerCase()
  return !!kick && !e?.kickExplicit && kick === String(e?.twitch || '').toLowerCase()
}

/**
 * keep | drop for a kick leg given `streamer` (true, false, or undefined = kick did not say).
 * adopt: the leg is only proposed, taken on a yes alone. Present: dropped on a conclusive no alone.
 */
export function mcKickLegVerdict(e, streamer, adopt = false) {
  if (adopt) return streamer === true ? 'keep' : 'drop'
  if (!mcGuessedKickLeg(e)) return 'keep'
  return streamer === false ? 'drop' : 'keep'
}

/** The missing leg's name when heatsync confirms it exists (a kick one: and is a streamer), else ''. */
export async function mcSeedProbeLeg(platform, name, doFetch) {
  if ((platform !== 'twitch' && platform !== 'kick') || !name) return ''
  try {
    // doFetch(path) -> the parsed body or null. In the ext it is the background's
    // api_fetch relay: a content script's own fetch is blocked by CORS.
    const info = await doFetch(`${MC_SEED_INFO_PATH}?platform=${platform}&channel=${encodeURIComponent(name)}`)
    if (!(info?.exists || info?.isLive)) return ''
    if (platform === 'kick' && mcKickLegVerdict({ twitch: name }, info.streamer, true) === 'drop') return ''
    return name
  } catch {
    return ''
  }
}

/** Fill the entry's empty twitch/kick leg(s) in place; returns the legs added. */
export async function mcSeedAdoptLegs(entry, doFetch) {
  const added = []
  const name = entry?.twitch || entry?.kick
  if (!name || (entry.twitch && entry.kick)) return added
  const missing = entry.twitch ? 'kick' : 'twitch'
  const found = await mcSeedProbeLeg(missing, name, doFetch)
  if (found && !entry[missing]) {
    entry[missing] = found
    added.push(missing)
  }
  return added
}

/**
 * Merge storage's copy of an entry into ours without losing a leg another tab
 * added. A leg we blank on purpose stays blank: it is only taken from `theirs`
 * when it differs from what we last persisted (`prev`), i.e. someone else set it.
 */
export function mcMergeLegs(mine, theirs, prev) {
  for (const leg of ['twitch', 'kick', 'youtube']) {
    if (!mine[leg] && theirs?.[leg] && (!prev || theirs[leg] !== prev[leg])) mine[leg] = theirs[leg]
  }
  // extra channels: a tab that has none of its own list (never had one) takes what another tab or device set; a list
  // it has, even an empty one (the extras were removed on purpose), stays as it is
  if (
    !Array.isArray(mine.more) &&
    Array.isArray(theirs?.more) &&
    JSON.stringify(theirs.more) !== JSON.stringify(prev?.more)
  ) {
    mine.more = theirs.more
  }
  return mine
}

/**
 * Heal-on-load: run `adopt(entry)` once per session for every saved entry that
 * holds exactly one of twitch/kick (what the old seed left behind), at most
 * `cap` probes in flight. `attempted` (a Set of ids) is the once-per-session memory.
 */
export async function mcHealEntries(entries, adopt, attempted, cap = 3) {
  const todo = (Array.isArray(entries) ? entries : []).filter(
    (e) => e && typeof e === 'object' && !!e.twitch !== !!e.kick && !attempted.has(e.id),
  )
  for (const e of todo) attempted.add(e.id)
  let i = 0
  const worker = async () => {
    while (i < todo.length) {
      const e = todo[i++]
      try {
        await adopt(e)
      } catch {}
    }
  }
  await Promise.all(Array.from({ length: Math.min(cap, todo.length) }, worker))
  return todo.length
}

/**
 * Drop the guessed kick leg of every saved entry whose kick channel is a parked name (not a streamer): once per
 * session per entry (`checked`), `cap` probes in flight. The entry is changed in place (kick blanked, its
 * sendTargets.kick removed); `{entry, kick}` of each is returned so the caller saves ONCE and leaves the kick room.
 * Anything but a conclusive no keeps the leg.
 */
export async function mcPruneGhostKick(entries, doFetch, checked, cap = 3) {
  const todo = (Array.isArray(entries) ? entries : []).filter(
    (e) => e && typeof e === 'object' && mcGuessedKickLeg(e) && !checked.has(e.id),
  )
  for (const e of todo) checked.add(e.id)
  const dropped = []
  let i = 0
  const worker = async () => {
    while (i < todo.length) {
      const e = todo[i++]
      try {
        const info = await doFetch(`${MC_SEED_INFO_PATH}?platform=kick&channel=${encodeURIComponent(e.kick)}`)
        if (mcKickLegVerdict(e, info?.streamer) !== 'drop') continue
        dropped.push({ entry: e, kick: e.kick })
        e.kick = ''
        if (e.sendTargets && 'kick' in e.sendTargets) delete e.sendTargets.kick
      } catch {}
    }
  }
  await Promise.all(Array.from({ length: Math.min(cap, todo.length) }, worker))
  return dropped
}
