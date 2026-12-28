// The interaction trace measures what input costs the page. On a runner that is starved of cpu every step
// costs ten times more, the wall time passes the step's timeout, and the job reds with no number to read
// (12-28 nightlies 52254365276 and 52286697821: idle steps took 2s each, the page itself was no busier).
// A trace that is slow but still moving stops at its own budget and says where; only a page that cannot
// be driven at all reds the job.
export class TraceSlow extends Error {
  constructor(
    readonly phase: string,
    readonly step: number,
    readonly steps: number,
    readonly elapsedMs: number,
  ) {
    super(traceSlowNote(phase, step, steps, elapsedMs))
  }
}

export const traceSlowNote = (phase: string, step: number, steps: number, elapsedMs: number) =>
  `the interaction trace stopped at its time budget, in "${phase}" at step ${step} of ${steps}, ${Math.round(elapsedMs / 1000)}s in. The runner was slow, not hung: the phases printed above are real, the rest were not measured`

export const overBudget = (startedAt: number, now: number, budgetMs: number) => now - startedAt > budgetMs
