/** the block/unblock grace window and the 7tv badge url are written once; each bundle that needs one takes that file */
import { expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'
import { buildList, definedIn, entryList } from './helpers/one-copy.js'

test('one block toggle memory, in the worker and the content script', () => {
  for (const name of ['markBlockToggle', 'recentBlockToggleState', 'BLOCK_TOGGLE_GRACE_MS']) {
    expect(definedIn(name)).toEqual(['src/lib/block-toggle.js'])
  }
  expect(definedIn('markLocalBlockToggle')).toEqual([])
  expect(bgSource()).toContain('function markBlockToggle(')
  expect(buildList('BG_LIB')).toContain("'block-toggle.js'")
  expect(entryList('ENTRY_MODULES', 'content.js')).toContain("'lib/block-toggle.js'")
})

test('one 7tv badge url, in both content scripts', () => {
  expect(definedIn('get7TVBadgeUrl')).toEqual(['src/lib/stv-badge-url.js'])
  for (const entry of ['content.js', 'youtube-content.js']) {
    expect(entryList('ENTRY_MODULES', entry)).toContain("'lib/stv-badge-url.js'")
  }
})
