/** userKey is written once; the worker and the content script both take that file */
import { expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'
import { buildList, definedIn, entryList } from './helpers/one-copy.js'

test('one userKey, in the shared file, in both bundles', () => {
  for (const name of ['userKey', 'userSetMatches', 'canonPlatform']) {
    expect(definedIn(name)).toEqual(['src/lib/user-key.js'])
    expect(bgSource()).toContain(`function ${name}(`)
  }
  expect(buildList('BG_LIB')).toContain("'user-key.js'")
  expect(entryList('LIB_EXTRAS', 'content.js')).toContain("'user-key.js'")
})
