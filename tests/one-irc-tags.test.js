/** the irc tag readers are written once; the panel's parser and the worker's both take that file */
import { expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'
import { buildList, definedIn } from './helpers/one-copy.js'

test('one copy of each irc tag reader, in both bundles', () => {
  for (const name of ['ircTagUnescape', 'parseTwitchEmotesTag']) {
    expect(definedIn(name)).toEqual(['src/lib/irc-tags.js'])
    expect(bgSource()).toContain(`function ${name}(`)
    expect(bgSource()).toContain(`${name}(tags`)
  }
  for (const list of ['LIB_ORDER', 'BG_LIB']) expect(buildList(list)).toContain("'irc-tags.js'")
})
