// A DEPLOY LANDS UNDER AN OPEN PAGE. The page is this morning's; every script it names
// has a new name since noon, and the old ones are gone. Nobody at the menu knows that,
// and nobody should have to.
//
// Two real builds, and one server that changes over from the old one to the new:
//
//   • while the page is still opening: it loads itself anew, once, and nobody is told.
//     The address stays as it was, with its ?room= or ?state=
//   • the game's own script gone, or any one part of it: the same
//   • the deploy is still on its way round: for some 20 seconds one request meets the old
//     version and the next the new one (so it was on 28 December). It tries again, a
//     little later each time, and nobody sees a card
//   • gone in the new one too: anew five times in half a minute, then the card, and then it
//     waits for a thumb
//   • the line is cut in the middle of that: the card at once
//   • the offline copy is made just then, and the other side is asked for the front page:
//     no copy rather than half of one, and a whole one the next time
//   • a phone whose worker still keeps index.html: it gets the new version, and that opens
//     with no signal
//   • a broken copy from an earlier version: the game throws it away by itself
//   • no storage at all: the same. No network: the card, with no try
//   • a real fault of the game: the card at once
//   • an hour at the menu, and then the deploy: Solo run starts all the same
//   • no room on the phone for the new one: Refresh says so, and the one it has goes on
//
// Run: ./e2e/run-after-a-deploy.sh   (builds twice; ONLY=<part of a name>)
//   DIST=dir OLD_DIST=dir   take these two
// Pictures land in $E2E_OUT/after-a-deploy/.

import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { gunzipSync } from 'node:zlib'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { OUT as FILMS } from './lib.mjs'

const { DIST = 'dist', OLD_DIST } = process.env
if (!OLD_DIST) throw new Error('OLD_DIST: a build of another version (run-after-a-deploy.sh makes one)')
const PORT = Number(process.env.PORT ?? 4993)
const BASE = `http://127.0.0.1:${PORT}`
const OUT = join(FILMS, 'after-a-deploy')
mkdirSync(OUT, { recursive: true })
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json' }
const scripts = (dist) => readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js'))
const gone = scripts(OLD_DIST).filter((f) => !scripts(DIST).includes(f))
const named = (dist, part) => scripts(dist).find((f) => f.startsWith(`${part}-`))
console.log(`the deploy takes ${gone.length} of ${scripts(OLD_DIST).length} scripts away: ${gone.join(' ')}`)

