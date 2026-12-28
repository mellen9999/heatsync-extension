import { describe, expect, test } from 'bun:test'
import { overBudget, TraceSlow, traceSlowNote } from '../scripts/lib/trace-budget.ts'

describe('the interaction trace time budget', () => {
  test('a trace inside its budget goes on, past it stops', () => {
    expect(overBudget(1000, 1000 + 220_000, 220_000)).toBe(false)
    expect(overBudget(1000, 1000 + 220_001, 220_000)).toBe(true)
  })
  test('the stop names the phase, the step and the seconds in', () => {
    const e = new TraceSlow('hover-user', 12, 30, 231_400)
    expect(e).toBeInstanceOf(Error)
    expect(e.message).toBe(traceSlowNote('hover-user', 12, 30, 231_400))
    expect(e.message).toContain('"hover-user" at step 12 of 30, 231s in')
    expect(e.message).toContain('slow, not hung')
  })
  test('the script wires the budget into every step and catches only the slow stop', async () => {
    const src = await Bun.file(new URL('../scripts/interaction-ext.ts', import.meta.url)).text()
    expect(src).toContain('overBudget(STARTED, Date.now(), BUDGET_MS)')
    expect(src).toMatch(/catch \(e\) \{[^}]*instanceof TraceSlow\)\) throw e/)
  })
})
