/**
 * The colour of each action word in a message menu is one map for every heatsync app:
 * shared/menu-actions.vectors.json, the site's file held here byte for byte (site-copy-parity).
 * Here: the menu's port (HS_MENU_ACTS in ctx-menu.js) says what the file says, the stylesheet draws each
 * kind in the file's colour and bold, and no row of the message menu is left without an action id.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const MAP = JSON.parse(read('shared', 'menu-actions.vectors.json'))
const CTX = read('src', 'multichat', 'ctx-menu.js')
const CSS = read('src', 'multichat', 'styles', '09-tooltips-menus.css')

/** the css variable this stylesheet draws each theme slot with */
const slotVar = (slot) => `--hs-${slot}`

/** the port as the bundle has it, with a stand-in for the translator: "$1" in a key is where the name goes */
const port = (() => {
  const from = CTX.indexOf('const HS_MENU_ACTS')
  const to = CTX.indexOf('let hsCtxOpen')
  expect(from).toBeGreaterThan(0)
  expect(to).toBeGreaterThan(from)
  const t = (key, subs = []) => key.replace('$1', String(subs[0] ?? ''))
  return new Function('t', `${CTX.slice(from, to)}\nreturn { HS_MENU_ACTS, hsCtxKindClass, hsCtxNamed, hsCtxSetAct }`)(
    t,
  )
})()

/** the body of a top-level function, by name */
function fnSource(file, name) {
  const src = read('src', 'multichat', file)
  // a function inside a wrapper is indented: it ends at the first closing brace of the same indent
  const found = new RegExp(`^([ ]*)(async )?function ${name}\\(`, 'm').exec(src)
  if (!found) throw new Error(`${file} has no function ${name}`)
  const end = src.indexOf(`\n${found[1]}}\n`, found.index)
  return src.slice(found.index, end + found[1].length + 2)
}

/** the object literal around position `at`: from its opening brace to the matching close */
function objectAround(src, at) {
  let depth = 0
  let open = -1
  for (let i = at; i >= 0; i--) {
    if (src[i] === '}') depth++
    else if (src[i] === '{') {
      if (depth === 0) {
        open = i
        break
      }
      depth--
    }
  }
  depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}' && --depth === 0) return src.slice(open, i + 1)
  }
  return src.slice(open)
}

describe('the map', () => {
  test('is a version this menu knows', () => {
    expect(MAP.version).toBe(1)
    expect(Object.keys(MAP)).toEqual(['about', 'version', 'bold', 'extra', 'slots', 'kinds', 'actions'])
    expect(MAP.bold).toBe(true)
  })
})

describe("the menu's port", () => {
  test('says what the map says for every id it holds', () => {
    const ids = Object.entries(port.HS_MENU_ACTS)
    expect(ids.length).toBeGreaterThan(30)
    for (const [id, kind] of ids) expect(`${id}:${MAP.actions[id]}`).toBe(`${id}:${kind}`)
  })
  test('an id has its kind class; no id, or one nobody knows, has none', () => {
    expect(port.hsCtxKindClass('reply')).toBe('hs-mc-em-k-reply')
    expect(port.hsCtxKindClass('copy_link')).toBe('hs-mc-em-k-copy')
    expect(port.hsCtxKindClass('ban')).toBe('hs-mc-em-k-danger')
    expect(port.hsCtxKindClass('mute')).toBe('hs-mc-em-k-plain')
    expect(port.hsCtxKindClass(undefined)).toBe('')
    expect(port.hsCtxKindClass('no_such_action')).toBe('')
    expect(port.hsCtxKindClass('constructor')).toBe('')
  })
})