let failures = 0
let played = 0
const check = (what, got, want) => {
  const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want)
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}${ok || typeof want === 'function' ? '' : `, wanted ${JSON.stringify(want)}`}`)
  if (!ok) failures++
}

/** How the site stands just now. */
let site
/** `deployAt`: the first request for this path finds the new version live already.
 *  `flips`: for so many seconds after the first page, old and new answer by turns.
 *  `strayPage`: whatever the worker asks for as its front page, the other version answers.
 *  `says`: what the site calls the version it has.
 *  `oldWorker`: the old version's worker is from before the front page had a name of its own. */
const stand = (more = {}) => (site = { live: OLD_DIST, deployAt: undefined, never: [], pages: 0, ...more })
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, BASE)
  const name = pathname.split('/').at(-1)
  const page = pathname === '/'
  if (site.deployAt && pathname.includes(site.deployAt)) site.live = DIST
  if (page) site.pages++
  if (site.says && pathname === '/ota/check') return res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ current: { version: site.says } }))
  if (site.flips && (page || pathname.startsWith('/assets/'))) {
    site.since ??= Date.now()
    site.live = Date.now() - site.since < site.flips * 1000 && site.live === DIST ? OLD_DIST : DIST
  }
  const file = join(site.strayPage && /^\/(index\.html|assets\/front-.*)$/.test(pathname) ? OLD_DIST : site.live, page ? 'index.html' : normalize(decodeURIComponent(pathname)))
  if (site.never.some((part) => name.startsWith(`${part}-`)) || !existsSync(file) || statSync(file).isDirectory()) {
    // What src/worker/router.ts says to a script nobody has, and to all the rest.
    const missing = pathname.startsWith('/assets/')
    if (missing || pathname.startsWith('/state/')) return res.writeHead(404, { 'cache-control': 'no-store' }).end('not found')
    return res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }).end(pathname === '/ota/check' ? '{}' : readFileSync(join(site.live, 'index.html')))
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' })
  const body = readFileSync(file)
  res.end(site.oldWorker && site.live === OLD_DIST && pathname === '/sw.js' ? String(body).replace(/assets\/front-\w+\.html/g, 'index.html') : body)
}).listen(PORT)

const browser = await chromium.launch({
  executablePath: process.env.PW_CHROME || process.env.E2E_CHROMIUM || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const scene = async (name, how, body) => {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  played++
  console.log(name)
  stand(how)
  // Without the worker: it keeps a version whole, so it is the first visit that suffers.
  const ctx = await browser.newContext({ viewport: { width: 852, height: 393 }, serviceWorkers: how.workers ? 'allow' : 'block' })
  await ctx.addInitScript(() => {
    // Every word the start says, as it goes by; it outlives the reload in the tab's name.
    const log = (what) => (window.name += (window.name ? '|' : '') + what)
    log('page')
    const see = () => {
      const now = document.querySelector('[data-role="boot-error"] div')?.textContent ?? document.querySelector('[data-part="retry"]:not([hidden])')?.previousElementSibling?.previousElementSibling?.textContent
      if (now && !window.name.endsWith(now)) log(now)
      requestAnimationFrame(see)
    }
    see()
  })
  const page = await ctx.newPage()
  try {
    await body({ page, ctx, shot: (n) => page.screenshot({ path: join(OUT, `${name.replace(/\W+/g, '-')}-${n}.png`) }), told: () => page.evaluate(() => window.name.split('|').filter((w) => w !== 'page')) })
  } catch (e) {
    check('it could be played to its end', String(e).split('\n')[0], 'yes')
    await page.screenshot({ path: join(OUT, `${name.replace(/\W+/g, '-')}-failed.png`) }).catch(() => {})
  }
  await ctx.close()
}
const menu = (page) => page.waitForSelector('[data-role="start-menu"]', { timeout: 60000 })
const run = (page) => page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 60000 })
const card = (page) => page.waitForSelector('[data-role="boot-error"]', { timeout: 60000 })
const version = (page) => page.evaluate(() => document.querySelector('script[type=module]').src.split('/').at(-1))
const NEW = named(DIST, 'index')

for (const part of ['browserAll', 'stateShare']) {
  await scene(`opened as the deploy lands, ${part} is gone`, { deployAt: `/${named(OLD_DIST, part)}` }, async ({ page, shot, told }) => {
    await page.goto(`${BASE}/?room=tram&name=Odile&debug#scenarios`)
    await menu(page)
    check('the menu of the new version', await version(page), NEW)
    check('after two pages, not one more', site.pages, 2)
    check('nobody was told', await told(), [])
    check('the address is what it was', await page.evaluate(() => location.search + location.hash), (a) => a.startsWith('?room=tram&name=Odile&debug'))
    check('the next deploy may do it again', await page.evaluate(() => history.state?.bootAnew ?? null), null)
    await shot('menu')
  })
}

await scene('the game itself is gone', { deployAt: `/${named(OLD_DIST, 'index')}` }, async ({ page, told }) => {
  await page.goto(`${BASE}/?mode=solo&seed=7&draft=off`)
  await run(page)
  check('the new version runs', await version(page), NEW)
  check('after two pages', site.pages, 2)
  check('nobody was told', await told(), [])
  check('on the seed they asked for', await page.evaluate(() => world.seed), 7)
})

