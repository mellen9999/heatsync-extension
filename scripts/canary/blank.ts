/**
 * A picture of a live page for a red canary leg must show the layout and none of the chat. The
 * lists that carry other people's words (the extension's panel rows, each host's own chat) are
 * hidden with `visibility`, which keeps every box where it was, and the picture is taken only
 * after the page itself says they are hidden. If it cannot say so, there is no picture.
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
]

const STYLE_ID = 'hs-canary-blank'

export async function blankChat(p: any) {
  await p
    .evaluate(
      ({ sels, id }) => {
        const st = document.createElement('style')
        st.id = id
        st.textContent = `${sels.flatMap((x) => [x, `${x} *`]).join(',')}{visibility:hidden !important}`
        document.documentElement.appendChild(st)
      },
      { sels: CHAT, id: STYLE_ID },
    )
    .catch(() => {})
}

/** true when the style is in and every chat list that exists on the page computes to hidden */
export async function chatIsBlank(p: any): Promise<boolean> {
  return p
    .evaluate(
      ({ sels, id }) => {
        if (!document.getElementById(id)) return false
        for (const el of document.querySelectorAll(sels.flatMap((x) => [x, `${x} *`]).join(','))) if (getComputedStyle(el).visibility !== 'hidden') return false
        return true
      },
      { sels: CHAT, id: STYLE_ID },
    )
    .catch(() => false)
}
