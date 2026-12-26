// seed-legs.js — a seeded or saved tab gets the other legs heatsync names for the channel.
//
// A twitch page seeds {twitch:x}, a kick page {kick:x}, a youtube @handle page {youtube:url}. Left single-leg the
// panel shows one platform. Mirror of the site's tab heal (client/managers/chat-tabs-manager.js): adopt a missing
// twitch/kick leg only when heatsync says the channel EXISTS (live or offline). Never on a guess — a negative or
// failed probe leaves the entry as it is. The youtube leg is taken only when /api/live/info NAMES one
// (platformUsernames.youtube); it is never guessed from the twitch name. The answer's platformUsernames also give
// the other legs' names when they differ from the page's.
// A leg the viewer cleared in the channel dialog is marked in `legsOff` and is never adopted back.
// Pure and fetch-injected so it is unit-tested alone.
//
// "Exists" is not enough for kick: kick lets anyone hold a name, so a streamer's tab grew a leg onto an
// empty room and every kick send went into it. A guessed kick leg (the twitch name, no kickExplicit) stays
// only if heatsync says the kick channel is a streamer (/api/live/info `streamer`). One rule for every app:
// shared/kick-leg.vectors.json, run by tests/kick-leg-vectors.test.js against mcKickLegVerdict.

const MC_SEED_INFO_PATH = '/api/live/info'
const MC_LEGS = ['twitch', 'kick', 'youtube']
// the shapes a synced leg may have (background isValidSyncedChannel): nothing else reaches irc or a subscribe
const MC_LEG_NAME = { twitch: /^[a-z0-9_]{1,25}$/, kick: /^[a-z0-9_-]{1,25}$/, youtube: /^[\w.-]{1,100}$/ }

/** A leg the viewer cleared on purpose (the channel dialog marks it): heal never puts it back. */
function mcLegOff(e, leg) {
  return Array.isArray(e?.legsOff) && e.legsOff.includes(leg)
}

/** The @handle of an entry's youtube leg (a live url or a bare handle), '' for a channel id or nothing. */
function mcYtHandle(youtube) {
  const m = String(youtube || '').match(/^(?:https?:\/\/(?:www\.|m\.)?youtube\.com\/)?@([\w.-]{1,100})(?:[/?#]|$)/i)
  return m ? m[1].toLowerCase() : ''
}

/** The legs an entry lacks and the viewer did not clear, in twitch, kick, youtube order. */
function mcLegsMissing(e) {
  return MC_LEGS.filter((l) => !e?.[l] && !mcLegOff(e, l))
}

/** The channel name heal asks about: the twitch name, else the kick one, else the youtube handle. */
function mcAnchor(e) {
  if (e?.twitch) return ['twitch', String(e.twitch).toLowerCase()]
  if (e?.kick) return ['kick', String(e.kick).toLowerCase()]
  return ['youtube', mcYtHandle(e?.youtube)]
}

/**
 * The `legsOff` list after an edit of the channel dialog: a leg that was there and is now blank is marked cleared,
 * a leg that is there again is unmarked, a leg that was never there is not marked. [] when nothing is cleared.
 */
export function mcLegsOffAfterEdit(off, was, now) {
  const out = new Set(Array.isArray(off) ? off : [])
  for (const l of MC_LEGS) {
    if (now?.[l]) out.delete(l)
    else if (was?.[l]) out.add(l)
  }
  return MC_LEGS.filter((l) => out.has(l))
}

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

/** Does this answer confirm the leg? (a kick one: and is a streamer) */
function mcLegConfirmed(platform, name, info) {
  if (!(info?.exists || info?.isLive)) return false
  return !(platform === 'kick' && mcKickLegVerdict({ twitch: name }, info.streamer, true) === 'drop')
}

/**
 * Fill the entry's empty legs in place; returns the legs added.
 * One answer per (platform, name) however many legs ask. The first answer's platformUsernames name the legs; a
 * name it does not give is the page's own name (twitch, kick only). A failed probe adds nothing.
 */
export async function mcSeedAdoptLegs(entry, doFetch) {
  const added = []
  const missing = mcLegsMissing(entry)
  const [anchorPlatform, anchorName] = mcAnchor(entry)
  if (!entry || !missing.length || !anchorName) return added
  const answers = new Map()
  const ask = async (platform, name) => {
    const key = `${platform}:${name}`
    if (!answers.has(key)) {
      let info = null
      try {
        info = await doFetch(`${MC_SEED_INFO_PATH}?platform=${platform}&channel=${encodeURIComponent(name)}`)
      } catch {}
      answers.set(key, info && typeof info === 'object' ? info : null)
    }
    return answers.get(key)
  }
  const named = {}
  const note = (info) => {
    const names = info?.platformUsernames
    if (!names || typeof names !== 'object') return
    for (const l of MC_LEGS) {
      const v = typeof names[l] === 'string' ? names[l].replace(/^@/, '').toLowerCase() : ''
      if (v && MC_LEG_NAME[l].test(v) && !named[l]) named[l] = v
    }
  }
  if (anchorPlatform === 'youtube') {
    // no probe names a youtube channel's legs: ask twitch, then kick, for the handle
    note(await ask('twitch', anchorName))
    if (!Object.keys(named).length) note(await ask('kick', anchorName))
  } else {
    note(await ask(anchorPlatform, anchorName))
  }
  for (const leg of missing) {
    let name
    if (leg === 'youtube') {
      name = named.youtube
      if (!name) continue
    } else {
      name = named[leg] || anchorName
      if (!MC_LEG_NAME[leg].test(name)) continue
      if (!mcLegConfirmed(leg, name, await ask(leg, name))) continue
    }
    // the entry may have changed or been cleared while we waited
    if (entry[leg] || mcLegOff(entry, leg)) continue
    entry[leg] = leg === 'youtube' ? `https://www.youtube.com/@${name}/live` : name
    added.push(leg)
  }
  return added
}

/**
 * The synced-list contract: a tab entry always carries `legsOff`, `[]` when nothing is cleared, in twitch, kick,
 * youtube order, because a save without the key reads as "did not look" and the server keeps its stored copy's.
 * Sets it in place on every entry that is an object; a malformed value is rewritten to what it holds validly.
 */
export function mcWriteLegsOff(entries) {
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || typeof e !== 'object') continue
    const off = MC_LEGS.filter((l) => mcLegOff(e, l))
    if (!Array.isArray(e.legsOff) || e.legsOff.length !== off.length || e.legsOff.some((l, i) => l !== off[i]))
      e.legsOff = off
  }
  return entries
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

/** What heal remembers an entry by: its id and the legs it held when asked, so a list that arrives with fewer legs is asked again. */
export function mcHealKey(e) {
  return `${e?.id}|${e?.twitch || ''}|${e?.kick || ''}|${e?.youtube || ''}`
}

/**
 * Heal-on-load: run `adopt(entry)` once per session for every saved entry that
 * lacks a leg the viewer did not clear (and has a name to ask about), at most
 * `cap` probes in flight. `attempted` (a Set of mcHealKey) is the once-per-session memory.
 */
export async function mcHealEntries(entries, adopt, attempted, cap = 3) {
  const todo = (Array.isArray(entries) ? entries : []).filter(
    (e) =>
      e && typeof e === 'object' && !!mcAnchor(e)[1] && mcLegsMissing(e).length > 0 && !attempted.has(mcHealKey(e)),
  )
  for (const e of todo) attempted.add(mcHealKey(e))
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
