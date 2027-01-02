// emote-rungs.js and lib/emote-cw.js are concatenated into the multichat bundle, so
// emotes.js calls their helpers as free names. A test that imports emotes.js as a
// module imports this first, and gets them the way the bundle does: as globals.
import * as cw from '../src/lib/emote-cw.js'
import * as own from './emote-own-size-src.js'
import * as rungs from './emote-rungs-src.js'

Object.assign(globalThis, rungs, own, cw)
