// The own-size helpers (src/multichat/emote-own-size.js) as real functions, the way emote-rungs-src.js does it:
// the file is concatenated into the multichat bundle (no imports, no exports), so a test reads it and evaluates it.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'emote-own-size.js'), 'utf8')

export const { hsEmoteNat, hsNatStyle, hsNatLearn, _hsEmoteNat } = new Function(
  `${SRC}\nreturn { hsEmoteNat, hsNatStyle, hsNatLearn, _hsEmoteNat }`,
)()
