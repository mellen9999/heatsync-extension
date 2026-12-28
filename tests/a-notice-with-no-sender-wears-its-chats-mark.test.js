/**
 * A row with no sender (a sub, a gift, a raid, a timeout) still says which chat it came from, in a tab that
 * reads two or more: the site's notice rows wear the platform mark, and the extension's drew them bare, so a
 * merged tab could not tell a twitch sub from a kick one. A sender's row already wears its mark; a local
 * notice (a slash reply, a refused send) names no chat and stays bare.
 *
 * The mark decision and the branch that places it are carved from source and run for real.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const MSGS = readFileSync(new URL('../src/multichat/main-messages.js', import.meta.url), 'utf8')

const types = MSGS.match(/const MARKED_MOD_NOTICES = [^\n]+\n/)?.[0]
const from = MSGS.indexOf('  const noticeMark =')
const to = MSGS.indexOf('        : isAction')
if (!types || from < 0 || to < from) throw new Error('notice mark region moved')

const body = new Function(
  'm',
  `${types}
  const tsHtml = '', systemLine = '<sys>', platformBadge = '[T]', processedText = 'words', hsXButtonHtml = () => '', t = (k) => k
  ${MSGS.slice(from, to).replace(/\n\s*: $/, '')}
  : ''
  return msgBody`,
)

describe('a notice with no sender', () => {
  test('a sub, a gift or a raid wears the chat mark before its line', () => {
    expect(body({ type: 'usernotice', text: '' })).toBe('[T]<sys>')
  })

  test('a timeout, a ban and a lifted ban wear it too', () => {
    for (const noticeType of ['timeout_success', 'ban_success', 'unban_success'])
      expect(body({ type: 'notice', noticeType, text: 'x' })).toBe('[T]<span class="hs-mc-text">words</span>')
  })

  test('a local notice names no chat and stays bare', () => {
    expect(body({ type: 'notice', noticeType: 'msg_rejected', text: 'x' })).toContain(
      '<span class="hs-mc-text">words</span>',
    )
    expect(body({ type: 'notice', noticeType: 'msg_rejected', text: 'x' })).not.toContain('[T]')
    expect(body({ type: 'notice', noticeType: 'slow_on', text: 'x' })).not.toContain('[T]')
  })
})
