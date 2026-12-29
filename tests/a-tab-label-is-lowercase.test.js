// A tab's label is its channel's name in lowercase, wherever the saved name got its capitals (a youtube channel's
// display name, an older saved entry): drawn lowercase, stored as it was, on a fresh draw and after a restore.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mainSource } from './main-src.js'

const MAIN = mainSource()
const LEGS = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'tab-legs.js'), 'utf8')
const start = MAIN.indexOf('function ytTabNameOf(ch)')
const block = MAIN.slice(start, MAIN.indexOf('// RENDER PATCHING', start))

function draw(channels, links = new Map()) {
  const tabs = []
  const scroll = {
    querySelector: () => null,
    appendChild: (t) => tabs.push(t),
  }
  const bar = {
    querySelectorAll: () => [],
    querySelector: () => scroll,
  }
  const fakeDoc = {
    createElement: () => ({ dataset: {}, setAttribute() {}, className: '', textContent: '', title: '' }),
  }
  const legs = new Function('hsTabLegs', `${LEGS}\nreturn { tabLegsTitle }`)(globalThis.hsTabLegs)
  const run = new Function(
    'tabBarElement',
    'config',
    'hostPlatform',
    'document',
    'youtubeLinks',
    'tabLegsTitle',
    'mcChromeTabIds',
    'liveChannelSet',
    '_swLiveSet',
    'tabIsLiveFromSets',
    'setTabActive',
    'currentTab',
    'applyHiddenTabs',
    'syncLiveTab',
    'refreshTabCounters',
    'resolveYtTabLabel',
    `${block}\nreturn updateTabBar`,
  )(
    bar,
    { channels },
    'kick',
    fakeDoc,
    links,
    legs.tabLegsTitle,
    () => [],
    new Set(),
    null,
    () => false,
    () => {},
    'feed',
    () => {},
    () => {},
    () => {},
    () => {},
  )
  run()
  return tabs
}

describe('a tab label is lowercase', () => {
  test('twitch, kick and youtube names, the stored capitals untouched', () => {
    const channels = [
      { id: 'DrDisrespect', twitch: 'DrDisrespect', kick: '', youtube: '' },
      { id: 'k', twitch: '', kick: 'XQc', youtube: '' },
      { id: 'y', twitch: '', kick: '', youtube: 'https://www.youtube.com/@DrDisrespect/live' },
    ]
    const tabs = draw(channels)
    expect(tabs.map((t) => t.textContent)).toEqual(['drdisrespect', 'xqc', 'drdisrespect'])
    expect(channels[0].twitch).toBe('DrDisrespect')
    expect(channels[1].kick).toBe('XQc')
  })

  test('a youtube display name and a unicode name are lowercased too', () => {
    const links = new Map([['y', { url: 'u', videoId: '', channelName: 'Dr Disrespect' }]])
    const tabs = draw(
      [
        { id: 'y', twitch: '', kick: '', youtube: 'https://www.youtube.com/watch?v=VGe-dpUmnos' },
        { id: 'u', twitch: 'ÄÖÜ_Ñame', kick: '', youtube: '' },
      ],
      links,
    )
    expect(tabs.map((t) => t.textContent)).toEqual(['dr disrespect', 'äöü_ñame'])
  })

  test('a merged tab shows its first channel lowercase, and the hover lists each lowercase', () => {
    const [tab] = draw([{ id: 'm', twitch: 'DrDisrespect', kick: 'DrDisrespectKick', youtube: '' }])
    expect(tab.textContent).toBe('drdisrespect')
    expect(tab.title).toBe('[T] drdisrespect · [K] drdisrespectkick')
  })

  test('a second draw (a restore, a rename, a heal) reads the same', () => {
    const channels = [{ id: 'a', twitch: 'DrDisrespect', kick: '', youtube: '' }]
    expect(draw(channels)[0].textContent).toBe(draw(channels)[0].textContent)
    expect(draw(channels)[0].textContent).toBe('drdisrespect')
  })
})
