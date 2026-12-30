/**
 * kick's own stylesheets hold :has() rules the engine cannot narrow. With our chat's 500 rows on the page and 25
 * more a second, the page re-styled 457,000 elements in 5 seconds (typing 900ms behind); with them gone, 5,000
 * (12-30, measured: scripts/canary/cost.ts). kick-css-fix.js cuts those rules into their own <style>, off while
 * our chat is on a channel page. They are picked by the shape of the selector, so a kick deploy that renames or
 * reorders its sheets is covered. The fixture is every :has() rule of kick's live sheets on 12-30.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

new Function(readFileSync(new URL('../src/content/kick-css-fix.js', import.meta.url), 'utf8'))()
const { costlyHas, splitCostly, plan } = globalThis.__hsKickCssFix
const FIXTURE = readFileSync(new URL('./fixtures/kick-has-rules.css', import.meta.url), 'utf8')

/** every selector (one per comma part) of every plain rule of `css`, at-rule bodies walked */
function selectors(css) {
  const out = []
  const walk = (text) => {
    let depth = 0
    let from = 0
    for (let j = 0; j < text.length; j++) {
      const c = text[j]
      if (c === '\\') j++
      else if (c === '"' || c === "'") j = text.indexOf(c, j + 1)
      else if (c === '{') depth++
      else if (c === '}' && --depth === 0) {
        const rule = text.slice(from, j + 1)
        from = j + 1
        const open = rule.indexOf('{')
        const head = rule.slice(0, open).trim()
        if (/^@(layer|media|supports|container)\b/.test(head)) walk(rule.slice(open + 1, -1))
        else if (!head.startsWith('@')) {
          let d = 0
          let s = 0
          for (let k = 0; k < head.length; k++) {
            const h = head[k]
            if (h === '\\') k++
            else if (h === '(' || h === '[') d++
            else if (h === ')' || h === ']') d--
            else if (h === ',' && d === 0) {
              out.push(head.slice(s, k).trim())
              s = k + 1
            }
          }
          out.push(head.slice(s).trim())
        }
      }
    }
  }
  walk(css)
  return out
}

// the ten the fixed-load test found costly, one by one, in kick's own words (12-30)
const COSTLY = [
  ':is(:is(:where(.group\\/card):has([data-stream-zoom-source]) .group-has-\\[\\[data-stream-zoom-source\\]\\]\\/card\\:\\*\\*\\:data-\\[fade\\=in\\]\\:transform-none\\!) *)[data-fade=in]',
  ':is(:is(:where(.group\\/card):has([data-stream-zoom-source]) .group-has-\\[\\[data-stream-zoom-source\\]\\]\\/card\\:\\*\\*\\:data-\\[fade\\=in\\]\\:opacity-100\\!) *)[data-fade=in]',
  ':is(:where(.group\\/card):has([data-card-link]) .group-has-\\[\\[data-card-link\\]\\]\\/card\\:\\[\\&_\\:is\\(a\\,button\\,\\[role\\=button\\]\\)\\]\\:pointer-events-auto) :is(a,button,[role=button])',
  '.\\[\\&\\:has\\(\\>\\[data-detail\\]\\)\\>\\:not\\(\\[data-detail\\]\\,\\[data-header\\]\\,\\[data-handle\\]\\)\\]\\:hidden:has(>[data-detail])>:not([data-detail],[data-header],[data-handle])',
  '.\\[\\&\\:has\\(\\[data-share-list\\]\\)\\>\\:not\\(\\[data-share-list\\]\\)\\]\\:hidden:has([data-share-list])>:not([data-share-list])',
  '.\\[\\&\\:has\\(\\>\\[data-minimised-row\\=start\\]\\)\\>\\:not\\(\\[inert\\]\\)\\]\\:col-span-full:has(>[data-minimised-row=start])>:not([inert])',
  '[data-slot=field-success]:not(:has([data-slot=field-success-text]:not(:empty)))>*',
]
// the :has() sits on a subject the engine looks up by a class, an id or an attribute, or on one element
const CHEAP = [
  '[data-slot=input-group]:has([data-slot=textarea])',
  '.has-focus\\:ring-\\[3px\\]:has(:focus)',
  ':is(:where(.group\\/card):has(:focus-visible) .group-has-\\[\\:focus-visible\\]\\/card\\:hidden)',
  ':root:has(:not([style*="display: none !important"])>:not([style*="display: none !important"])>[data-channel-loading]:not([style*="display: none !important"]))',
  ':root[data-theme=next]:has(#sidebar-wrapper)',
  '[data-slot=tabs-nav][data-variant=line]:has([data-tabs-pending]) [data-slot=tabs-nav-link][aria-current=page]',
  '.next\\:has-data-expanded\\:flex:where([data-theme=next],[data-theme=next] *):has([data-expanded])',
  'div.x',
]

