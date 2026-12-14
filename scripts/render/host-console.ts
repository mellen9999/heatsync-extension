import { errors, fail, fixtureHtml, ok, PLATFORMS, until } from './lib'

// The host page's own world belongs to the host. Our script in it (the emote-autocomplete hook) once wrapped
// console.error, so twitch's own errors showed in devtools as coming from our file. Native code is the proof:
// a wrapped console.error is a plain function, the browser's is `[native code]`.
export async function hostConsoleCheck(ctx: any) {
  const p = await ctx.newPage()
  p.on('pageerror', (e: unknown) => errors.push(`host console: ${String(e).slice(0, 300)}`))
  await p.route('https://www.twitch.tv/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }))
  await p.route('https://heatsync.org/**', (r: any) => r.abort())
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
  // the page-world script really ran (it leaves this handle), so "not wrapped" is not just "not loaded yet"
  if (!(await until(p, () => p.evaluate(() => !!(window as any).__heatsyncAcLifecycle)))) fail('host console: the page-world hook never ran')
  await p.waitForTimeout(500)
  const s = await p.evaluate(() => ({
    native: /\[native code\]/.test(Function.prototype.toString.call(console.error)),
    wrapped: !!(console.error as any).__hsWrapped,
    reporter: !!(window as any).__hsErrorReporter,
  }))
  if (!s.native || s.wrapped || s.reporter) fail(`host console: the page's console.error was touched ${JSON.stringify(s)}`)
  ok("host console: the page's console.error is the browser's own, no reporter in the host world")
  await p.close()
}
