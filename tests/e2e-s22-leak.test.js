import { describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { heard, recordPlayer, stirred, stopPlayer } from '../scripts/e2e/s22-leak.ts'

/** the page half, run the way evaluate runs it (from its source) over a fake player on a fake clock */
function page() {
  const win = new Window()
  const doc = win.document
  const video = doc.createElement('video')
  const state = { now: 0, ct: 100 }
  Object.defineProperty(video, 'currentTime', { get: () => state.ct })
  Object.defineProperty(video, 'paused', { get: () => false })
  doc.body.appendChild(video)
  let sample = () => {}
  const inPage = (fn) =>
    new Function('window', 'document', 'performance', 'setInterval', 'clearInterval', `return (${fn})()`)(
      win,
      doc,
      { now: () => state.now },
      (f) => {
        sample = f
        return 1
      },
      () => {},
    )
  inPage(recordPlayer)
  /** the player plays on for ms */
  const play = (ms) => {
    for (let i = 0; i < ms; i += 50) {
      state.now += 50
      state.ct += 0.05
      sample()
    }
  }
  const seek = (s) => {
    state.ct += s
    video.dispatchEvent(new win.Event('seeking'))
  }
  // the fake player's hotkey, on the document as a host binds it
  doc.addEventListener('keydown', (e) => e.key === 'l' && seek(10))
  const press = (key) => {
    const from = state.now
    doc.body.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true }))
    return [from, state.now, key]
  }
  return { play, seek, press, stop: () => inPage(stopPlayer) }
}

describe('s22: a key is blamed only for what the player did right after it', () => {
  test('a key that reaches the player fails', () => {
    const p = page()
    p.play(1000)
    const presses = [p.press('l')]
    p.play(1000)
    expect(heard(p.stop(), presses)).toEqual(['seeking after l', 'seek 10.0s after l'])
  })

  test('a jump long after a key is not the key, and the no-key look still sees it', () => {
    const p = page()
    p.play(1000)
    const presses = [p.press('j')]
    p.play(1000)
    p.seek(11.6)
    p.play(1000)
    const rec = p.stop()
    expect(heard(rec, presses)).toEqual([])
    expect(stirred(rec).join(' ')).toContain('seek 11.6s')
  })

  test('quiet playback is quiet', () => {
    const p = page()
    const presses = [p.press('j')]
    p.play(3000)
    const rec = p.stop()
    expect(heard(rec, presses)).toEqual([])
    expect(stirred(rec)).toEqual([])
  })
})
