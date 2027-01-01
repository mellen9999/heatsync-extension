// page-owned — is an emote drawn on a platform's own chat page one of YOURS. The page draws the room's copy of a
// word (its own hash: a provider id, or a digest of its url) even when you saved the same picture, and your set files
// it under the server's hash, so a hash alone misses it. Yours = the same picture under the same word, whatever hash
// each copy wears (rule 10: another picture of the word is not yours). Twitch/kick (content.js) and youtube
// (youtube-content.js) read it the same way, so their right-click menus offer the same own-emote rows.

// The picture behind a url, whatever its size or file type: the provider's own id for 7tv, bttv and ffz
// (`cdn.7tv.app/ID`), else the address with its size cut off. '' for nothing.
function hsPicOf(url) {
  const u = String(url || '')
    .replace(/^https?:\/\//i, '')
    .replace(/[?#].*$/, '')
  const id = /^(cdn\.7tv\.app|cdn\.betterttv\.net|cdn\.frankerfacez\.com)\/emote\/([^/]+)/i.exec(u)
  return id
    ? `${id[1].toLowerCase()}/${id[2]}`
    : u.replace(/\/(?:\d+x?(?:\.(?:webp|avif|png|gif))?|default|fullsize)$/i, '')
}

// The hash your set holds for the emote drawn as `hash` at `url`, or '' when it is not yours. `held` = the hashes
// your set holds, `mine` = your set's emote of that word ({ hash, url }, or nothing).
function hsOwnedHash(held, mine, hash, url) {
  if (held?.has(hash)) return hash
  const pic = hsPicOf(url)
  return mine?.hash && pic && hsPicOf(mine.url) === pic ? mine.hash : ''
}
