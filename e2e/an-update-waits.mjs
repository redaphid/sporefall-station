// The station gets its supplies at night, through the back, and nobody is to notice.
//
// Bram opens the game an hour after a new build has gone out. It plays the old one and
// fetches the new one in the background, as it should. On the first floor a brute lays
// him out. He has half a minute to lie there and look at the ceiling: the page goes
// white, and there is the start menu. "It crashed," says Bram. "It always does that when
// I die."
//
//   • with a new build waiting: down, dead for good, and on the last screen, the page
//     stays where it is
//   • Run it back is the next run, on the same page
//   • Run it back brings it, from any floor, and so do the stairs: they land in the run,
//     which stands still and says why, and not on the start menu
//   • Main menu brings it too
//
// A server of its own hands out one dist, and from a flag on the same again as a newer
// one, with a real service worker in between. Needs a built dist/.
//
//   E2E_CHROMIUM=... [NO_FAIL=1 to film an old build] [DIST=dist] node e2e/an-update-waits.mjs

import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'

const DIST = process.env.DIST ?? 'dist'
const OUT = process.env.E2E_OUT ?? 'e2e/output'
mkdirSync(OUT, { recursive: true })
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' }
let fresh = false
const server = createServer((req, res) => {
  const path = normalize(new URL(req.url, 'http://x').pathname)
  const send = (type, body) => (res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }), res.end(body))
  if (path === '/ota/check') return send('application/json', JSON.stringify({ current: { version: fresh ? '999999' : '1' } }))
  if (path === '/sw.js') return send('text/javascript', readFileSync(join(DIST, 'sw.js'), 'utf8') + (fresh ? '\n// the night delivery\n' : ''))
  const file = join(DIST, path === '/' ? 'index.html' : path)
  if (!existsSync(file) || !statSync(file).isFile()) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
  createReadStream(file).pipe(res)
})
await new Promise((up) => server.listen(0, '127.0.0.1', up))
const BASE = `http://127.0.0.1:${server.address().port}`

