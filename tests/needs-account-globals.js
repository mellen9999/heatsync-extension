import { readFileSync } from 'node:fs'

// the real shared signed-out helpers (auth-state.js), as globals for a sliced-source harness:
// hsNeedsAccountToast, hsNeedsAccount, hsSignedOutGate
const SRC = readFileSync(new URL('../src/multichat/auth-state.js', import.meta.url), 'utf8')
const HELPERS = SRC.slice(SRC.indexOf('function hsNeedsAccountToast'))

export function needsAccountGlobals(showToast, t, hsAuthToken) {
  return new Function(
    'showToast',
    't',
    'hsAuthToken',
    `${HELPERS}\nreturn { hsNeedsAccountToast, hsNeedsAccount, hsSignedOutGate }`,
  )(showToast, t, hsAuthToken)
}
