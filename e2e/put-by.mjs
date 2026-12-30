// Bram looks at the clouds for three seconds, and comes back into a corridor that is only
// in his own phone. Odile holds the door, and nobody comes through it.
//
// A phone's browser puts a page by when somebody goes to another, and gives it back as it
// was. Every other film switches that off (Playwright does, for all of them), so none ever
// saw it. Real pages over the real relay, by hand from the start menu:
//
//   • the browser really gave the page back, and did not load it (or this proves nothing)
//   • Bram stands in the same run again, in the same body, without the menu or the code
//   • Odile goes and comes back herself: Bram waits, and has her back in the same room
//   • Odile's phone is asleep when Bram comes back, and he loads the page again, and again,
//     for want of anything else to do: he still goes in to her when she is awake
//   • Bram comes back to nobody: he reads so, and the next page is the menu
//   • a tab that was copied is in the run once, and nobody is thrown out of it
//   • the next day it is the menu: by then the code may be somebody else's
//   • a run of one's own comes back as it was, and is not loaded anew
//   • there and back five times over: once each, and never in a circle
//
//   pnpm build && E2E_CHROMIUM=... node e2e/put-by.mjs      [BASE_URL=https://.../betas/<name>]

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { OUT as FILMS } from './lib.mjs'
import { startWrangler } from './ws-lib.mjs'

const PORT = Number(process.env.WS_E2E_PORT ?? 8787)
const BASE = (process.env.BASE_URL ?? `http://localhost:${PORT}`).replace(/\/$/, '')
const OUT = join(FILMS, 'put-by')
mkdirSync(OUT, { recursive: true })
let failed = 0
const check = (ok, what, got) => {
  if (!ok) failed++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
}
const relay = process.env.BASE_URL ? undefined : await startWrangler(PORT)
const proxy = /^https/.test(BASE) && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined
const browser = await chromium.launch({
  executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME,
  proxy,
  ignoreDefaultArgs: ['--disable-back-forward-cache'],
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
})
// A beta is served "no-store", and a browser keeps no such page: it is loaded instead.
const probe = await browser.newPage()
const kept = (await probe.goto(BASE)).headers()['cache-control'] ?? ''
await probe.close()
const FULL = !!process.env.FULL || /no-store/.test(kept)
const errs = []
const phone = async (name) => {
  const ctx = await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true })
  await ctx.addInitScript((full) => {
    if (location.pathname.endsWith('/check')) return // the clouds
    // An iPhone has neither, and a page that is using them is not put by. On an Android
    // phone in full screen it is loaded instead, and has to find its way in all the same:
    // that is FULL=1.
    Object.defineProperty(navigator, 'keyboard', { value: undefined })
    if (!full) delete Element.prototype.requestFullscreen
    const n = Number(sessionStorage.getItem('film.loads') ?? 0) + 1
    sessionStorage.setItem('film.loads', n)
    window.addEventListener('pageshow', (e) => {
      if (e.persisted) sessionStorage.setItem('film.back', Number(sessionStorage.getItem('film.back') ?? 0) + 1)
    })
  }, FULL)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errs.push(`${name}: ${e}`))
  await page.goto(`${BASE}/?name=${name}`)
  return page
}
const button = (page, name) => page.getByRole('button', { name })
const playing = (page) => page.waitForFunction(() => window.world?.tick > 5 && document.querySelector('[data-role=pause-button]') && window.world.entities.some((e) => e.playerCtl), null, { timeout: 60000 })
/** The clouds, for `ms`. */
const away = async (page, ms = 3000) => {
  // Under a beta's own path every address is the game: that page would go in there itself.
  await page.goto(new URL('/ota/check', BASE).href)
  await sleep(ms)
}
/** The gesture on the glass. The page may load itself anew in the middle of it. */
const back = async (page) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Page.enable')
  const not = ({ notRestoredExplanations: why }) => console.log(`       not put by: ${why.map((w) => w.reason).join(', ')}`)
  cdp.on('Page.backForwardCacheNotUsed', not)
  const { currentIndex, entries } = await cdp.send('Page.getNavigationHistory')
  await cdp.send('Page.navigateToHistoryEntry', { entryId: entries[currentIndex - 1].id }).catch(() => {})
  await sleep(1500)
}
const told = (page) => page.evaluate(() => ({ loads: +sessionStorage.getItem('film.loads'), back: +(sessionStorage.getItem('film.back') ?? 0) }))
const crew = (page) => page.evaluate(() => window.world.entities.filter((e) => e.playerCtl && !e.dead).map((e) => [e.id, e.playerCtl.playerId, e.playerCtl.cash]))
const says = (page, words) => page.waitForFunction((w) => document.body.innerText.includes(w), words, { timeout: 30000 }).then(() => true, () => false)
const menu = (page) => page.evaluate(() => !!document.querySelector('[data-role=start-menu]'))