await scene('the deploy is still on its way round', { live: DIST, flips: 20 }, async ({ page, shot, told }) => {
  await page.goto(`${BASE}/?room=tram&debug`)
  await page.waitForSelector('[data-part="retry"]:not([hidden])', { timeout: 60000 })
  await shot('waits')
  check('it says what it waits for, and whoever will not wait has a button', await page.evaluate(() => document.querySelector('[data-role="boot-progress"]').innerText.replace(/\s+/g, ' ').trim()), 'Updating to the latest build… Try again')
  await menu(page)
  check('the menu of the new version', await version(page), NEW)
  check('by itself, in a few pages', site.pages, (n) => n > 2 && n <= 6)
  check('and never a card', (await told()).filter((w) => /could not/.test(w)), [])
  check('the next deploy may do it again', await page.evaluate(() => history.state?.bootAnew ?? null), null)
})

await scene('the line is cut while it waits', { live: DIST, never: ['browserAll'] }, async ({ page, ctx, told }) => {
  await page.goto(`${BASE}/`)
  await page.waitForSelector('[data-part="retry"]:not([hidden])', { timeout: 60000 })
  const pages = site.pages
  await ctx.setOffline(true)
  await page.waitForSelector('[data-role="boot-error"]', { timeout: 1500 })
  await page.waitForTimeout(6000)
  check('the card at once, and no page more', site.pages, pages)
  check('it says so', (await told()).filter((w) => /could not/.test(w)).length, 1)
})

/** Has the phone an offline copy, and does its front page name a script that is in it? */
const copied = async (page, want) => {
  const copy = () =>
    page.evaluate(async () => {
      for (const key of await caches.keys()) {
        if (!key.includes('precache')) continue
        const files = await (await caches.open(key)).keys()
        const front = files.find((r) => /^\/(index|assets\/front-\w+)\.html$/.test(new URL(r.url).pathname))
        const names = front && /assets\/index-[\w-]+\.js/.exec(await (await caches.match(front)).text())[0]
        if (names) return files.some((r) => r.url.endsWith(names)) ? 'whole' : 'broken'
      }
      return 'none'
    })
  for (let i = 0; i < 100 && (await copy()) !== want; i++) await page.waitForTimeout(300)
  return copy()
}
const served = (page) => page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 30000 })

await scene('the offline copy is made while the deploy goes round', { live: DIST, strayPage: true, workers: true }, async ({ page, ctx, told }) => {
  await page.goto(`${BASE}/`)
  await menu(page)
  await page.waitForTimeout(8000)
  check('no copy rather than half of one', await copied(page, 'none'), 'none')
  site.strayPage = false
  await page.reload()
  await menu(page)
  check('the next visit leaves', await copied(page, 'whole'), 'whole')
  await served(page)
  await ctx.setOffline(true)
  await page.reload()
  await menu(page)
  check('and it opens with no signal', await version(page), NEW)
  check('nobody saw a card', (await told()).filter((w) => /could not/.test(w)), [])
})

await scene('a phone with the worker of before', { workers: true, oldWorker: true }, async ({ page, ctx, told }) => {
  const kept = () => page.evaluate(async () => {
    const pages = []
    for (const key of await caches.keys()) for (const r of await (await caches.open(key)).keys()) pages.push(new URL(r.url).pathname)
    return pages.filter((p) => /^\/(index|assets\/front-\w+)\.html$/.test(p)).map((p) => p.replace(/front-\w+/, 'front'))
  })
  await page.goto(`${BASE}/`)
  await menu(page)
  await copied(page, 'whole')
  await served(page)
  check('it has the old version, kept as', [await version(page), await kept()], [named(OLD_DIST, 'index'), ['/index.html']])
  site.live = DIST
  await page.reload()
  await page.waitForFunction((now) => document.querySelector('script[type=module]')?.src.endsWith(now) && document.querySelector('[data-role="start-menu"]'), NEW, { timeout: 60000 })
  check('it gets the new one by itself, kept as', [await copied(page, 'whole'), await kept()], ['whole', ['/assets/front.html']])
  await served(page)
  await ctx.setOffline(true)
  await page.reload()
  await menu(page)
  check('and that opens with no signal', await version(page), NEW)
  check('nobody saw a card', (await told()).filter((w) => /could not/.test(w)), [])
})

