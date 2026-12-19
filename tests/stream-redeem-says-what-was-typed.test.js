import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { mainSource } from './main-src.js'

// kick sends what a viewer typed with a redeem only inside the redeem, never as a chat line, so a row that
// drops it loses the message. the socket carries it (capped) and the row says it after the reward.
const WS = readFileSync(new URL('../src/background/05-ws.js', import.meta.url), 'utf8')
const SRC = mainSource()

describe('a redeem row keeps what was typed', () => {
  test('the socket passes the typed words on, capped, and only a string', () => {
    const at = WS.indexOf("case 'stream:redeem':")
    const block = WS.slice(at, WS.indexOf('break', at))
    expect(block).toContain("input: typeof msg.input === 'string' ? msg.input.slice(0, 500) : ''")
  })
  test('the row adds them after the reward and its cost, and nothing when there were none', () => {
    const at = SRC.indexOf("msg.eventType === 'stream:redeem'")
    const block = SRC.slice(at, SRC.indexOf("eventClass = 'event-redeem'", at))
    const build = new Function(
      'msg',
      't',
      `let text = \`\\u25C6 \${t('x', [String(msg.title ?? '')])}\`\n${block.slice(block.indexOf('if (msg.cost)'))}; return text`,
    )
    const t = (_k, [title]) => `redeemed "${title}"`
    expect(build({ title: 'say it', cost: 300, input: ' gg ' }, t)).toBe('◆ redeemed "say it" (300): gg')
    expect(build({ title: 'hydrate', cost: 500, input: '' }, t)).toBe('◆ redeemed "hydrate" (500)')
    expect(build({ title: 'hydrate', input: { no: 1 } }, t)).toBe('◆ redeemed "hydrate"')
  })
})
