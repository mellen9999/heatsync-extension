/**
 * s24's second step of the two-tab block: what must hold once the first name X is blocked and a second
 * one was (or could not be) blocked from tab B. Pure, unit-tested in tests/e2e-native-block.test.js.
 *
 * When tab B showed no second emote to right-click (`noSecond`), the second block never happened, so
 * the second name Y2 is not blocked anywhere and is not asked about: only X must still be blocked.
 * Nightly 12-26 and 12-28 asked about Y2 anyway and read its picture on tab A as "0/10 blocked"
 * (a name nobody blocked), counted twice, on both the first pass and the rerun: the spec's own miss,
 * never the add-on's.
 */
type Seen = { n: number; blocked: number }

export function secondBlockFails(o: {
  stored: string[]
  X: string
  Y2: string
  noSecond: boolean
  aY: Seen
  aX: Seen
  bX: Seen
}): string[] {
  const { stored, X, Y2, noSecond, aY, aX, bX } = o
  return [
    ...(stored.includes(X) && (noSecond || stored.includes(Y2)) ? [] : [`storage holds ${JSON.stringify(stored)}`]),
    ...(!noSecond && aY.n && aY.blocked < aY.n ? [`tab A shows ${aY.blocked}/${aY.n} "${Y2}" blocked`] : []),
    ...(aX.n && aX.blocked < aX.n ? [`tab A lost "${X}": ${aX.blocked}/${aX.n}`] : []),
    ...(bX.n && bX.blocked < bX.n ? [`tab B lost "${X}": ${bX.blocked}/${bX.n}`] : []),
  ]
}
