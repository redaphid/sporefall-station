// THE OFFLINE COPY: what one visit leaves behind, and whether the game lives on it.
// The service worker keeps the art as two packs (src/render/lightPack.ts), and none
// of the two thousand files. Here a real browser visits once, and then the line is cut.
//
//   • one visit: a few dozen things kept, and the worker asked for no art file
//   • no network: menu, a run, a later floor, the plain theme, the join screen, a
//     test scenario, the scene gallery; and nothing they ask for is missing
//   • a pack gone bad in the copy: mended when there is a network, played with when not
//   • a player who still has the big copy: goes over to the small one between two
//     games, never in one, and the old files are thrown out
//
// Run: ./e2e/run-offline-copy.sh   (builds, then serves dist/ itself on its own port)
//   OLD_DIST=dir   go over from this real older build, not from a made-up one
// Pictures land in $E2E_OUT/offline-copy/.

import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { OUT as FILMS } from './lib.mjs'

const DIST = 'dist'
const PORT = Number(process.env.PORT ?? 4989)
const BASE = `http://localhost:${PORT}`
const OUT = join(FILMS, 'offline-copy')
mkdirSync(OUT, { recursive: true })
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json' }

let failures = 0
const check = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok' : 'FAIL'} — ${what}${ok ? '' : `: got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`}`)
  if (!ok) failures++
}

/** The worker as it was before: the same one, and every art file on its list. */
const bigWorker = () => {
  const files = ['swampspace', 'swampspace-hires'].flatMap((id) =>
    readdirSync(join(DIST, 'themes', id), { recursive: true }).filter((f) => f.endsWith('.png')).map((f) => `themes/${id}/${f}`),
  )
  const list = files.map((url) => `{url:"${url}",revision:"before"}`).join(',')
  return readFileSync(join(DIST, 'sw.js'), 'utf8').replace('{url:"', () => `${list},{url:"`)
}
/** Which build the site serves, and whether anybody can reach it. */
let old = false
let cut = false
let asked = []
const server = createServer((req, res) => {
  const { pathname, search } = new URL(req.url, BASE)
  const path = decodeURIComponent(pathname)
  asked.push(path + search)
  if (cut) return req.socket.destroy()
  const root = old && process.env.OLD_DIST ? process.env.OLD_DIST : DIST
  let file = join(root, normalize(path))
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html')
  const body = old && !process.env.OLD_DIST && path === '/sw.js' ? Buffer.from(bigWorker()) : readFileSync(file)
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-length': body.length, 'cache-control': 'no-store' })
  res.end(body)
}).listen(PORT)

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const artFiles = () => new Set(asked.filter((p) => p.startsWith('/themes/') && p.endsWith('.png'))).size

/** A phone, and all that went wrong on it. */
const phone = async () => {
  const context = await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  const wrong = []
  page.on('pageerror', (e) => wrong.push(String(e)))
  // Asking whether there is a newer build is allowed to fail: that is how it goes offline.
  page.on('requestfailed', (r) => r.url().endsWith('/ota/check') || wrong.push(`missing: ${r.url()}`))
  page.on('console', (m) => /^\[(theme|art)/.test(m.text()) && wrong.push(m.text().slice(0, 120)))
  return { context, page, wrong }
}
const open = (page, path) => page.goto(BASE + path, { waitUntil: 'domcontentloaded' })
const inPlay = (page) => page.waitForFunction(() => window.world?.tick > 20, null, { timeout: 120_000, polling: 100 })
const atMenu = (page) => page.getByRole('button', { name: /solo run/i }).waitFor({ timeout: 60_000 })
/** Playwright cuts the page's line. The worker has its own, so the site goes too. */
const line = async (context, on) => {
  cut = !on
  await context.setOffline(!on)
}
/** What reached the site, but for the worker asking after itself. */
const heard = () => asked.filter((p) => p !== '/sw.js' && p !== '/ota/check')
const RUN = '/?mode=solo&seed=3&draft=off&debug'

/** Every kept thing: its path and its size. */
const kept = (page) =>
  page.evaluate(async () => {
    const all = []
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const req of await cache.keys()) all.push([new URL(req.url).pathname, (await (await cache.match(req)).arrayBuffer()).byteLength])
    }
    return all
  })
const megabytes = (all) => all.reduce((n, [, bytes]) => n + bytes, 0) / 1e6
/** Until the worker on duty is the one whose copy is `small` or not. */
const settled = async (page, small) => {
  for (let i = 0; i < 240; i++) {
    const done = await page
      .evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration()
        const names = await caches.keys()
        const name = names.find((n) => n.includes('precache'))
        return reg?.active?.state === 'activated' && !reg.waiting && !reg.installing && name ? (await (await caches.open(name)).keys()).length : 0
      })
      .catch(() => 0) // the page is just reloading
    if (done > 0 && done < 200 === small) return true
    await page.waitForTimeout(500)
  }
  return false
}

const { context, page, wrong } = await phone()
console.log('one visit')
{
  await open(page, '/')
  await atMenu(page)
  check('the copy is complete', await settled(page, true), true)
  const all = await kept(page)
  console.log(`  ${all.length} things, ${megabytes(all).toFixed(1)} MB`)
  check('small enough for a phone plan', all.length < 80 && megabytes(all) < 9, true)
  check('nobody asked for an art file', artFiles(), 0)
  check('nothing went wrong', wrong, [])
}

