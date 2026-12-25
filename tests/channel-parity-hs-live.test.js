import { describe, expect, test } from 'bun:test'
import { fillHsLiveLeg, parseYoutubeChannelType, ytHandleLiveUrl } from '../src/lib/utils.js'

describe('fillHsLiveLeg', () => {
  test('a twitch-only tab gains the youtube leg from a youtube row', () => {
    const e = { id: 'streamer_d_3', twitch: 'streamer_d_3', kick: '', youtube: '' }
    expect(fillHsLiveLeg(e, 'yt', 'streamer_d_3')).toBe(true)
    expect(e.youtube).toBe('https://www.youtube.com/@streamer_d_3/live')
    expect(e.twitch).toBe('streamer_d_3')
  })
  test('never overwrites an existing leg', () => {
    const e = { id: 'x', twitch: 'x', kick: '', youtube: 'https://www.youtube.com/@other/live' }
    expect(fillHsLiveLeg(e, 'yt', 'x')).toBe(false)
    expect(e.youtube).toBe('https://www.youtube.com/@other/live')
  })
  test('fills kick', () => {
    const e = { id: 'x', twitch: 'x', kick: '', youtube: '' }
    expect(fillHsLiveLeg(e, 'kick', 'x')).toBe(true)
    expect(e.kick).toBe('x')
  })
})

describe('ytHandleLiveUrl', () => {
  test('binds /@handle/live', () => {
    expect(ytHandleLiveUrl('/@Streamer_d_3/live')).toBe('https://www.youtube.com/@streamer_d_3/live')
    expect(ytHandleLiveUrl('/@streamer_d_3/live/')).toBe('https://www.youtube.com/@streamer_d_3/live')
  })
  test('ignores other pages', () => {
    expect(ytHandleLiveUrl('/@streamer_d_3')).toBe('')
    expect(ytHandleLiveUrl('/@streamer_d_3/streams')).toBe('')
    expect(ytHandleLiveUrl('/watch')).toBe('')
    expect(parseYoutubeChannelType('/@a/live', '')).toBe('handle')
  })
})