const room = async () => {
  const [host, friend] = await Promise.all([phone('Odile'), phone('Bram')])
  await button(host, /Play online/).tap()
  await button(host, 'Host online game').tap()
  await host.waitForFunction(() => document.querySelector('#room-code')?.textContent?.length === 4, null, { timeout: 60000 })
  const code = await host.evaluate(() => document.querySelector('#room-code').textContent)
  await button(friend, /Play online/).tap()
  await friend.locator('[data-role="online-code"]').fill(code)
  await friend.getByRole('button', { name: 'Join', exact: true }).tap()
  await host.waitForFunction(() => document.querySelectorAll('#players > *').length === 2, null, { timeout: 60000 })
  await button(host, 'Start game').tap()
  await Promise.all([playing(host), playing(friend)])
  await host.evaluate(() => {
    for (const e of world.entities) {
      if (e.ai) e.dead = true
      if (e.playerCtl) {
        delete e.playerCtl.draft
        e.playerCtl.cash = 100 + e.playerCtl.playerId
      }
    }
  })
  await sleep(1500)
  return { host, friend, code }
}
/** He walks, and the other one sees it: the line is alive in both directions. */
const seenWalking = async (who, by, slot) => {
  const at = () => by.evaluate((s) => { const e = world.entities.find((e) => e.playerCtl?.playerId === s); return e ? [e.pos.x, e.pos.y] : [NaN, NaN] }, slot)
  const [x, y] = await at()
  for (const key of ['KeyD', 'KeyA', 'KeyS', 'KeyW']) {
    await who.keyboard.down(key)
    await sleep(600)
    await who.keyboard.up(key)
    await sleep(300)
    const [a, b] = await at()
    if (Math.hypot(a - x, b - y) > 0.5) return true
  }
  return false
}

