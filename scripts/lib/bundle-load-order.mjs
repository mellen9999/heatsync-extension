// A bundle part that reads a later part's const while the bundle loads. build.js concatenates files into one
// scope, so order in its lists is load order: a top-level statement that reads a `const`, `let` or `class` a later
// file declares throws "Cannot access 'X' before initialization", the whole bundle stops there, and every test
// that loads the file by itself (with the name handed in) stays green. own-name.js did it to MC_SUB_PANES
// (12-18): no panel on twitch, kick or youtube.
// One finder, two users: the build (on the text it is about to write) and
// tests/a-bundle-part-reads-no-later-const-at-load.test.js (on the sources, in build.js's own order).
//
// What runs at load: top-level statements, a function called on the spot (`(() => {})()`), the callback of an
// array walk (`list.forEach(...)`), a static class field, and the body of a named function a load-time
// statement calls (`register('name', pane)`), four calls deep. An async function counts up to its first await.
// What does not: any other function body.
import ts from 'typescript'

const SYNC_WALKS = new Set([
  'forEach',
  'map',
  'filter',
  'reduce',
  'some',
  'every',
  'find',
  'findIndex',
  'flatMap',
  'sort',
])
const MAX_DEPTH = 4

const isFn = (n) => ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isFunctionDeclaration(n)
const unparen = (n) => {
  while (n && ts.isParenthesizedExpression(n)) n = n.expression
  return n
}
const isJsDoc = (n) => n.kind >= ts.SyntaxKind.FirstJSDocNode && n.kind <= ts.SyntaxKind.LastJSDocNode

function bindNames(name, add) {
  if (!name) return
  if (ts.isIdentifier(name)) return add(name.text)
  for (const el of name.elements) if (!ts.isOmittedExpression(el)) bindNames(el.name, add)
}

