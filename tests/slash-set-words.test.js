import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { coerceSettingValue, SETTINGS, validateSettingValue } from '../src/lib/settings-schema.js'
import { SET_WORDS } from '../src/multichat/slash-registry.js'

// "/set zebra on", "/set links off", "/set vi on": short words, one list with the site (registry SET_WORDS), each
// standing for a setting that does the same thing in both apps. The extension's own aliases keep working.
const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'set-command.js'), 'utf8')
const a = SRC.indexOf('function runSetCommand')
const carved = SRC.slice(a, SRC.indexOf('\n}\n', a) + 3)
const def = (key) => SETTINGS.find((d) => d.key === key)

const run = (rest) => {
  const stored = {}
  const toasts = []
  const g = {
    SETTINGS,
    SET_WORDS,
    t: (k, subs) => `${k}${subs ? `:${subs.join(',')}` : ''}`,
    showToast: (m, kind) => toasts.push([m, kind]),
    clearInput: () => {},
    setSetting: (key, value) => {
      const v = coerceSettingValue(def(key), value)
      if (v === undefined || !validateSettingValue(def(key), v)) return false
      stored[key] = v
      return true
    },
    getSetting: (key) => stored[key],
  }
  new Function(...Object.keys(g), `${carved}\nreturn runSetCommand`)(...Object.values(g))(rest, {})
  return { stored, toast: toasts.at(-1) }
}

test('every word in the list is a setting the extension has, and a switch or a slider it can set', () => {
  for (const [word, { ext }] of Object.entries(SET_WORDS)) {
    expect(word, word).toBe(word.toLowerCase())
    const d = def(ext)
    expect(d, `${word} -> ${ext}`).toBeDefined()
    expect(['bool', 'enum', 'range', 'text'], word).toContain(d.type)
  }
})

test('a shared word lands on the extension key, and the aliases it already had still do', () => {
  expect(run('links off').stored).toEqual({ linksEnabled: false })
  expect(run('vi on').stored).toEqual({ viMode: true })
  expect(run('badges off').stored).toEqual({ showPlatformBadges: false })
  expect(run('autohide on').stored).toEqual({ autoHideEmpty: true })
  expect(run('volume 40').stored.mentionSoundVolume).toBeCloseTo(0.4, 10)
  expect(run('zebra on').stored).toEqual({ zebra: true })
  expect(run('readablenames off').stored).toEqual({ hs_readable_names: false })
})

test('a word that is nothing stays unknown', () => {
  expect(run('nonsense on').toast).toEqual(['mc_input_set_unknown:nonsense', 'error'])
})
