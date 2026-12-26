// whisper or dm a person on the other platform. A whisper is twitch's: a kick or youtube chatter goes by the twitch
// name linked to their heatsync profile, and with none nothing is put in the box (never a same-named stranger on
// twitch). A dm is heatsync's: it needs the chatter to have a heatsync account. Real source: _openWhisperFor and
// _openDmFor out of src/multichat/input.js, run against a scripted profile answer.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
const a = SRC.indexOf('async function _openWhisperFor(')
const FN = SRC.slice(a, SRC.indexOf('function _mentionInMcInput', a))

function world(profile) {
  const seen = { tab: [], toast: [], box: [], asked: [] }
  const f = new Function(
    'switchTab',
    'apiFetch',
    'showToast',
    't',
    '_prefillMcInput',
    `${FN}\nreturn { _openWhisperFor, _openDmFor }`,
  )(
    (id) => seen.tab.push(id),
    async (path) => {
      seen.asked.push(path)
      return profile === undefined ? { ok: false, error: 'no response' } : { ok: true, data: { profile } }
    },
    (m, kind) => seen.toast.push([m, kind]),
    (k, subs) => (subs ? `${k}:${subs.join(',')}` : k),
    (text) => seen.box.push(text),
  )
  return { ...f, seen }
}

test('a kick chatter linked to a twitch account: the whisper box opens addressed to their TWITCH name, found by the kick name + platform', async () => {
  const w = world({ username: 'hsname', twitch_username: 'twitchname' })
  await w._openWhisperFor('KickGuy', 'kick')
  expect(w.seen.asked).toEqual(['/api/profile/kickguy?platform=kick'])
  expect(w.seen.box).toEqual(['/w twitchname '])
  expect(w.seen.toast).toEqual([])
})

test('a kick chatter with no twitch account known: nothing is put in the box, the toast says to dm instead (no wrong-person whisper)', async () => {
  const w = world({ username: 'hsname' })
  await w._openWhisperFor('kickguy', 'kick')
  expect(w.seen.box).toEqual([])
  expect(w.seen.toast).toEqual([['mc_input_no_twitch_try_dm:kickguy', 'error']])
})

test('a kick chatter heatsync does not know at all: no whisper box, and the same when the lookup could not be answered', async () => {
  for (const profile of [null, undefined]) {
    const w = world(profile)
    await w._openWhisperFor('kickguy', 'kick')
    expect(w.seen.box).toEqual([])
    expect(w.seen.toast.length).toBe(1)
  }
})

test('a twitch chatter is whispered as they are: no profile lookup, the twitch name goes in the box', async () => {
  const w = world({})
  await w._openWhisperFor('twitchguy', 'twitch')
  expect(w.seen.asked).toEqual([])
  expect(w.seen.box).toEqual(['/w twitchguy '])
})

test('a dm to a kick chatter goes to the heatsync name on their profile, and says so when they are not on heatsync', async () => {
  const yes = world({ username: 'hsname' })
  await yes._openDmFor('KickGuy', 'kick')
  expect(yes.seen.box).toEqual(['/dm hsname '])
  const no = world({})
  await no._openDmFor('kickguy', 'kick')
  expect(no.seen.box).toEqual([])
  expect(no.seen.toast).toEqual([['mc_input_not_on_heatsync:kickguy', 'error']])
})

test('a youtube chatter reaches whispers the same way kick does: by a linked twitch name or not at all', async () => {
  const w = world({ twitch_username: 'ytlinked' })
  await w._openWhisperFor('@ythandle', 'youtube')
  expect(w.seen.box).toEqual(['/w ytlinked '])
})
