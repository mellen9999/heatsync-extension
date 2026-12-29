// the real hsCutReplyMention (src/multichat/reply-mention.js, a bundle script with no exports), for the tests that
// carve computeMessageText out of main-tabs.js and hand it its bundle globals
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', '..', 'src', 'multichat', 'reply-mention.js'), 'utf8')
const lib = new Function(`${SRC}\nreturn { hsCutReplyMention, hsAdoptReplyTo }`)()
export const { hsCutReplyMention, hsAdoptReplyTo } = lib
