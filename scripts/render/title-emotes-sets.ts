/**
 * The twitch lists the title-emote runs answer, per room: each streamer's TitlePog is its own picture
 * (`/<streamer>-pog/`), a sub-tier word the pool holds back, and the open tab's room has OpenPog, a word no
 * streamer's set has. Shared by the chromium and firefox runs.
 */
const pic = (id: string) => `https://static-cdn.jtvnw.net/emoticons/v2/${id}/default/dark/2.0`

export function titleSets(room: string, home: string): unknown[] {
  if (room === home) return [{ name: 'OpenPog', id: 'open-pog', url: pic('open-pog') }]
  return [
    { name: 'TitlePog', id: `${room}-pog`, url: pic(`${room}-pog`) },
    { name: 'SubWord', id: `${room}-sub`, url: pic(`${room}-sub`), tier: '1000', emote_type: 'subscriptions' },
  ]
}