const CASES = {
  'a friend': async () => {
    const { host, friend } = await room()
    const was = await crew(host)
    for (let i = 1; i <= 5; i++) {
      await away(friend, i === 1 ? 3000 : 500)
      await back(friend)
      await playing(friend).catch(() => {})
      if (i === 1) {
        await sleep(1500)
        await friend.screenshot({ path: join(OUT, 'friend.png') })
        check(!(await menu(friend)) && !(await friend.evaluate(() => /reconnecting/i.test(document.body.innerText))), 'stands in the run again, and nothing is reconnecting', await friend.evaluate(() => document.body.innerText.slice(0, 200)))
        check(await seenWalking(friend, host, 1), 'and the host sees them walk', 'they stand still')
      }
    }
    const t = await told(friend)
    // It may think otherwise once in a while, and then it loads the page itself.
    check(FULL || t.back >= 3, 'the browser gave the page back as it was, most of the five times', t)
    check(t.loads === 6, 'and each of the five it was loaded anew once', t)
    check(JSON.stringify(await crew(host)) === JSON.stringify(was), 'in the same body, with the same scrip', [was, await crew(host)])
  },
  'the host': async () => {
    const { host, friend, code } = await room()
    const was = await crew(host)
    await away(host)
    check(!(await friend.evaluate(() => /HOST LEFT|left the game/.test(document.body.innerText))), 'the friend waits meanwhile', await friend.evaluate(() => document.body.innerText.slice(0, 200)))
    await back(host)
    await playing(host).catch(() => {})
    await sleep(3000)
    await host.screenshot({ path: join(OUT, 'host.png') })
    const t = await told(host)
    check((FULL || t.back === 1) && t.loads === 2, 'the browser gave the page back, and it was loaded anew', t)
    check(JSON.stringify(await crew(host)) === JSON.stringify(was), 'the run goes on with both of them', [was, await crew(host)])
    check(await host.evaluate((c) => document.body.innerText.includes(c), code), 'in the same room', code)
    check(await seenWalking(friend, host, 1), 'and the friend is really there', 'they stand still')
  },
  'she sleeps, and he has no patience': async () => {
    const { host, friend } = await room()
    const was = await crew(host)
    await away(friend, 500)
    const cdp = await host.context().newCDPSession(host)
    await cdp.send('Debugger.enable')
    await cdp.send('Debugger.pause')
    await back(friend)
    const waits = () => friend.waitForFunction(() => /waiting/i.test(document.querySelector('[data-role=lobby]')?.innerText ?? ''), null, { timeout: 60000 }).then(() => true, () => false)
    for (const time of ['comes back', 'loads it again', 'and again']) {
      check(await waits(), `${time}: he waits for her`, await friend.evaluate(() => document.body.innerText.slice(0, 200)))
      if (time === 'loads it again') await friend.screenshot({ path: join(OUT, 'patience.png') })
      if (time !== 'and again') await friend.reload()
    }
    await cdp.send('Debugger.resume')
    await cdp.detach()
    await playing(friend).catch(() => {})
    check(!(await menu(friend)) && (await seenWalking(friend, host, 1)), 'she wakes, and he is there', await friend.evaluate(() => document.body.innerText.slice(0, 200)))
    check(JSON.stringify(await crew(host)) === JSON.stringify(was), 'in his own body', [was, await crew(host)])
  },
  'nobody there': async () => {
    const { host, friend, code } = await room()
    await away(friend)
    await host.context().close()
    await sleep(500)
    await back(friend)
    check(await says(friend, `Nobody is hosting ${code} any more`), 'reads so', await friend.evaluate(() => document.body.innerText.slice(0, 200)))
    await friend.screenshot({ path: join(OUT, 'nobody.png') })
    await friend.reload()
    await friend.locator('[data-role=start-menu]').waitFor({ timeout: 30000 }).catch(() => {})
    check(await menu(friend), 'and the next page is the menu', 'no menu')
  },
  'two of him': async () => {
    const { host, friend } = await room()
    const was = await crew(host)
    await away(friend, 500)
    // A tab that is copied takes what the tab knew along.
    const copied = friend.waitForEvent('popup')
    await friend.evaluate((url) => void window.open(url), `${BASE}/?name=Bram`)
    const copy = await copied
    await playing(copy)
    await sleep(1500)
    await back(friend)
    await friend.locator('[data-role=start-menu]').waitFor({ timeout: 30000 }).catch(() => {})
    check(await menu(friend), 'the tab that comes second stands before the menu', await friend.evaluate(() => document.body.innerText.slice(0, 200)))
    check(await seenWalking(copy, host, 1), 'and the first is not thrown out', 'they stand still')
    check(JSON.stringify(await crew(host)) === JSON.stringify(was), 'and there is no third body', [was, await crew(host)])
  },
  'the next day': async () => {
    const { friend } = await room()
    await away(friend, 500)
    await friend.evaluate(() => {
      for (const [k, v] of Object.entries(sessionStorage)) if (/^(host|join) /.test(v)) sessionStorage.setItem(k, v.replace(/\d+$/, (at) => at - 24 * 3600e3))
    })
    await back(friend)
    await friend.locator('[data-role=start-menu]').waitFor({ timeout: 30000 }).catch(() => {})
    check(await menu(friend), 'the menu, and no strange room', await friend.evaluate(() => document.body.innerText.slice(0, 200)))
  },
  'alone': async () => {
    const page = await phone('Bram')
    await button(page, /Solo run/).tap()
    await playing(page)
    await page.evaluate(() => {
      for (const e of world.entities) delete e.playerCtl?.draft
      window.same = true
    })
    await sleep(1000)
    const tick = await page.evaluate(() => world.tick)
    await away(page)
    await back(page)
    await playing(page).catch(() => {})
    const t = await told(page)
    if (!FULL) check(t.back === 1 && t.loads === 1 && (await page.evaluate(() => window.same)) === true, 'comes back as it was', t)
    check(await page.locator('[data-role=pause-title]').isVisible(), 'and waits, for he may still be looking at the clouds', 'no pause')
    await button(page, 'Resume').tap()
    await sleep(1000)
    const now = await page.evaluate(() => world.tick)
    check(now > tick + 10, 'and goes on from there', { tick, now })
  },
}
for (const [name, play] of Object.entries(CASES)) {
  if (process.env.ONLY && process.env.ONLY !== name) continue
  console.log(name)
  await play().catch((e) => check(false, 'played to the end', String(e).slice(0, 300)))
  for (const c of browser.contexts()) await c.close()
}
check(errs.length === 0, 'no errors', errs)
await browser.close()
await relay?.stop()
console.log(failed ? `${failed} FAILED` : 'all pass')
process.exit(failed ? 1 : 0)
