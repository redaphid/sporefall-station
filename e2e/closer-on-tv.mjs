// "Which one is me?" asks the one on the left of the sofa, for the third Saturday.
//
//   • a television and a laptop start thirty tiles across, a phone where it always did
//   • who has chosen a zoom finds it as they left it, to the pixel
//   • the window grows while they play: the picture goes with it
//   • no player stands off the glass, or under the edge of a wide one
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] node e2e/closer-on-tv.mjs

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'closer-on-tv')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}`)
  if (!ok) failures++
}
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const tiles = (page) =>
  page.evaluate(() => {
    const [a, b] = [__project(0, 0), __project(1, 0)]
    const me = world.entities.find((e) => e.playerCtl)
    const at = __project(me.pos.x, me.pos.y)
    return { across: +(innerWidth / Math.abs(b.x - a.x)).toFixed(2), me: [at.x / innerWidth, at.y / innerHeight].map((v) => +v.toFixed(2)) }
  })
const scene = async (name, { width, height, touch = false, zoom, tiles: want }, more) => {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  console.log(name)
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 })
  if (zoom !== undefined) await ctx.addInitScript((z) => localStorage.setItem('sporefall.zoom', JSON.stringify({ v: 1, zoom: z })), zoom)
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?mode=solo&debug&e2e=1&draft=off&seed=22`)
  await page.waitForFunction(() => window.world?.tick > 25 && window.__project, null, { timeout: 90000 })
  await page.waitForTimeout(1200)
  const now = await tiles(page)
  check(Math.abs(now.across - want) < 0.3, `${want} tiles across`, now)
  check(now.me.every((v) => v > 0.05 && v < 0.95), 'they are in the picture', now.me)
  await page.screenshot({ path: join(OUT, `${name}.png`) })
  await more?.(page)
  check(errs.length === 0, 'no page errors', errs)
  await ctx.close()
}

await scene('tv', { width: 1920, height: 1080, tiles: 30 })
await scene('tv-before', { width: 1920, height: 1080, zoom: 1.0001, tiles: 60 })
await scene('laptop', { width: 1366, height: 768, tiles: 30 }, async (page) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.waitForTimeout(600)
  const now = await tiles(page)
  check(Math.abs(now.across - 30) < 0.3, 'on a larger window as many', now)
  await page.mouse.move(900, 500)
  await page.mouse.wheel(0, 300)
  await page.waitForTimeout(1200)
  const own = await tiles(page)
  await page.reload()
  await page.waitForFunction(() => window.world?.tick > 25 && window.__project, null, { timeout: 90000 })
  await page.waitForTimeout(800)
  const again = await tiles(page)
  check(own.across > 40 && Math.abs(again.across - own.across) < 0.2, 'the zoom they chose is there the next evening', [own.across, again.across])
})
await scene('chosen', { width: 1920, height: 1080, zoom: 1.5, tiles: 40 })
await scene('window', { width: 960, height: 540, tiles: 30 })
await scene('phone', { width: 852, height: 393, touch: true, tiles: 852 / 32 })
await scene('least', { width: 568, height: 320, touch: true, tiles: 568 / 32 })
await scene('tablet', { width: 1024, height: 768, touch: true, tiles: 32 })

await browser.close()
console.log(failures ? `${failures} failed` : 'all pass')
process.exit(failures ? 1 : 0)
