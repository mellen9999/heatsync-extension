// A bundle that calls a src/lib function it does not carry. build.js concatenates lib files into each bundle by
// its own list; a part that calls kickBadgeString while the bundle's list lacks kick-send-wire.js builds, passes
// every test that loads the lib file itself, and throws ReferenceError on the first line that reaches it.
// One finder, two users: the build (on the text it is about to write) and tests/a-bundle-carries-every-lib-file-it-calls.test.js
// (on the sources, against build.js's own lists).
//
// Read with typescript's parser (already a dev dependency, like bundle-load-order.mjs), not with patterns: the
// lib files are one scope once concatenated, so EVERY top-level name of a lib file is a global a part can call,
// exported or not (local-follows.js has eleven and no export); a name is "used" where an identifier reads it, in any
// place an expression can sit (`cond ? lfRead : other` too), and "declared" only by a top-level statement of the
// text (a local of the same name somewhere deep does not stand in for it).
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const parse = (text) => ts.createSourceFile('bundle.js', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)

function bindNames(name, add) {
  if (!name) return
  if (ts.isIdentifier(name)) return add(name.text)
  for (const el of name.elements) if (!ts.isOmittedExpression(el)) bindNames(el.name, add)
}

/** the names these statements declare in their own scope: functions, classes, var / let / const */
function declaredBy(statements, add) {
  for (const s of statements) {
    if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) bindNames(d.name, add)
    else if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name) add(s.name.text)
  }
}

/** every top-level name of a source text (exported or not), without the `_private` ones */
export function topLevelNames(text) {
  const out = new Set()
  declaredBy(parse(text).statements, (n) => out.add(n))
  for (const n of out) if (n.startsWith('_')) out.delete(n)
  return out
}

/** every top-level name of a src/lib file → the file */
export function libExports(libDir) {
  const out = new Map()
  for (const f of readdirSync(libDir).filter((x) => x.endsWith('.js'))) {
    for (const name of topLevelNames(readFileSync(join(libDir, f), 'utf8'))) if (!out.has(name)) out.set(name, f)
  }
  return out
}

/** an identifier that reads a binding: not a property, a key, a label or the name being declared */
function isRead(n) {
  const p = n.parent
  if (!p) return false
  if (ts.isPropertyAccessExpression(p) && p.name === n) return false
  if (ts.isShorthandPropertyAssignment(p)) return p.name === n
  if (
    (ts.isPropertyAssignment(p) ||
      ts.isMethodDeclaration(p) ||
      ts.isPropertyDeclaration(p) ||
      ts.isGetAccessorDeclaration(p) ||
      ts.isSetAccessorDeclaration(p) ||
      ts.isEnumMember(p)) &&
    p.name === n
  )
    return false
  if (
    (ts.isVariableDeclaration(p) ||
      ts.isParameter(p) ||
      ts.isFunctionDeclaration(p) ||
      ts.isClassDeclaration(p) ||
      ts.isFunctionExpression(p) ||
      ts.isClassExpression(p)) &&
    p.name === n
  )
    return false
  if (ts.isBindingElement(p)) return false
  if (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return false
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isNamespaceImport(p) || ts.isImportClause(p)) return false
  return true
}

/** a name a function, block, loop or catch around it declares itself: the global is not what it reads */
function boundAround(n) {
  const name = n.text
  const has = (add) => {
    let found = false
    add((x) => {
      if (x === name) found = true
    })
    return found
  }
  for (let p = n.parent; p && !ts.isSourceFile(p); p = p.parent) {
    if (ts.isFunctionLike(p)) {
      if (p.name && (ts.isFunctionExpression(p) || ts.isClassExpression(p)) && p.name.text === name) return true
      if (has((add) => p.parameters.forEach((q) => bindNames(q.name, add)))) return true
      if (p.body && ts.isBlock(p.body) && has((add) => declaredBy(p.body.statements, add))) return true
    } else if (ts.isBlock(p) || ts.isCaseBlock(p) || ts.isModuleBlock(p)) {
      const list = ts.isCaseBlock(p) ? p.clauses.flatMap((c) => [...c.statements]) : p.statements
      if (has((add) => declaredBy(list, add))) return true
    } else if (
      (ts.isForStatement(p) || ts.isForInStatement(p) || ts.isForOfStatement(p)) &&
      p.initializer &&
      ts.isVariableDeclarationList(p.initializer) &&
      has((add) => p.initializer.declarations.forEach((d) => bindNames(d.name, add)))
    )
      return true
    else if (ts.isCatchClause(p) && p.variableDeclaration && has((add) => bindNames(p.variableDeclaration.name, add)))
      return true
    else if (ts.isClassExpression(p) && p.name?.text === name) return true
  }
  return false
}

/** the names of `names` that identifiers in this text read, outside anything a local scope declares itself */
function usedNames(sf, names) {
  const used = new Set()
  const walk = (n) => {
    if (ts.isIdentifier(n) && names.has(n.text) && !used.has(n.text) && isRead(n) && !boundAround(n)) used.add(n.text)
    ts.forEachChild(n, walk)
  }
  walk(sf)
  return used
}

/**
 * The lib names this code calls or reads that nothing in it declares at the top, as `name (src/lib/file)`. With
 * `carried` (the lib files the bundle takes in) a name whose file is carried is fine as it stands: the check is then
 * on the sources, where the file's text is not part of `text`. A property (`x.name`), a key (`name:`), a string, a
 * comment and a local of the same name are not calls.
 * @param {string} text
 * @param {Map<string,string>} exports
 * @param {Iterable<string>} [carried]
 */
export function undefinedLibCalls(text, exports, carried) {
  const have = carried ? new Set(carried) : null
  const sf = parse(text)
  const declared = new Set()
  declaredBy(sf.statements, (n) => declared.add(n))
  const used = usedNames(sf, new Set(exports.keys()))
  const out = []
  for (const [name, file] of exports) {
    if (!used.has(name) || declared.has(name)) continue
    if (have?.has(file)) continue
    out.push(`${name} (src/lib/${file})`)
  }
  return out
}
