/**
 * The first-run tour's cards in order, read from multichat/tour.js TOUR_STEPS so a new card can't leave a
 * walk a card short (12-25: the hide card did, in s19 and s27).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', '..', 'src', 'multichat', 'tour.js'), 'utf8').match(/const TOUR_STEPS = \[([^\]]*)\]/)
if (!SRC) throw new Error('TOUR_STEPS not found in src/multichat/tour.js')
export const TOUR_IDS = [...SRC[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1])