let failed = 0
const check = (ok, what, got = '') => {
  if (!ok) failed++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok || !got ? '' : ` (${got})`}`)
}
const browser = await chromium.launch({ headless: true, executablePath: process.env.PW_CHROME || process.env.E2E_CHROMIUM || undefined })

const toTheStairs = (page) =>
  page.evaluate(() => {
    Object.assign(world.mission, { complete: true, exitUnlocked: true, lockdownTick: -1e6 })
    const me = world.entities.find((e) => e.playerCtl)
    for (const at of [me.pos, me.prevPos]) Object.assign(at, { x: world.level.exit.x + 0.5, y: world.level.exit.y + 0.5 })
  })

/** Somebody's own run on the old build, with the new one downloaded and waiting. */
const table = async (deeper = false) => {
  fresh = false
  const ctx = await browser.newContext({ viewport: { width: 852, height: 393 }, hasTouch: true, isMobile: true })
  const page = await ctx.newPage()
  page.loads = 0
  page.on('load', () => page.loads++)
  await page.goto(`${BASE}/`)
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload() // now the worker has the page
  await page.getByRole('button', { name: /Solo run/ }).waitFor()
  if (await page.getByText('Sporefall Station dev').count()) throw new Error(`${DIST} was built outside git and calls itself "dev": such a build takes no update`)
  await page.getByRole('button', { name: /Solo run/ }).tap()
  await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 60_000 })
  const quiet = () =>
    page.evaluate(() => {
      for (const e of world.entities) {
        if (e.ai) e.dead = true
        if (e.playerCtl) delete e.playerCtl.draft
      }
    })
  await quiet()
  if (deeper) {
    await toTheStairs(page)
    await page.waitForFunction(() => world.floor === 2, null, { timeout: 30_000 })
    await sleep(500)
    await quiet()
  }
  // Two seconds of pictures after a change of floor the new build may still come in. Count
  // them: a slow machine draws them slowly.
  await page.evaluate(() => new Promise((done) => {
    let left = 150
    const next = () => (left-- > 0 ? requestAnimationFrame(next) : done())
    next()
  }))
  fresh = true
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting, null, { timeout: 60_000 })
  await sleep(1500)
  page.was = page.loads
  await page.evaluate(() => void (window.stayed = true))
  return page
}
const stays = async (page, ms) => {
  await sleep(ms)
  return page.loads === page.was && (await page.evaluate(() => window.stayed === true).catch(() => false))
}
const goes = async (page) => {
  for (let i = 0; i < 100; i++, await sleep(200)) if (page.loads > page.was) return true
  return false
}
const fall = (page, forGood) =>
  page.evaluate((forGood) => {
    const me = world.entities.find((e) => e.playerCtl)
    if (forGood) world.revivesLeft = 0
    me.playerCtl.downed = { bleedTicks: 890, reviveProgress: 0 }
    me.health.hp = 0
    if (forGood) me.dead = true
  }, forGood)

/** The page has come back by itself: it is the run, and it waits for them. (The night
 * delivery has the number of the build before it, so the card does not speak of an update;
 * back-to-your-run.mjs has one where it does.) */
const inTheRun = async (page, floor) => {
  const says = await page.locator('.sf-pause').filter({ hasText: 'Back in your run' }).waitFor({ timeout: 60_000 }).then(() => true, () => false)
  const run = says && (await page.evaluate(() => ({ floor: world.floor, over: !!world.gameOver, up: world.entities.some((e) => e.playerCtl && !e.dead && !e.playerCtl.downed), tick: world.tick })))
  check(says && run.floor === floor && !run.over && run.up, `and they are in their run, on floor ${floor}`, JSON.stringify(run))
  await page.screenshot({ path: `${OUT}/updated-floor-${floor}.png` })
  await sleep(1000)
  check((await page.evaluate(() => world.tick)) === run.tick, 'which stands still')
}

const cases = {
  async 'in the middle of a floor'() {
    const page = await table()
    check(await stays(page, 3000), 'a build that waits does not take the page')
    await fall(page, false)
    check(await stays(page, 5000), 'nor when they fall, with their revive to come')
    await page.context().close()
  },
  async 'the last screen'() {
    const page = await table()
    await fall(page, true)
    check(await stays(page, 6000), 'the run is over: the last screen is theirs')
    await page.locator('#restart').tap()
    check(await goes(page), 'Run it back brings the new build')
    await inTheRun(page, 1)
    await page.context().close()
  },
  async 'out by the menu'() {
    const page = await table()
    await fall(page, true)
    await sleep(1500)
    const quit = page.locator('[data-role=gameover-main-menu]')
    for (let i = 0; i < 2; i++) await quit.tap().catch(() => {}), await sleep(500)
    // One load for the menu, and one for the new build.
    for (let i = 0; i < 100 && page.loads < page.was + 2; i++) await sleep(200)
    const menu = await page.getByRole('button', { name: /Solo run/ }).waitFor({ timeout: 30_000 }).then(() => true, () => false)
    check(page.loads === page.was + 2 && menu, 'Main menu: and there the new build comes in', page.loads - page.was)
    await page.context().close()
  },
  async 'fallen further down'() {
    const page = await table(true)
    await fall(page, true)
    check(await stays(page, 4000), 'on floor 2 too the last screen is theirs')
    await page.locator('#restart').tap()
    check(await goes(page), 'Run it back from there brings the new build')
    await inTheRun(page, 1)
    await page.context().close()
  },
  async 'the stairs'() {
    const page = await table()
    await toTheStairs(page)
    check(await goes(page), 'at the stairs the new build comes in')
    await inTheRun(page, 2)
    await page.context().close()
  },
}
for (const [name, play] of Object.entries(cases)) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) continue
  try {
    await play()
  } catch (e) {
    check(false, name, String(e).slice(0, 400))
  }
}
await browser.close()
server.close()
console.log(failed ? `${failed} failed` : 'all pass')
process.exit(failed && !process.env.NO_FAIL ? 1 : 0)
