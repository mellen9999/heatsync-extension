// The prediction / poll / hype banner over twitch chat: its bet, locked and hype labels go through the i18n `t()`.
// A local `const t = hermesToggles` once shadowed it, so a locked prediction, a placed bet or a hype train threw
// "t is not a function" on every fetch and the banner never drew. Runs the function for real on happy-dom, and
// sweeps every src function for the same shadow: a local `t` beside a `t('key')` call.
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import ts from 'typescript'

const ROOT = join(import.meta.dir, '..')
const API = readFileSync(join(ROOT, 'src', 'multichat', 'twitch-api.js'), 'utf8')
const CLOSE = readFileSync(join(ROOT, 'src', 'multichat', 'banner-close.js'), 'utf8')
const FN = `${API.slice(API.indexOf('function updateChatBanners('), API.indexOf('// Called from main.js hermes event handler'))}\n${CLOSE}`

async function draw({ pred, hype, bet, toggles }) {
  const win = new Window()
  const doc = win.document
  doc.body.innerHTML = '<div id="hs-mc-overlay"><div id="hs-mc-messages"></div></div>'
  const bets = new Map(bet ? [[pred.id, bet]] : [])
  new Function(
    'document',
    't',
    'hermesToggles',
    '_hypeTrainActive',
    '_userBets',
    'formatPoints',
    'browser',
    'hsXButton',
    `let _bannerFingerprint = ''
     let _lastPredResult = null
     let _lastPollData = null
     const clearBannerTimers = () => {}
     const _startBannerTimer = () => {}
     ${FN}; _lastPredResult = { prediction: ${JSON.stringify(pred ?? null)} }; updateChatBanners(_lastPredResult, null)`,
  )(
    doc,
    (k, subs = []) => `${k}${subs.length ? `:${subs.join(',')}` : ''}`,
    toggles,
    hype ?? null,
    bets,
    String,
    { storage: { local: { get: async () => ({}), set: async () => {} } } },
    () => doc.createElement('button'),
  )
  await new Promise((r) => setTimeout(r, 0)) // the closed ids are read from storage before rows draw
  return doc.querySelector('.hs-mc-chat-banner')?.textContent ?? null
}

const PRED = {
  id: 'p1',
  title: 'win?',
  status: 'LOCKED',
  createdAt: new Date().toISOString(),
  outcomes: [
    { id: 'a', title: 'yes', totalPoints: 30 },
    { id: 'b', title: 'no', totalPoints: 70 },
  ],
}

describe('chat banner labels', () => {
  test('a locked prediction draws its locked label', async () => {
    expect(await draw({ pred: PRED })).toContain('mc_pred_locked')
  })
  test('a placed bet draws its bet label', async () => {
    expect(await draw({ pred: { ...PRED, status: 'ACTIVE' }, bet: { points: 100, outcomeId: 'a' } })).toContain(
      'mc_twapi_banner_bet:100,yes',
    )
  })
  test('a hype train draws its level', async () => {
    expect(await draw({ hype: { level: 3 } })).toContain('mc_chat_hype_level:3')
  })
  test('the toggles still switch each row off', async () => {
    expect(await draw({ pred: PRED, hype: { level: 2 }, toggles: { pred: false, hype: false } })).toBeNull()
  })
})

function* jsFiles(dir) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) yield* jsFiles(p)
    else if (n.endsWith('.js')) yield p
  }
}

// a scope that binds `t` to a value (a const/let/var or a parameter) and also calls `t('key')`
function shadowedCalls(file) {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const hits = []
  // a `t` bound to a function is a local i18n helper (the popup's own), not a shadow
  const isFn = (e) => e && (ts.isArrowFunction(e) || ts.isFunctionExpression(e))
  const bindsT = (n) => ts.isIdentifier(n.name) && n.name.text === 't' && !isFn(n.initializer)
  const scopeOf = (n) => {
    let p = n.parent
    const fnScoped = ts.isParameter(n) || (ts.isVariableDeclaration(n) && !(n.parent.flags & ts.NodeFlags.BlockScoped))
    while (
      p &&
      !(
        ts.isFunctionLike(p) ||
        (!fnScoped &&
          (ts.isBlock(p) ||
            ts.isForStatement(p) ||
            ts.isForOfStatement(p) ||
            ts.isForInStatement(p) ||
            ts.isCatchClause(p)))
      )
    )
      p = p.parent
    return p
  }
  const visit = (n) => {
    if ((ts.isVariableDeclaration(n) || ts.isParameter(n)) && bindsT(n)) {
      const scope = scopeOf(n)
      const look = (m) => {
        if (
          ts.isCallExpression(m) &&
          ts.isIdentifier(m.expression) &&
          m.expression.text === 't' &&
          m.arguments[0] &&
          ts.isStringLiteralLike(m.arguments[0]) &&
          /^[a-z]+_/.test(m.arguments[0].text)
        ) {
          const { line } = sf.getLineAndCharacterOfPosition(m.getStart())
          hits.push(`${file.slice(ROOT.length + 1)}:${line + 1} t('${m.arguments[0].text}')`)
        }
        ts.forEachChild(m, look)
      }
      if (scope) ts.forEachChild(scope, look)
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return hits
}

test('no scope that binds its own `t` makes an i18n t() call', () => {
  const bad = []
  for (const file of jsFiles(join(ROOT, 'src'))) bad.push(...shadowedCalls(file))
  expect(bad).toEqual([])
})
