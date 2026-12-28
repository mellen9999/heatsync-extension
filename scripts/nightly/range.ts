/**
 * The commits between the last green night and this one, and the files they touched: what a red
 * night is read against. Always written (green nights too), to the job's summary page, and the last
 * green sha goes to $GITHUB_OUTPUT for the trace job and the page.
 *
 *   REPO=owner/name RUN_ID=n HEAD_SHA=sha bun scripts/nightly/range.ts
 */
import { appendFileSync } from 'node:fs'
import { newestNight } from './gh.ts'

const CAP_COMMITS = 60
const CAP_FILES = 80

async function git(...args: string[]): Promise<string> {
  const p = Bun.spawn(['git', ...args], { stdout: 'pipe', stderr: 'pipe' })
  const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited])
  if (code !== 0) throw new Error(`git ${args.join(' ')} failed (${code})`)
  return out
}

export async function rangeMarkdown(green: string | null, head: string): Promise<{ md: string; words: string; count: number }> {
  if (!green) return { md: '### since the last green night\n\nno earlier green night to read this one against.\n', words: 'no earlier green night', count: 0 }
  const commits = (await git('log', '--first-parent', '--format=%h %an %s', `${green}..${head}`)).trim().split('\n').filter(Boolean)
  const files = (await git('diff', '--name-only', green, head)).trim().split('\n').filter(Boolean)
  const lines = [`### since the last green night (${green.slice(0, 9)}..${head.slice(0, 9)})`, '']
  if (!commits.length) lines.push('no new commits: this is the same code as the last green night, so a red here is the world, not a change.')
  else {
    lines.push(`${commits.length} commit${commits.length === 1 ? '' : 's'}, ${files.length} file${files.length === 1 ? '' : 's'} changed`, '')
    for (const c of commits.slice(0, CAP_COMMITS)) lines.push(`- ${c.length > 160 ? `${c.slice(0, 157)}...` : c}`)
    if (commits.length > CAP_COMMITS) lines.push(`- ...and ${commits.length - CAP_COMMITS} more`)
    lines.push('', '<details><summary>files changed</summary>', '')
    for (const f of files.slice(0, CAP_FILES)) lines.push(`- \`${f}\``)
    if (files.length > CAP_FILES) lines.push(`- ...and ${files.length - CAP_FILES} more`)
    lines.push('', '</details>')
  }
  return {
    md: `${lines.join('\n')}\n`,
    words: commits.length ? `${commits.length} commit${commits.length === 1 ? '' : 's'} since green ${green.slice(0, 9)}` : 'same code as the last green night',
    count: commits.length,
  }
}

if (import.meta.main) {
  const repo = process.env.REPO ?? ''
  const head = process.env.HEAD_SHA ?? ''
  if (!repo || !head) throw new Error('REPO and HEAD_SHA are needed')
  const night = await newestNight(repo, 'success', Number(process.env.RUN_ID ?? 0))
  const { md, words } = await rangeMarkdown(night?.headSha ?? null, head)
  console.log(md)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `last_green=${night?.headSha ?? ''}\nwords=${words}\n`)
}