await scene('a broken copy from an earlier version', { live: DIST, workers: true }, async ({ page, ctx, shot, told }) => {
  await page.goto(`${BASE}/`)
  await menu(page)
  await copied(page, 'whole')
  await served(page)
  await page.evaluate(async (gone) => {
    for (const key of await caches.keys()) {
      const cache = await caches.open(key)
      for (const r of await cache.keys())
        if (/^\/(index|assets\/front-\w+)\.html$/.test(new URL(r.url).pathname)) {
          const page = await (await cache.match(r)).text()
          await cache.put(r, new Response(page.replace(/index-[\w-]+\.js/g, gone), { headers: { 'content-type': 'text/html' } }))
        }
    }
  }, named(OLD_DIST, 'index'))
  check('its front page names what is not in it', await copied(page, 'broken'), 'broken')
  await page.reload()
  await menu(page)
  check('the next one opens all the same, and nobody sees a card', (await told()).filter((w) => /could not/.test(w)), [])
  check('and leaves', await copied(page, 'whole'), 'whole')
  await served(page)
  await ctx.setOffline(true)
  await page.reload()
  await menu(page)
  check('so it opens with no signal', await version(page), NEW)
  await shot('no-signal')
})

// Four thousand pictures of one cat, and then there is a new version.
await scene('no room left on the phone', { live: DIST, workers: true }, async ({ page, ctx, shot }) => {
  await page.goto(`${BASE}/`)
  await menu(page)
  await copied(page, 'whole')
  await served(page)
  const cdp = await ctx.newCDPSession(page)
  const { usage } = await cdp.send('Storage.getUsageAndQuota', { origin: BASE })
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: BASE, quotaSize: Math.round(usage + 1e6) })
  Object.assign(site, { live: OLD_DIST, says: '999999' }) // for once the other one is the newer
  const refresh = async (until) => {
    await page.getByText('Solo run', { exact: false }).first().click()
    await run(page)
    await page.waitForFunction(() => window.world?.tick > 30, null, { timeout: 60000 })
    await page.click('[data-role="pause-button"]')
    const from = Date.now()
    await page.click('[data-role="pause-refresh"]')
    await page.waitForFunction((until) => document.querySelector('[data-role="refresh-status"]')?.textContent.startsWith(until), until, { timeout: 30000 })
    return Date.now() - from
  }
  const ms = await refresh('No room')
  check('Refresh says why it stays on this one', await page.textContent('[data-role="refresh-status"]'), 'No room on this phone. Free some and try again')
  check('and not after half a minute', ms, (ms) => ms < 12000)
  check('in the room its line has', await page.evaluate(() => {
    const line = document.querySelector('[data-role="refresh-status"]').getBoundingClientRect()
    return line.left >= 0 && line.right <= innerWidth && line.bottom <= innerHeight && line.height < 40
  }), true)
  await shot('says-so')
  await page.waitForEvent('load', { timeout: 30000 })
  await menu(page)
  check('the version it has goes on, whole', [await version(page), await copied(page, 'whole')], [NEW, 'whole'])
  check('nothing of the try is left', await page.evaluate(async () => (await caches.keys()).filter((k) => !k.includes('precache'))), [])
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: BASE })
  await page.reload()
  await page.waitForFunction((now) => document.querySelector('script[type=module]')?.src.endsWith(now) && document.querySelector('[data-role="start-menu"]'), named(OLD_DIST, 'index'), { timeout: 60000 })
  check('the cat goes, and the new one comes by itself', await copied(page, 'whole'), 'whole')
})

