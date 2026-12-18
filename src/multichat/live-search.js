// Live chat search — builds a per-query matcher compiled ONCE, not per message.
// Three modes: /regex/[i] | @username prefix | bare substring.

// A /regex/ runs on the shared engine (hsUserRegex, bundled ahead of every module), never the browser's own:
// it cannot stall the tab. A pattern the engine will not run (a back-reference, a lookahead, a repeat over 64)
// or one still being typed (`/[/`) is searched as plain text.

// Build a matcher for rawQuery (trimmed, case preserved).
// Returns { test(m) } where m has .user / .display_name / .text fields.
function buildLiveSearchMatcher(rawQuery) {
  if (!rawQuery) return { test: () => true }

  // ── Regex mode: /pattern/ or /pattern/i ─────────────────────────────────────
  // The trailing delimiter must follow the closing slash with no intervening
  // non-flag characters, so `/foo/i` is regex but `/foo/bar` is literal text.
  const reSlash = /^\/(.+)\/(i?)$/.exec(rawQuery)
  if (reSlash) {
    const src = reSlash[1]
    const ci = reSlash[2] === 'i'
    const needle = ci ? src.toLowerCase() : src
    const plain = (text) => (ci ? text.toLowerCase() : text).includes(needle)
    const c = hsUserRegex.compileUserRegex(src, !ci)
    const run = c.ok ? (text) => hsUserRegex.testUserRegex(c.regex, text) : plain
    return {
      test(m) {
        return run(String(m.user || m.display_name || '')) || run(String(m.text || ''))
      },
    }
  }

  // ── @name prefix — scopes to one sender ─────────────────────────────────────
  const q = rawQuery.toLowerCase()
  if (q[0] === '@') {
    const prefix = q.slice(1)
    return {
      test(m) {
        return String(m.user || m.display_name || '')
          .toLowerCase()
          .startsWith(prefix)
      },
    }
  }

  // ── Bare substring — matches username OR message body ────────────────────────
  return {
    test(m) {
      const user = String(m.user || m.display_name || '').toLowerCase()
      return (
        user.includes(q) ||
        String(m.text || '')
          .toLowerCase()
          .includes(q)
      )
    },
  }
}

// The matcher for the query on screen, compiled once: the append path asks per arriving line.
let _lsMemoQuery = null
let _lsMemo = null
function liveSearchMatcherFor(rawQuery) {
  if (rawQuery !== _lsMemoQuery) {
    _lsMemo = buildLiveSearchMatcher(rawQuery)
    _lsMemoQuery = rawQuery
  }
  return _lsMemo
}

export { buildLiveSearchMatcher, liveSearchMatcherFor }
