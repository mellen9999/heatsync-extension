/**
 * The panel picture at the top of README.md (docs/img/panel.png, 678x1044): the real built panel at 2x on
 * fixture data, the way the store shots are made. No caption, a merged twitch + kick tab.
 *
 *   bun run build.js chrome --minify --no-test && bun scripts/render-readme-panel.ts
 *
 * OUT=<file> writes it elsewhere.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assertBuilt } from './lib/chromium'
import { KK, MERGED, ROOM, TW, VIEWER, YT_COLORS } from './render/store-cast'
import { bootStage } from './render/store-stage'

const OUT = process.env.OUT || join(import.meta.dir, '..', 'docs', 'img', 'panel.png')

assertBuilt()
const s = await bootStage({ channels: [MERGED], room: ROOM, viewer: VIEWER, ytColors: YT_COLORS, kickLogin: true, size: { w: 339, h: 522 } })
try {
  await s.tw('quillbyte', TW.quillbyte, 'the new level is huge')
  await s.kick('marblefox', KK.marblefox, 'just got here, what did i miss')
  await s.tw('velvetmoth', TW.velvetmoth, 'the whole intro, rewind is on')
  await s.kick('lanternoat', KK.lanternoat, 'the music in this stage though')
  await s.tw('tinrobin', TW.tinrobin, 'yes it is, forty minutes of map')
  await s.tw('ashkettle', TW.ashkettle, 'five more minutes then we call it')
  await s.kick('saltpine', KK.saltpine, 'best stream of the week so far')
  await s.tw('dunebloom', TW.dunebloom, 'welcome in, stay a while and watch the whole thing with us')
  await s.kick('wrenfield', KK.wrenfield, 'that was the last boss, right?')
  await s.tw('quillbyte', TW.quillbyte, 'giveaway tonight at nine')
  await s.kick('marblefox', KK.marblefox, 'see you at nine')
  await s.tw('velvetmoth', TW.velvetmoth, 'what a clutch')
  await s.kick('pebblejay', KK.pebblejay, 'that boss took forever')
  await s.tw('tinrobin', TW.tinrobin, 'gg everyone')
  await s.kick('lanternoat', KK.lanternoat, 'good night chat')
  await s.tw('ashkettle', TW.ashkettle, 'same time tomorrow')
  await s.prove()
  await s.settle()
  writeFileSync(OUT, await s.p.screenshot({ type: 'png' }))
  if (s.errors.length) throw new Error(`page errors: ${s.errors.join(' | ')}`)
  console.log(`✓ ${OUT}`)
} finally {
  await s.stop()
}
