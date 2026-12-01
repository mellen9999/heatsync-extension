import { describe, expect, test } from 'bun:test'
import { hsCardModel } from '../src/lib/card-model.js'
import { hsCardHtml } from '../src/lib/card-render.js'
import { escapeHtml } from '../src/lib/utils.js'
import { makeCardL10n } from './card-l10n-env.js'

const deps = { formatCompactNumber: (n) => String(n) }
const hint = { platform: 'twitch', login: 'x' }
const html = (chatter) => hsCardHtml(hsCardModel({ profile: null, chatter }, { hint }, deps), { escapeHtml })

describe('the card of a chatter we know nothing about', () => {
  test('says so in one line instead of an empty body', () => {
    expect(html(undefined)).toContain('<div class="hs-card-meta">nothing here yet</div>')
  })
  test('a chatter with a face does not', () => {
    expect(html({ avatarUrl: 'https://yt4.ggpht.com/a=s64' })).not.toContain('nothing here yet')
  })
  test('in another language the line comes through t()', () => {
    const { cardL10nHtml } = makeCardL10n((key) => `«${key}»`)
    expect(cardL10nHtml(html(undefined))).toContain('<div class="hs-card-meta">«mc_card_l_nothing_here»</div>')
  })
})