// Somebody shares a moment, and the one who gets the link opens it just then.
let moment
await scene('a shared link', { live: DIST }, async ({ page, told }) => {
  await page.route((u) => u.pathname === '/state', (r) => {
    moment = JSON.parse(gunzipSync(r.request().postDataBuffer()))
    return r.fulfill({ json: { id: 'x', url: 'x' } })
  })
  await page.goto(`${BASE}/?mode=solo&seed=7&draft=off&debug`)
  await page.waitForFunction(() => window.world?.tick > 90, null, { timeout: 60000 })
  await page.evaluate(() => sporefallShare('Odile was here'))
  await page.route((u) => u.pathname.startsWith('/state/'), (r) => r.fulfill({ json: moment }))
  stand({ deployAt: `/${named(OLD_DIST, 'stateReplay')}` })
  await page.evaluate(() => void (window.name = 'page'))
  await page.goto(`${BASE}/?state=abc123&debug`)
  await page.waitForFunction(() => window.__stateReplay?.ok !== undefined, null, { timeout: 60000 })
  check('it plays on the new version', [await version(page), await page.evaluate(() => window.__stateReplay.ok)], [NEW, true])
  check('after two pages', site.pages, 2)
  check('nobody was told', await told(), [])
  check('the address still names it', await page.evaluate(() => location.search), '?state=abc123&debug')
})

await scene('gone in the new version too', { deployAt: '/browserAll', never: ['browserAll'] }, async ({ page, shot, told }) => {
  await page.goto(`${BASE}/?mode=solo&seed=7&draft=off`)
  await card(page)
  check('the card says so', (await told()).filter((w) => /could not/.test(w)).length, 1)
  await page.waitForTimeout(8000)
  check('five tries, and then it waits', site.pages, 6)
  await shot('card')
  await page.click('[data-role="boot-retry"]')
  await page.waitForFunction(() => window.name.split('|').filter((w) => w === 'page').length === 7, null, { timeout: 30000 })
  await card(page)
  await page.waitForTimeout(3000)
  check('a thumb is one more, no more', site.pages, 7)
  site.never = []
  await page.click('[data-role="boot-retry"]')
  await run(page)
  check('mended, and a thumb: it runs', site.pages, 8)
  check('and it may try by itself again', await page.evaluate(() => history.state?.bootAnew ?? null), null)
})

for (const never of [[], ['browserAll']]) {
  await scene(`no storage, ${never.length ? 'and gone for good' : 'the deploy lands'}`, { deployAt: `/${named(OLD_DIST, 'browserAll')}`, never }, async ({ page, ctx }) => {
    await ctx.addInitScript(() => {
      for (const which of ['localStorage', 'sessionStorage']) Object.defineProperty(window, which, { get() { throw new DOMException('Access is denied', 'SecurityError') } })
    })
    await page.goto(`${BASE}/`)
    await (never.length ? card : menu)(page)
    await page.waitForTimeout(4000)
    check(never.length ? 'five tries and no more' : 'two pages', site.pages, never.length ? 6 : 2)
  })
}

await scene('the line is cut', { live: DIST, never: ['browserAll'] }, async ({ page, told }) => {
  await page.route((u) => u.pathname === '/ota/check', (r) => r.abort())
  await page.goto(`${BASE}/`)
  await card(page)
  await page.waitForTimeout(3000)
  check('no try', site.pages, 1)
  check('and it says why', await told(), (t) => t.length === 1 && t[0].startsWith('The game could not start.'))
})

await scene('a fault of the game itself', { live: DIST }, async ({ page, told }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => { throw new Error('No paint left') }
  })
  await page.goto(`${BASE}/`)
  await card(page)
  await page.waitForTimeout(3000)
  check('no try', site.pages, 1)
  check('and it says why', await told(), (t) => t.length === 1 && t[0].startsWith('The game could not start.'))
})

await scene('an hour at the menu, then the deploy', {}, async ({ page, shot, told }) => {
  await page.goto(`${BASE}/`)
  await menu(page)
  site.live = DIST
  await page.waitForTimeout(700)
  await page.getByText('Solo run', { exact: false }).first().click()
  await run(page)
  check('the old version runs on, whole', await version(page), named(OLD_DIST, 'index'))
  check('on the page they opened', site.pages, 1)
  check('nobody was told', await told(), [])
  await shot('run')
})

await browser.close()
server.close()
if (!played) throw new Error(`no scene is called "${process.env.ONLY}"`)
console.log(failures ? `[after-a-deploy] ${failures} failed` : '[after-a-deploy] all of them started')
process.exit(failures ? 1 : 0)