describe('the stylesheet', () => {
  for (const [kind, slot] of Object.entries(MAP.kinds)) {
    test(`${kind} is ${slot}`, () => {
      expect(CSS).toContain(`.hs-mc-ctx .hs-mc-em-item.hs-mc-em-k-${kind} { color: var(${slotVar(slot)}); }`)
    })
  }
  test('an action word is bold: colour is never the only sign of it', () => {
    expect(CSS).toContain('.hs-mc-ctx .hs-mc-em-item[class*="hs-mc-em-k-"] { font-weight: bold; }')
  })
  test('extra text is the dim slot and not bold', () => {
    expect(CSS).toContain(`.hs-mc-ctx .hs-mc-em-extra { font-weight: normal; color: var(${slotVar(MAP.extra)}); }`)
  })
  test('the lit row is one plate, whatever its kind, and the name in it too', () => {
    // the plate rule weighs the same as a kind's colour rule, so it must come after every one of them
    const plate = CSS.indexOf('.hs-mc-ctx .hs-mc-em-item:focus { background: var(--hs-fg); color: var(--hs-bg);')
    expect(plate).toBeGreaterThan(0)
    for (const kind of Object.keys(MAP.kinds))
      expect(CSS.indexOf(`.hs-mc-em-item.hs-mc-em-k-${kind} {`), kind).toBeLessThan(plate)
    expect(CSS).toContain('.hs-mc-ctx .hs-mc-em-item:focus .hs-mc-em-extra { color: inherit; }')
  })
  test('the old colour flags are gone: a row is coloured by its action and nothing else', () => {
    expect(CSS).not.toMatch(/hs-mc-em-(danger|good)/)
    expect(read('src', 'multichat', 'ctx-menu.js')).not.toMatch(/spec\.(danger|good)/)
  })
  test('has no kind the map does not have', () => {
    const drawn = [...CSS.matchAll(/\.hs-mc-em-k-([a-z]+) \{/g)].map((m) => m[1])
    expect(drawn.sort()).toEqual(Object.keys(MAP.kinds).sort())
  })
})

describe('no row of the message menu is left without an action id', () => {
  const BUILDERS = [
    ['input.js', 'openUserCtxMenu'],
    ['ping-gate.js', 'pingMenuItems'],
    ['kick-mod-suite.js', 'modToolsItem'],
    ['mention-jump.js', 'mentionJumpItem'],
    ['feed-share.js', 'feedLinkItems'],
    ['feed-report.js', 'feedReportItem'],
    ['follow-event-hide.js', 'followEventHideMenu'],
    ['dm-delete.js', 'dmDeleteMenu'],
    ['input.js', 'openEmoteCtxMenu'],
    ['input.js', 'openEmojiCtxMenu'],
    ['emote-favorites.js', 'hsFavMenuItems'],
  ]
  for (const [file, name] of BUILDERS) {
    test(`${name} (${file})`, () => {
      const src = fnSource(file, name)
      const rows = [...src.matchAll(/\blabel:|\.\.\.hsCtxNamed\(/g)].map((m) => objectAround(src, m.index))
      expect(rows.length).toBeGreaterThan(0)
      for (const row of rows) {
        // the id expression: up to the label (or the named label) on a one-line row, the line's end otherwise
        const act = /\bact: (.*?)(?:,\s*(?:label:|\.\.\.hsCtxNamed\()|,?\s*$)/m.exec(row)
        if (!act) throw new Error(`this row has no action id:\n${row.slice(0, 200)}`)
        const ids = [...act[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
        expect(ids.length).toBeGreaterThan(0)
        for (const id of ids)
          expect(`${id}:${port.HS_MENU_ACTS[id] ?? 'not in the port'}`).toBe(`${id}:${MAP.actions[id]}`)
      }
    })
  }
  test('the message menu has all its rows', () => {
    const src = fnSource('input.js', 'openUserCtxMenu')
    expect([...src.matchAll(/\bact: /g)].length).toBeGreaterThanOrEqual(34)
    // a row is never coloured by the old flags as well
    expect(src).not.toContain('danger:')
    expect(src).not.toContain('hs-mc-em-danger')
  })
})

describe('the rows the map gave an id late wear it', () => {
  const row = (file, key) => {
    const src = read('src', 'multichat', file)
    const at = src.lastIndexOf(`t('${key}')`) // the emoji menu comes after the emote menu, which has a row of the same words
    expect(at, key).toBeGreaterThan(0)
    return objectAround(src, at)
  }
  const ROWS = [
    ['feed-quote.js', 'mc_feed_repost', 'repost', 'copy'],
    ['input.js', 'mc_input_remove_from_set', 'remove_from_set', 'plain'],
    ['input.js', 'btn_ctx_add_inventory', 'add_to_set', 'plain'],
    ['input.js', 'mc_input_copy_emoji', 'copy_emoji', 'copy'],
    ['input.js', 'mc_input_copy_emote_name', 'copy_shortcode', 'copy'],
  ]
  for (const [file, key, id, kind] of ROWS) {
    test(`${key} is ${id}, a ${kind} row`, () => {
      expect(row(file, key)).toMatch(new RegExp(`\\bact: '${id}'`))
      expect(MAP.actions[id]).toBe(kind)
      expect(port.HS_MENU_ACTS[id]).toBe(kind)
    })
  }
})

describe("the host page's own chat has the same colours on its small row menu", () => {
  const SRC = readFileSync(join(ROOT, 'src', 'content', 'content.js'), 'utf8')
  const kinds = new Function(`return ${/const MSG_MENU_KIND = (\{[^}]+\})/.exec(SRC)[1]}`)()
  const menu = SRC.slice(SRC.indexOf('function openMessageActionMenu('), SRC.indexOf('function hideBlockedUser('))
  test('each action has the kind the map gives it', () => {
    expect(Object.keys(kinds).length).toBeGreaterThan(3)
    for (const [id, kind] of Object.entries(kinds)) expect(`${id}:${kind}`).toBe(`${id}:${MAP.actions[id]}`)
  })
  test('every row names an action of that list', () => {
    const rows = [...menu.matchAll(/\baddItem\('([a-z_]+)', t\(/g)].map((m) => m[1])
    expect(rows.length).toBe([...menu.matchAll(/\baddItem\(/g)].length)
    expect(rows.length).toBeGreaterThan(3)
    for (const id of rows) expect(Object.keys(kinds)).toContain(id)
  })
  test("each kind it uses is bold in the map's colour, set above the lit-row rule", () => {
    expect(SRC).toContain('.hs-ctx-menu .hs-em-item[class*="hs-em-k-"] { font-weight: bold; }')
    const plate = SRC.indexOf('.hs-ctx-menu .hs-em-item:hover { background: var(--hs-fg); color: var(--hs-bg); }')
    expect(plate).toBeGreaterThan(0)
    for (const kind of new Set(Object.values(kinds))) {
      if (MAP.kinds[kind] === 'fg') continue // the menu's own text colour
      const rule = SRC.indexOf(`.hs-ctx-menu .hs-em-item.hs-em-k-${kind} { color: var(${slotVar(MAP.kinds[kind])}); }`)
      expect(rule, kind).toBeGreaterThan(0)
      expect(rule, kind).toBeLessThan(plate)
    }
    expect(SRC).not.toMatch(/hs-em-(danger|good)/)
  })
})

describe('a name keeps its place', () => {
  test('words before the name', () => {
    expect(port.hsCtxNamed('filter to $1', 'bob')).toEqual({ label: 'filter to bob', extra: [10, 13] })
  })
  test('words on both sides of it', () => {
    expect(port.hsCtxNamed('hide $1’s paint', 'bob')).toEqual({ label: 'hide bob’s paint', extra: [5, 8] })
    expect(port.hsCtxNamed('edit ($1)', '4:05')).toEqual({ label: 'edit (4:05)', extra: [6, 10] })
  })
  test('a name that begins like the words after it is still one exact stretch', () => {
    const got = port.hsCtxNamed('hide $1’s paint', '’s')
    expect(got.label).toBe('hide ’s’s paint')
    expect(got.label.slice(...got.extra)).toBe('’s')
    expect(got.label.slice(0, got.extra[0]) + got.label.slice(got.extra[1])).toBe('hide ’s paint')
  })
  test('a message with no place for a name is just its words', () => {
    expect(port.hsCtxNamed('copy message', 'bob')).toEqual({ label: 'copy message' })
    expect(port.hsCtxNamed('filter to $1', '')).toEqual({ label: 'filter to ' })
  })
})

describe('a row whose action changed after it was drawn', () => {
  const el = (...classes) => {
    const set = new Set(classes)
    return {
      classList: {
        add: (c) => set.add(c),
        remove: (c) => set.delete(c),
        contains: (c) => set.has(c),
        [Symbol.iterator]: () => set[Symbol.iterator](),
      },
      set,
    }
  }
  test('block that turned out to be unblock gives up the red', () => {
    const row = el('hs-mc-em-item', 'hs-mc-em-k-danger')
    port.hsCtxSetAct(row, 'unblock')
    expect([...row.set].sort()).toEqual(['hs-mc-em-item', 'hs-mc-em-k-plain'])
    port.hsCtxSetAct(row, 'block')
    expect([...row.set].sort()).toEqual(['hs-mc-em-item', 'hs-mc-em-k-danger'])
  })
  test('a row that cannot be used gets no colour', () => {
    const row = el('hs-mc-em-item', 'hs-mc-em-disabled')
    port.hsCtxSetAct(row, 'block')
    expect([...row.set].sort()).toEqual(['hs-mc-em-disabled', 'hs-mc-em-item'])
    port.hsCtxSetAct(null, 'block')
  })
})
