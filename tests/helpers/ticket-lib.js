// src/lib/emote-ticket.js as the bundles embed it (exports stripped, one shared scope): for the harnesses that carve
// bgIrcParseLine / bgIrcRecordToExt / parseIrcLine out of their files and run them with `new Function`, where the
// real bundle would already have these as globals.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const TICKET_LIB = readFileSync(
  join(import.meta.dir, '..', '..', 'src', 'lib', 'emote-ticket.js'),
  'utf8',
).replace(/^export\s+(const|function)\s+/gm, '$1 ')
