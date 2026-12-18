import { rmSync } from 'node:fs'
import { launchWithExtension } from '../lib/chromium'
import { startMockIrc } from '../lib/mock-irc'
import { ONE_PX_PNG, PLATFORMS, closeContext, errors, fail, fixtureHtml, ok, until } from './lib'
import { mkTmp } from '../lib/tmp'

/**
 * An emote whose picture failed drew as its name for as long as its row stayed drawn: one dropped request and
 * the line read as words until the tab was switched (src/multichat/emote-comeback.js). Real rows in a real page,
 * the emote host made to fail and to answer:
 *
 *  1. a picture that fails is its name, never a broken icon (the rule that was there)
 *  2. PROOF — the host answers again and another line's emote loads: the first line's picture comes back
 *  3. ONLINE — nothing else loads, the browser says the network is back: the picture comes back
 *  4. GONE — a picture that never answers stays its name and is asked for twice more, not on every line
 *  5. THE COPY — a provider that is down while heatsync's copy of the picture answers: the row draws the copy.
 *     The page-wide fallback asked for it all along, and the chat put the name there before it could answer
 *  6. THE COPY BRINGS IT BACK — the name from step 4, its provider still down: the network is back and the
 *     copy answers, so the picture is drawn
 */
export async function emoteComebackCheck() {
  console.log('\n── an emote that fell to its name comes back with the network ──')
  const irc = startMockIrc()
  if (!irc) {
    console.log('  ! SKIPPED — openssl not available; the emote comeback is going UNVERIFIED in this run.')
    return
  }
  const prof = mkTmp('hs-ext-comeback-')
  const c = await launchWithExtension(prof, [
    '--window-size=1500,900',
    `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
    '--ignore-certificate-errors',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
  ])
  try {
    // which twitch emote ids the host refuses right now, and every picture it was asked for, by id. only a
    // picture counts (a row's <img>, the comeback's own off-page ask): the sprite builder reads the same
    // address once with fetch when the tab has an idle moment (lib/animated-texture.js), at once on a quiet
    // machine and a second later on a busy one, and that read is not the picture being asked for again
    const down = new Set<string>()
    const asked: string[] = []
    // every address asked, with when: a wrong count says which request was the extra one
    const askedAt: string[] = []
    const t0 = Date.now()
    // heatsync's copy of a provider's picture (the page-wide fallback's address): down until step 5
    let copyUp = false
    await c.route('https://heatsync.org/**', (r: any) =>
      copyUp && r.request().url().includes('/api/emotes/cdn?u=') ? r.fulfill({ status: 200, contentType: 'image/png', body: ONE_PX_PNG }) : r.abort(),
    )
    await c.route('https://api.frankerfacez.com/**', (r: any) => r.abort())
    await c.route('https://7tv.io/**', (r: any) => r.abort())
    await c.route('https://api.betterttv.net/**', (r: any) => r.abort())
    await c.route('https://cdn.heatsync.org/**', (r: any) => r.fulfill({ status: 200, contentType: 'image/png', body: ONE_PX_PNG }))
    await c.route('https://static-cdn.jtvnw.net/**', (r: any) => {
      const id = /\/emoticons\/v2\/([^/]+)\//.exec(r.request().url())?.[1] ?? ''
      if (id && r.request().resourceType() === 'image') asked.push(id)
      if (id) askedAt.push(`${Date.now() - t0}ms ${r.request().resourceType()} ${r.request().url().replace(/^https:\/\/static-cdn\.jtvnw\.net\/emoticons\/v2/, '')}`)
      return down.has(id) ? r.abort() : r.fulfill({ status: 200, contentType: 'image/png', body: ONE_PX_PNG })
    })
    await c.route(PLATFORMS[0].glob, (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }))
    await c.addCookies([
      { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
      { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
    ])
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) fail('could not resolve the extension id for the emote comeback check')
    const seed = await c.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await seed.evaluate(async () => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({
        heatsync_multichat: { channels: [{ id: 'backchan', twitch: 'backchan' }] },
        user_info: { username: 'probeuser' },
      })
    })

    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`emote-comeback: ${String(e).slice(0, 300)}`))
    await p.goto('https://www.twitch.tv/backchan', { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })

    /** until() answers false on a timeout: a wait that never came true ends the check, saying what it waited for */
    const must = async (what: string, check: () => Promise<boolean>, ms = 15_000) => {
      if (!(await until(p, check, ms))) fail(what)
    }
    await must('setup: the chat joined its room', async () => irc.frames.some((f: string) => /JOIN #backchan/i.test(f)), 25_000)
    await p.waitForTimeout(500)

    // a line that is one twitch emote and a word: `name rest`, the emote's id in the tag
    const say = (msgId: string, name: string, emoteId: string, rest: string) =>
      irc.push(`@display-name=Alice;color=#00FF00;user-id=100;id=${msgId};emotes=${emoteId}:0-${name.length - 1} :alice!u@u.tmi.twitch.tv PRIVMSG #backchan :${name} ${rest}\r\n`)
    const row = (msgId: string) => p.locator(`#hs-mc-messages > .hs-mc-msg[data-msg-id="${msgId}"]`)
    /** what the row shows for its emote: 'picture' (drawn), 'name' (the word, no img), 'loading' or 'nothing' */
    const shows = (msgId: string, name: string) =>
      row(msgId).evaluate((el: HTMLElement, name: string) => {
        const img = el.querySelector('img.hs-mc-emote') as HTMLImageElement | null
        if (img) return img.complete && img.naturalWidth > 0 ? 'picture' : 'loading'
        return (el.querySelector('.hs-mc-text')?.textContent || '').includes(name) ? 'name' : 'nothing'
      }, name)
    /** the words of the line as text: an emote that is a picture is not among them */
    const words = (msgId: string) => row(msgId).evaluate((el: HTMLElement) => (el.querySelector('.hs-mc-text')?.textContent || '').trim())
    const drawn = (msgId: string, name: string, emoteId: string, rest: string) =>
      must(`setup: the line ${msgId} is drawn`, async () => {
        if ((await row(msgId).count()) === 0) say(msgId, name, emoteId, rest)
        return (await row(msgId).count()) > 0
      }, 20_000)

    // 1. the host refuses emote 25: the line reads as its name
    down.add('25')
    await drawn('eb1', 'Kappa', '25', 'one')
    await must('a picture that cannot be loaded should draw as its name', async () => (await shows('eb1', 'Kappa')) === 'name')
    ok('a picture that cannot be loaded draws as its name')
    await p.waitForTimeout(1500)
    if ((await shows('eb1', 'Kappa')) !== 'name') fail('with the host still down and nothing else loading, the name should stay')

    // 2. the host answers again, and another line's emote loads: proof
    down.delete('25')
    await drawn('eb2', 'Keepo', '1902', 'two')
    await must('setup: the second line\'s emote is drawn', async () => (await shows('eb2', 'Keepo')) === 'picture')
    if (!(await until(p, async () => (await shows('eb1', 'Kappa')) === 'picture', 8000)))
      fail(`after another emote loaded, the first line's picture should be back; its row shows its ${await shows('eb1', 'Kappa')}: "${await words('eb1')}"`)
    if ((await words('eb1')).includes('Kappa')) fail(`the name should be gone once the picture is back; the row's text is "${await words('eb1')}"`)
    ok('another emote loading brings the fallen picture back, and its name is gone')

    // 3. nothing else loads; the browser says the network is back
    down.add('28')
    await drawn('eb3', 'MrDestructoid', '28', 'three')
    await must('setup: the third line\'s emote fell to its name', async () => (await shows('eb3', 'MrDestructoid')) === 'name')
    down.delete('28')
    await p.waitForTimeout(1500)
    if ((await shows('eb3', 'MrDestructoid')) !== 'name') fail('setup: with no picture loading and no word from the browser, the name stays')
    // the browser's own event, said to the page: really cutting the network would also drop the chat socket,
    // and a reconnect redraws the pane, which would bring the picture back by another road
    await p.evaluate(() => window.dispatchEvent(new Event('online')))
    if (!(await until(p, async () => (await shows('eb3', 'MrDestructoid')) === 'picture', 8000)))
      fail(`after the browser said the network is back, the picture should be back; its row shows its ${await shows('eb3', 'MrDestructoid')}`)
    ok('the browser saying the network is back brings the picture back')

    // 4. a picture that never answers: its name stays, and it is asked for twice more, not once a line
    down.add('86')
    await drawn('eb4', 'BibleThump', '86', 'four')
    await must('setup: the fourth line\'s emote fell to its name', async () => (await shows('eb4', 'BibleThump')) === 'name')
    const before = asked.filter((x) => x === '86').length
    const proofs = [['PogChamp', '305954156'], ['LUL', '425618'], ['Kreygasm', '41'], ['ResidentSleeper', '245']] as const
    for (const [i, [name, eid]] of proofs.entries()) {
      await drawn(`eb5${i}`, name, eid, 'proof')
      await must(`setup: proof line ${i} is drawn`, async () => (await shows(`eb5${i}`, name)) === 'picture')
      await p.waitForTimeout(1300)
    }
    const again = asked.filter((x) => x === '86').length - before
    if ((await shows('eb4', 'BibleThump')) !== 'name') fail('a picture that never answers should stay its name')
    if (again < 1 || again > 2) fail(`a picture that never answers should be asked for again once or twice over four proofs, it was asked ${again} time(s): ${askedAt.filter((x) => x.includes('/86/')).join(' | ')}`)
    ok(`a picture that never answers stays its name and was asked for ${again} more time(s) over four proofs (${askedAt.filter((x) => x.includes('/86/')).map((x) => x.split(' ')[1]).join(' ')})`)

    // 5. the provider refuses, heatsync's copy answers: the row draws the copy
    copyUp = true
    down.add('30')
    await drawn('eb6', 'BCWarrior', '30', 'six')
    if (!(await until(p, async () => (await shows('eb6', 'BCWarrior')) === 'picture', 10_000)))
      fail(`with the provider down and heatsync's copy answering, the row should draw the picture; it shows its ${await shows('eb6', 'BCWarrior')}`)
    const from = await row('eb6').evaluate((el: HTMLElement) => (el.querySelector('img.hs-mc-emote') as HTMLImageElement).src)
    if (!from.includes('/api/emotes/cdn?u=')) fail(`the picture should come from heatsync's copy, it came from ${from.slice(0, 80)}`)
    ok('a provider that is down is drawn from heatsync\'s copy')

    // 6. the name from step 4: its provider is still down, the copy answers, the browser says the network is back
    await p.evaluate(() => window.dispatchEvent(new Event('online')))
    if (!(await until(p, async () => (await shows('eb4', 'BibleThump')) === 'picture', 10_000)))
      fail(`with the copy answering, the fallen picture should be back; its row shows its ${await shows('eb4', 'BibleThump')}`)
    ok('a fallen picture whose provider is still down comes back from the copy')
  } finally {
    irc.stop()
    await closeContext(c, 'emote-comeback', prof)
    rmSync(prof, { recursive: true, force: true })
  }
}
