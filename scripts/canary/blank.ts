/**
 * A picture of a live page for a red canary leg must show the layout and none of the words. Whatever
 * can carry other people's words is hidden with `visibility`, which keeps every box where it was:
 * all of the extension's panel (its rows, pinned line, event lines, reply and quote marks, toasts),
 * each host's own chat, and the stream's video (many streamers draw their chat on it). The panel's
 * own box stays, with an outline, so the layout still shows. The picture is taken only after the
 * page itself says all of it is hidden. If it cannot say so, there is no picture.
 */

/** the extension's rows and each host's own chat, by what each page calls them */
export const CHAT = [
  '#hs-mc-messages',
  '.hs-mc-msg',
  // kick
  '#chatroom-messages',
  '#channel-chatroom',
  // twitch
  '.chat-scrollable-area__message-container',
  '.chat-room__content',
  '.stream-chat',
  // youtube (the chat is a frame: the frame itself, and the list inside it)
  'ytd-live-chat-frame',
  'iframe#chatframe',
  'yt-live-chat-item-list-renderer',
  // the stream itself
  'video',
  // everything else the extension draws outside its panel's box: event layers, toasts, popovers
  '[class*="hs-notif"]',
  '[id^="hs-"]:not(#hs-mc-container)',
]

/** the panel: its box stays (outlined), everything inside it is hidden */
const PANEL = '#hs-mc-container'
const all = (sels: string[]) => sels.flatMap((x) => [x, `${x} *`]).concat(`${PANEL} *`).join(',')

const STYLE_ID = 'hs-canary-blank'

export async function blankChat(p: any) {
  await p
    .evaluate(
      ({ all, panel, id }) => {
        const st = document.createElement('style')
        st.id = id
        st.textContent = `${all}{visibility:hidden !important}${panel}{outline:2px solid #fff !important;outline-offset:-2px}`
        document.documentElement.appendChild(st)
      },
      { all: all(CHAT), panel: PANEL, id: STYLE_ID },
    )
    .catch(() => {})
}

/** true when the style is in and every chat list that exists on the page computes to hidden */
export async function chatIsBlank(p: any): Promise<boolean> {
  return p
    .evaluate(
      ({ all, id }) => {
        if (!document.getElementById(id)) return false
        for (const el of document.querySelectorAll(all)) if (getComputedStyle(el).visibility !== 'hidden') return false
        return true
      },
      { all: all(CHAT), id: STYLE_ID },
    )
    .catch(() => false)
}
