/**
 * A clamp note reaches the person in their language by its code (engine noteCodes), not by parsing the
 * engine's english line; an unknown code falls back to that line. Every code the engine can emit has a string
 * in every locale.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import * as engine from '../shared/theme.js'

const SRC = readFileSync(new URL('../src/multichat/theme-ui.js', import.meta.url), 'utf8')
const t = (k, a) => (a ? `${k}|${a.join(',')}` : k)
const noteText = new Function('t', 'hsTheme', `${SRC}\nreturn hsThemeNoteText`)(t, engine)

/** a pick that trips every note: junk slot, light bg, dark text, dark accents */
const BAD = {
  bg: '#ffffff',
  fg: '#111111',
  red: '#220000',
  green: 'nope',
  yellow: '#222200',
  blue: '#000022',
  magenta: '#220022',
  cyan: '#002222',
}

describe('clamp notes by code', () => {
  const { notes, noteCodes } = engine.clampTheme(BAD)

  test('the engine gives a code for every note, index for index', () => {
    expect(noteCodes.length).toBe(notes.length)
    expect(new Set(noteCodes.map((c) => c.code))).toEqual(
      new Set(['slot-bad', 'bg-darkened', 'fg-lightened', 'accent-lightened']),
    )
  })

  test('each code is the locale string for it, never the english fallback', () => {
    const out = notes.map((n, i) => noteText(n, noteCodes[i]))
    for (const [i, o] of out.entries()) expect(o).not.toBe(notes[i])
    expect(out).toContain('mc_theme_note_bg')
    expect(out).toContain('mc_theme_note_fg')
    expect(out).toContain('mc_theme_note_accent|mc_theme_red')
    expect(out).toContain('mc_theme_note_bad|mc_theme_green')
  })

  test('a code this build does not know shows the engine line', () => {
    expect(noteText('something new was changed', { code: 'later-kind' })).toBe('something new was changed')
    expect(noteText('plain line', undefined)).toBe('plain line')
  })

  test('every note string and slot label exists in every locale', () => {
    const keys = [
      'mc_theme_note_bg',
      'mc_theme_note_fg',
      'mc_theme_note_accent',
      'mc_theme_note_bad',
      ...engine.SLOTS.map((s) => `mc_theme_${s}`),
    ]
    for (const loc of readdirSync(new URL('../src/_locales', import.meta.url))) {
      const m = JSON.parse(readFileSync(new URL(`../src/_locales/${loc}/messages.json`, import.meta.url), 'utf8'))
      for (const k of keys) expect(m[k]?.message, `${loc}.${k}`).toBeTruthy()
    }
  })
})