console.log('no network')
await line(context, false)
asked = []
const shot = (name) => page.screenshot({ path: join(OUT, `${name}.png`) })
const offline = async (what, go) => {
  wrong.length = 0
  await go()
  await page.waitForTimeout(500)
  await shot(what.replaceAll(' ', '-'))
  check(`${what}: nothing missing`, wrong, [])
}
await offline('menu into a run', async () => {
  await open(page, '/')
  await atMenu(page)
  await page.getByRole('button', { name: /solo run/i }).click()
  await inPlay(page)
})
for (const floor of [2, 3, 4, 5]) await offline(`floor ${floor}`, async () => (await open(page, `${RUN}&scenario=armed&floor=${floor}`), await inPlay(page)))
await offline('the plain theme', async () => (await open(page, `${RUN}&theme=swampspace`), await inPlay(page)))
await offline('a test scenario', async () => {
  await open(page, '/')
  await page.locator('[data-role="menu-test-scenarios"]').click()
  const play = page.locator('[data-role="test-scenarios"] [data-role="play"]').first()
  await play.waitFor()
  await page.waitForTimeout(500)
  await shot('the test scenarios')
  await play.click()
  await inPlay(page)
})
await offline('the scene gallery', async () => {
  await open(page, '/scenes.html')
  await page.waitForTimeout(3000)
})
await offline('the join screen', async () => {
  await open(page, '/?debug')
  await atMenu(page)
  await page.getByRole('button', { name: /Join/ }).first().click()
  await page.waitForTimeout(500)
})
check('and the server heard nothing', heard(), [])

console.log('a pack gone bad in the copy')
{
  /** `how` 'cut': half of it is gone. 'spots': one byte in every seventh picture. */
  const spoil = (how) =>
    page.evaluate(async (how) => {
      for (const name of await caches.keys()) {
        const cache = await caches.open(name)
        for (const req of await cache.keys()) {
          if (!/art-.*\.bin$/.test(new URL(req.url).pathname)) continue
          const b = new Uint8Array(await (await cache.match(req)).arrayBuffer())
          let at = 12 + new DataView(b.buffer).getUint32(8)
          JSON.parse(new TextDecoder().decode(b.subarray(12, at))).forEach(([, bytes], i) => {
            if (i % 7 === 0) b[at + (bytes >> 1)] ^= 0x55
            at += bytes
          })
          await cache.put(req, new Response(how === 'cut' ? b.slice(0, b.length / 2) : b, { headers: { 'content-type': 'application/octet-stream' } }))
        }
      }
    }, how)
  for (const how of ['cut', 'spots']) {
    await spoil(how)
    const from = Date.now()
    await open(page, RUN)
    await inPlay(page)
    console.log(`  ${how}, no network: in play after ${((Date.now() - from) / 1000).toFixed(1)} s, ${wrong.filter((w) => w.startsWith('missing')).length} pictures short`)
    await shot(`spoiled ${how}`)
    check('no page error', wrong.filter((w) => !w.startsWith('missing') && !w.startsWith('[theme]')), [])
    wrong.length = 0

    await line(context, true)
    asked = []
    await open(page, RUN)
    await inPlay(page)
    const files = artFiles()
    check(`${how}, with a network: the files fill in`, files > 50, true)
    await page.waitForTimeout(1500)
    check('and one new pack is fetched', asked.filter((p) => /art-.*\.bin/.test(p)).length, 1)
    await line(context, false)
    asked = []
    wrong.length = 0
    await open(page, RUN)
    await inPlay(page)
    check('the next visit, no network: whole again', [heard(), wrong], [[], []])
  }
}
await context.close()

console.log('from the big copy to the small one')
{
  old = true
  cut = false
  asked = []
  const { context, page, wrong } = await phone()
  await open(page, '/')
  await atMenu(page)
  check('the big copy is complete', await settled(page, false), true)
  const before = await kept(page)
  console.log(`  before: ${before.length} things, ${megabytes(before).toFixed(1)} MB`)

  // The new build is out. It downloads while a run is on, and waits for its end.
  old = false
  await open(page, RUN)
  await inPlay(page)
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting, null, { timeout: 60_000 })
  await page.evaluate(() => (window.__sameRun = true))
  await page.waitForTimeout(3000)
  check('the run goes on, on the build it began with', await page.evaluate(() => window.__sameRun && !window.world.gameOver), true)
  check('nothing went wrong', wrong, [])

  await open(page, '/')
  check('at the menu it goes over', await settled(page, true), true)
  await atMenu(page)
  const after = await kept(page)
  console.log(`  after: ${after.length} things, ${megabytes(after).toFixed(1)} MB`)
  check('the old files are gone', after.filter(([p]) => p.endsWith('.png') && p.startsWith('/themes/')), [])
  wrong.length = 0
  asked = []
  await line(context, false)
  await open(page, RUN)
  await inPlay(page)
  await page.screenshot({ path: join(OUT, 'after-the-swap.png') })
  check('and the game plays with no network', [heard(), wrong], [[], []])
  await context.close()
}

await browser.close()
server.close()
server.closeAllConnections()
console.log(failures ? `${failures} FAILED` : 'offline copy: all ok')
process.exit(failures ? 1 : 0)
