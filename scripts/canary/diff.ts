/**
 * What moved on a host's page since the committed skeleton was taken, in plain lines.
 *
 *   bun scripts/canary/diff.ts <live skeleton> <committed skeleton>     (markdown on stdout)
 *
 * A changed class token on a landmark, a new ancestor ahead of one, a new node ahead of the top
 * bar and a box that moved a lot are warnings: they do not fail a run, they say "this page is not
 * the one the finders were last checked against" before any of them breaks. Pure `diffSkeletons`
 * is what the test reads.
 */
import { readFileSync } from 'node:fs'
import { describe, type NodeRec, type Skeleton, TOP_BAR } from './landmarks'
import { plain } from './plain'

export type Moved = { level: 'warning' | 'info'; text: string }

const key = (n: NodeRec) => `${n.tag}#${n.id}`
const chainOf = (sk: Skeleton, n: NodeRec): NodeRec[] => {
  const out: NodeRec[] = []
  for (let p = n.parent; p !== null; p = sk.nodes[p].parent) out.push(sk.nodes[p])
  return out
}
const tokens = (a: string[], b: string[]) => ({ added: b.filter((t) => !a.includes(t)), removed: a.filter((t) => !b.includes(t)) })
const show = (xs: string[]) => {
  const t = xs.slice(0, 6).map((x) => x.slice(0, 50))
  return xs.length > 6 ? `${t.join(' ')} (+${xs.length - 6} more)` : t.join(' ')
}
const overlap = (a: string[], b: string[]) => (a.length || b.length ? b.filter((t) => a.includes(t)).length / Math.max(a.length, b.length) : 1)

/** the same landmark's nodes in the two skeletons, paired by tag + id and order */
function pair(a: Skeleton, b: Skeleton, name: string): [NodeRec, NodeRec][] {
  const seen = new Map<string, NodeRec[]>()
  for (const i of a.landmarks[name] ?? []) seen.set(key(a.nodes[i]), [...(seen.get(key(a.nodes[i])) ?? []), a.nodes[i]])
  const out: [NodeRec, NodeRec][] = []
  for (const i of b.landmarks[name] ?? []) {
    const n = b.nodes[i]
    const was = seen.get(key(n))?.shift()
    if (was) out.push([was, n])
  }
  return out
}

/** pages hold many of these (ad players, hidden twins): what they carry says nothing about the finders */
const NOISY = new Set(['video', 'editor', 'messages'])

export function diffSkeletons(committed: Skeleton, live: Skeleton): Moved[] {
  const all: Moved[] = []
  const host = live.host
  // one line per thing that moved, however many landmarks sit under it
  const out = { push: (m: Moved) => void (all.some((x) => x.text === m.text) || all.push(m)) }
  for (const name of Object.keys(live.landmarks)) {
    if (NOISY.has(name)) continue
    for (const [was, now] of pair(committed, live, name)) {
      const at = `${host} ${name}`
      const t = tokens(was.cls, now.cls)
      if (t.added.length || t.removed.length) out.push({ level: 'warning', text: `${at}: class ${[t.added.length ? `+${show(t.added)}` : '', t.removed.length ? `-${show(t.removed)}` : ''].filter(Boolean).join(' ')}` })
      // ancestors: matched by tag and token overlap; one left over on the live side is new
      const was2 = chainOf(committed, was)
      const left = [...was2]
      for (const a of chainOf(live, now)) {
        const k = left.findIndex((c) => c.tag === a.tag && c.id === a.id && overlap(c.cls, a.cls) >= 0.5)
        if (k === -1) {
          out.push({ level: 'warning', text: `${at}: new ancestor ${describe(a)} ${a.box[2]}x${a.box[3]} (above ${describe(now)})` })
          continue
        }
        const [c] = left.splice(k, 1)
        const d = tokens(c.cls, a.cls)
        if (d.added.length) out.push({ level: 'warning', text: `${at}: an ancestor (${describe(a)}) gained class ${show(d.added)}` })
      }
      const [w, h] = [now.box[2] - was.box[2], now.box[3] - was.box[3]]
      if (Math.abs(w) > 8 || Math.abs(h) > 8) out.push({ level: 'info', text: `${at}: box ${was.box[2]}x${was.box[3]} → ${now.box[2]}x${now.box[3]}` })
    }
    if (name === TOP_BAR) {
      // a node ahead of the bar that was not there: the shape both 12-17 breaks had
      const had = new Set((committed.landmarks[name] ?? []).map((i) => describe(committed.nodes[i])))
      for (const i of live.landmarks[name] ?? []) {
        const n = live.nodes[i]
        if (!had.has(describe(n))) out.push({ level: 'warning', text: `${host} top bar candidate ${describe(n)} ${n.box[2]}x${n.box[3]} is new` })
      }
    }
    const gone = pairless(committed, live, name)
    for (const n of gone) out.push({ level: 'warning', text: `${host} ${name}: ${describe(n)} is gone` })
  }
  return all
}

/** nodes of a landmark in the committed skeleton that the live one has no pair for */
function pairless(committed: Skeleton, live: Skeleton, name: string): NodeRec[] {
  const left = [...(committed.landmarks[name] ?? [])].map((i) => committed.nodes[i])
  for (const [was] of pair(committed, live, name)) left.splice(left.indexOf(was), 1)
  return name === TOP_BAR ? [] : left
}

const days = (taken: string, now = Date.now()) => Math.floor((now - Date.parse(`${taken}T00:00:00Z`)) / 86_400_000)

if (import.meta.main) {
  const [live, committed] = process.argv.slice(2).map((f) => JSON.parse(readFileSync(f, 'utf8')) as Skeleton)
  if (!live || !committed) {
    console.error('usage: bun scripts/canary/diff.ts <live skeleton> <committed skeleton>')
    process.exit(2)
  }
  const moved = diffSkeletons(committed, live)
  const age = days(committed.taken)
  console.log(`### ${plain(live.host, 12)}: page vs the committed skeleton (taken ${committed.taken}, ${age} days ago)\n`)
  if (age > 21) console.log(`- warning: the committed skeleton is ${age} days old; refresh it: bun scripts/canary/snapshot.ts\n`)
  if (!moved.length) console.log('nothing moved on the landmarks\n')
  const SHOWN = 25
  for (const m of moved.slice(0, SHOWN)) console.log(`- ${m.level}: ${plain(m.text, 240)}`)
  if (moved.length > SHOWN) console.log(`- … and ${moved.length - SHOWN} more`)
  for (const m of moved.filter((x) => x.level === 'warning').slice(0, 10)) console.log(`::warning::${plain(m.text, 240).replace(/%/g, ' ')}`)
}
