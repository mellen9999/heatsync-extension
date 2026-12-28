// menu-caps — what a row's menu may offer, answered once. openUserCtxMenu asks and leaves out
// what cannot work; the matrix test (tests/menu-caps-matrix.test.js) holds every row to this table.
//   own      the row is yours (your chat line, your feed post): nobody to follow, block, mute, whisper
//   signedOut  the heatsync login is KNOWN gone (hsAuthToken === false), never while it is still being read
//   mod      you moderate that room (twitch GQL / kick / youtube probes) and the row is not yours
// A hint to sign in is the pattern for a feed vote; the row menu hides what needs an account instead.
/** @param {{ own: boolean, signedOut: boolean, mod: boolean, room: boolean, msgId: boolean, plat: string }} c */
function hsMenuCaps(c) {
  const person = !c.own
  const mod = person && c.mod && c.room
  const yt = c.plat === 'youtube' || c.plat === 'yt'
  return {
    person, // follow, block, mute, pings, hide in tab, mention, whisper, report / gift sub
    dm: person && !c.signedOut, // a heatsync dm needs an account
    pin: !c.signedOut, // the pin goes through heatsync
    mod,
    del: mod && c.msgId,
    twitchOnly: mod && !yt && c.plat !== 'kick', // warn, blocked terms
    tools: mod && !yt,
  }
}