describe('the shape that is cut', () => {
  test('the rules found costly are all picked', () => {
    for (const s of COSTLY) expect(costlyHas(s)).toBe(true)
  })
  test('a keyed subject, a lone :is(), a root :has() and a rule with no :has() are left alone', () => {
    for (const s of CHEAP) expect(costlyHas(s)).toBe(false)
  })
  test('in a list only the costly selectors go; the rest keep the rule', () => {
    const rule = `.ok:has(.x),${COSTLY[6]}{a:b}`
    expect(splitCostly(rule)).toEqual({ keep: '.ok:has(.x){a:b}', cut: `${COSTLY[6]}{a:b}` })
    expect(splitCostly(`${COSTLY[6]}{a:b}`)).toEqual({ keep: '', cut: `${COSTLY[6]}{a:b}` })
    expect(splitCostly('.ok:has(.x){a:b}')).toEqual({ keep: '.ok:has(.x){a:b}', cut: '' })
  })
})

describe('on kick’s real :has() rules (12-30)', () => {
  const minified = FIXTURE.split('\n').join('')
  const runs = plan(minified)
  const cut = runs.filter((r) => r.cut)
  const kept = runs.filter((r) => !r.cut)

  test('the fixture is the real thing: hundreds of :has() rules, the ten costly among them', () => {
    expect(selectors(minified).filter((s) => s.includes(':has(')).length).toBeGreaterThan(250)
    const costly = selectors(minified).filter(costlyHas)
    expect(costly.length).toBeGreaterThanOrEqual(10)
    expect(costly.length).toBeLessThan(40) // a handful, not the sheet
  })
  test('every costly selector is cut (or already rewritten without its :has()), and none is left in the rest', () => {
    const inCut = new Set(cut.flatMap((r) => selectors(r.css)))
    const inKept = selectors(kept.map((r) => r.css).join(''))
    const out = new Set(selectors(runs.map((r) => r.css).join('')))
    for (const s of selectors(minified).filter(costlyHas)) expect(inCut.has(s) || !out.has(s)).toBe(true)
    expect(inKept.filter(costlyHas)).toEqual([])
    expect(selectors(cut.map((r) => r.css).join('')).every(costlyHas)).toBe(true)
  })
  test('a cut run is its own rules and never a card (heavy) run', () => {
    expect(cut.length).toBeGreaterThan(0)
    expect(cut.every((r) => r.heavy === false)).toBe(true)
  })
  test('nothing is lost: no selector of the sheet drops out unless it was rewritten', () => {
    const out = new Set(selectors(runs.map((r) => r.css).join('')))
    const gone = selectors(minified).filter((s) => !out.has(s))
    expect(gone.every((s) => s.includes(':has(>'))).toBe(true)
    expect(gone.length).toBeLessThan(5)
  })
  test('what is left holds nothing more to cut', () => {
    expect(plan(kept.map((r) => r.css).join('')).some((r) => r.cut)).toBe(false)
  })
})
