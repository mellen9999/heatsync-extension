// Tab onto an overlay ("waga0" offered for the catalog's waga) is this message's pick of the BASE word: the
// line ships waga's ref, so a viewer who has no waga can stack it. The synthesized overlay was skipped by
// trackCompletionForAutoAdd (right for auto-add, which must never add a literal "waga0"), and the pin went
// with it: the line shipped no ref for waga (nl_kripp, 2026-12-08, "icecreamsogood waga0").
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import './emote-law-globals.js'
import { lawSendRig } from './helpers/law-send-rig.js'

const INPUT = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
const fn = (name) => {
  const a = INPUT.indexOf(`function ${name}(`)
  if (a === -1) throw new Error(`${name} not found`)
  return INPUT.slice(a, INPUT.indexOf('\n}\n', a) + 2)
}

const rig = lawSendRig({
  viewerPersonalEmotes: new Map(),
  emoteCache: new Map(),
  channelEmoteCaches: { chan: new Map() },
})
const { heldPick, putBackPick } = await import('../src/lib/emote-refs.js')
const acState = { _pinStep: null }
const followPicks = () => {}
const track = new Function(
  'lawPin',
  'recentRemoteCompletions',
  'REMOTE_COMPLETION_CAP',
  `${fn('trackCompletionForAutoAdd')}\nreturn trackCompletionForAutoAdd`,
)(rig.lawPin, new Map(), 300)
const step = new Function('acState', 'heldPick', 'putBackPick', 'followPicks', `${fn('acPinStep')}\nreturn acPinStep`)(
  acState,
  heldPick,
  putBackPick,
  followPicks,
)

const ICE = '01H55ZZKHR0001KZFCFR2TRJ9K'
const WAGA = '01JA78H1M8000E34SZ69AYAM77'
const cdn = (id) => `https://cdn.7tv.app/emote/${id}/2x.webp`
const base = (name, id) => ({ type: 'emote', name, url: cdn(id), source: '7tv', id, zeroWidth: false, remote: true })
const overlayOf = (b) => ({ ...b, name: `${b.name}0`, _synthOverlay: true })

test('Tab onto "waga0" ships waga\'s ref beside the base word\'s', () => {
  rig.reset()
  for (const m of [base('icecreamsogood', ICE), overlayOf(base('waga', WAGA))]) {
    step(m, rig.box)
    track(m)
    acState._pinStep = null // a word typed after it ends the cycle (hideAutocomplete)
  }
  const out = rig.lawShip('icecreamsogood waga0', { twitch: 'chan' }, rig.box)
  expect(out.refs.icecreamsogood.id).toBe(ICE)
  expect(out.refs.waga?.id).toBe(WAGA)
  expect(out.refs.waga0).toBeUndefined()
})

test('cycling the overlay onto another name puts the base name back as it was', () => {
  rig.reset()
  const w = base('waga', WAGA)
  step(overlayOf(w), rig.box)
  track(overlayOf(w))
  step({ type: 'emote', name: 'other', url: cdn(ICE), source: '7tv' }, rig.box)
  expect(rig.lawShip('waga0', { twitch: 'chan' }, rig.box).refs?.waga).toBeUndefined()
})

// An emote really named `test0` that 7tv marks zero-width (the catalog has one, 2026-12-17) is its own pick. It was
// told from a made-up overlay by its spelling (zero-width, ends in 0), so it was never pinned: the box's re-read
// found no picture for the word, drew the chip back as text, and every later Tab did nothing.
test('Tab onto a zero-width emote really named test0 pins it: the box draws it, the line ships its ref', () => {
  rig.reset()
  const m = { ...base('test0', ICE), zeroWidth: true }
  step(m, rig.box)
  track(m)
  expect(rig.lawChip('test0', { twitch: 'chan' })?.e.url).toBe(cdn(ICE))
  const out = rig.lawShip('test0', { twitch: 'chan' }, rig.box)
  expect(out.refs.test0?.id).toBe(ICE)
  expect(out.refs.test).toBeUndefined()
})
