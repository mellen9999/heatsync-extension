// src/lib/emote-ticket.js as the bundles embed it (exports stripped, one shared scope): for the harnesses that carve
// bgIrcParseLine / bgIrcRecordToExt / parseIrcLine out of their files and run them with `new Function`, where the
// real bundle would already have these as globals. emote-cw.js comes first, as in build.js's LIB_ORDER and BG_LIB:
// a ticket's refs carry their content warning through it.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const lib = (file) =>
  readFileSync(join(import.meta.dir, '..', '..', 'src', 'lib', file), 'utf8')
    .replace(/^export\s+/gm, '')
    .replace(/^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\.?\/[^'"]+['"];?\s*$/gm, '')

/** src/lib/emote-cw.js, exports stripped */
export const CW_LIB = lib('emote-cw.js')
export const TICKET_LIB = `${CW_LIB}\n${lib('emote-ticket.js')}`
/** src/lib/kick-send-wire.js, exports stripped: the kick badge string the worker's parts read from scope */
export const KICK_WIRE_LIB = lib('kick-send-wire.js')