/** an identifier that reads a binding (not a property, a key, a label or the name being declared) */
function isRead(n) {
  const p = n.parent
  if (!p) return false
  if ((ts.isPropertyAccessExpression(p) || ts.isMetaProperty(p)) && p.name === n) return false
  if (ts.isQualifiedName(p)) return false
  if (
    (ts.isPropertyAssignment(p) ||
      ts.isMethodDeclaration(p) ||
      ts.isPropertyDeclaration(p) ||
      ts.isGetAccessorDeclaration(p) ||
      ts.isSetAccessorDeclaration(p) ||
      ts.isVariableDeclaration(p) ||
      ts.isParameter(p) ||
      ts.isFunctionDeclaration(p) ||
      ts.isFunctionExpression(p) ||
      ts.isClassDeclaration(p) ||
      ts.isClassExpression(p)) &&
    p.name === n
  )
    return false
  if (ts.isBindingElement(p) && (p.name === n || p.propertyName === n)) return false
  if (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return false
  return true
}

/**
 * Every load-time read of a const, let or class the bundle has not reached yet, as
 * `file:line reads NAME at load, before file:line declares it`. `text` is the bundle (or the sources joined in
 * bundle order); a `// --- file ---` line names what follows it.
 * @param {string} text
 * @param {string} [name]
 * @returns {string[]}
 */
export function loadOrderBreaks(text, name = 'bundle') {
  const sf = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const banners = [...text.matchAll(/^\/\/ --- (.+?) ---$/gm)].map((m) => ({ at: m.index, file: m[1] }))
  const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line
  const where = (pos) => {
    let b = null
    for (const x of banners) {
      if (x.at > pos) break
      b = x
    }
    return b ? `${b.file}:${lineOf(pos) - lineOf(b.at)}` : `${name}:${lineOf(pos) + 1}`
  }

  const out = new Set()
  /** a scope: name → { end: where the binding is ready (-1 = hoisted), fn: its body when it is a function } */
  const scopeOf = (parent) => ({ parent, names: new Map() })
  const lookup = (scope, id) => {
    for (let s = scope; s; s = s.parent) {
      const hit = s.names.get(id)
      if (hit) return hit
    }
    return null
  }

  function declare(statements, scope) {
    for (const s of statements) {
      if (ts.isVariableStatement(s)) {
        const lexical = (s.declarationList.flags & ts.NodeFlags.BlockScoped) !== 0
        for (const d of s.declarationList.declarations) {
          const init = unparen(d.initializer)
          const fn = init && isFn(init) ? init : null
          bindNames(d.name, (id) => scope.names.set(id, { end: lexical ? d.end : -1, at: d.getStart(sf), fn, scope }))
        }
      } else if (ts.isClassDeclaration(s) && s.name) {
        scope.names.set(s.name.text, { end: s.end, at: s.getStart(sf), fn: null, scope })
      } else if (ts.isFunctionDeclaration(s) && s.name) {
        scope.names.set(s.name.text, { end: -1, at: s.getStart(sf), fn: s, scope })
      }
    }
  }

  /** the statements of a function that run before it first waits */
  function syncPart(fn) {
    if (!fn.body) return []
    if (!ts.isBlock(fn.body)) return [fn.body]
    const isAsync = fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
    if (!isAsync) return [...fn.body.statements]
    const kept = []
    for (const s of fn.body.statements) {
      if (waits(s)) break
      kept.push(s)
    }
    return kept
  }
  function waits(n) {
    if (ts.isAwaitExpression(n)) return true
    if (ts.isFunctionLike(n)) return false
    return ts.forEachChild(n, waits) || false
  }

  // a function already walked from this early (or earlier) in the load has nothing new to say
  const walkedFrom = new Map()

  /**
   * Run a function's body as the load would. `at` is where in the bundle a named function was called from: its
   * reads happen then, wherever its text sits. null = the body runs where it is written (the top level, a
   * function called on the spot, a walk's callback), so each read is judged by its own place.
   */
  function runFn(fn, declScope, at, chain) {
    if (chain.length > MAX_DEPTH) return
    const from = at ?? fn.getStart(sf)
    const seen = walkedFrom.get(fn)
    if (seen !== undefined && seen <= from) return
    walkedFrom.set(fn, from)
    const scope = scopeOf(declScope)
    for (const p of fn.parameters) bindNames(p.name, (id) => scope.names.set(id, { end: -1, at: 0, fn: null, scope }))
    const body = syncPart(fn)
    if (fn.body && ts.isBlock(fn.body)) declare(fn.body.statements, scope)
    // inside a body called from elsewhere a local's own order is the function's business: only outer names
    // are judged, by where the call was made
    if (at != null) for (const v of scope.names.values()) v.end = -1
    for (const s of body) walk(s, scope, at, chain)
  }

  function check(id, scope, at, chain) {
    const hit = lookup(scope, id.text)
    if (!hit || hit.end < 0) return
    const pos = at ?? id.getStart(sf)
    if (pos >= hit.end) return
    const via = chain.length ? `calls ${chain.join(' → ')} at load, which reads` : 'reads'
    const from = chain.length ? ` (${where(id.getStart(sf))})` : ''
    out.add(`${where(pos)} ${via} ${id.text}${from} at load, before ${where(hit.at)} declares it`)
  }

  function walk(n, scope, at, chain) {
    if (isJsDoc(n)) return
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return
    if (ts.isIdentifier(n)) {
      if (isRead(n)) check(n, scope, at, chain)
      return
    }
    if (ts.isClassLike(n)) {
      for (const h of n.heritageClauses || []) walk(h, scope, at, chain)
      for (const m of n.members) {
        const isStatic = m.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword)
        if (ts.isPropertyDeclaration(m) && isStatic && m.initializer) walk(m.initializer, scope, at, chain)
        if (ts.isClassStaticBlockDeclaration(m)) walkBlock(m.body, scope, at, chain)
      }
      return
    }
    if (ts.isFunctionLike(n)) return
    if (ts.isCallExpression(n)) {
      const callee = unparen(n.expression)
      if (isFn(callee)) {
        runFn(callee, scope, at, chain)
        for (const a of n.arguments) walk(a, scope, at, chain)
        return
      }
      if (ts.isIdentifier(callee)) {
        const hit = lookup(scope, callee.text)
        if (hit?.fn) runFn(hit.fn, hit.scope, at ?? n.getStart(sf), chain.concat(callee.text))
      }
      if (ts.isPropertyAccessExpression(callee) && SYNC_WALKS.has(callee.name.text)) {
        for (const a of n.arguments) {
          const cb = unparen(a)
          if (isFn(cb)) runFn(cb, scope, at, chain)
        }
      }
    }
    if (ts.isBlock(n)) return walkBlock(n, scope, at, chain)
    if (ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n)) {
      const inner = scopeOf(scope)
      const init = n.initializer
      if (init && ts.isVariableDeclarationList(init))
        for (const d of init.declarations)
          bindNames(d.name, (id) => inner.names.set(id, { end: -1, at: 0, fn: null, scope: inner }))
      ts.forEachChild(n, (c) => walk(c, inner, at, chain))
      return
    }
    if (ts.isCatchClause(n)) {
      const inner = scopeOf(scope)
      if (n.variableDeclaration)
        bindNames(n.variableDeclaration.name, (id) => inner.names.set(id, { end: -1, at: 0, fn: null, scope: inner }))
      walk(n.block, inner, at, chain)
      return
    }
    ts.forEachChild(n, (c) => walk(c, scope, at, chain))
  }

  function walkBlock(block, scope, at, chain) {
    const inner = scopeOf(scope)
    declare(block.statements, inner)
    if (at != null) for (const v of inner.names.values()) v.end = -1
    for (const s of block.statements) walk(s, inner, at, chain)
  }

  // a bundle wrapped in one function called on the spot is walked the same way: that body runs where it is written
  const root = scopeOf(null)
  declare(sf.statements, root)
  for (const s of sf.statements) walk(s, root, null, [])
  return [...out].sort()
}
