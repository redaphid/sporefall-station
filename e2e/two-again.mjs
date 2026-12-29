// "Run it back?" Two controllers on one TV, a run that ends, and the next one: both land.
// Three times over; then the second controller is unplugged and comes back.
// Then the page is closed in the middle of it, and opened again: still two, not three.
// The rules are in app/hostSession.sofa.test.ts; here the card is pressed for real.
//
// Run: ./e2e/run-two-again.sh   (own port + own-server verification)
// Pictures and the film land in $E2E_OUT/two-again/.

import { chromium } from 'playwright'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { muxVideo, OUT as FILMS } from './lib.mjs'
import { PADS } from './pads.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4999'
const OUT = join(FILMS, 'two-again')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok' : 'FAIL'} — ${what}: ${JSON.stringify(got)}${ok ? '' : `, wanted ${JSON.stringify(want)}`}`)
  if (!ok) failures++
}

const viewport = { width: 1280, height: 720 }
const videoDir = join(OUT, 'video')
rmSync(videoDir, { recursive: true, force: true })
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const ctx = await browser.newContext({ viewport, recordVideo: { dir: videoDir, size: viewport } })
await ctx.addInitScript(PADS)
const page = await ctx.newPage()
const errs = []
page.on('pageerror', (e) => errs.push(String(e)))
const wait = (ms) => page.waitForTimeout(ms)
let n = 0
const shot = (label) => page.screenshot({ path: join(OUT, `${++n}-${label}.png`) })
const running = () => page.waitForFunction(() => window.world?.tick > 25, null, { timeout: 90000 })
const press = async (pad, button = 0) => {
  for (const on of [true, false]) {
    await page.evaluate(([pad, button, on]) => window.__pads[pad] && window.press(pad, button, on), [pad, button, on])
    await wait(200)
  }
}
/** Two controllers on the table, and somebody at each. */
const sitDown = async () => {
  await page.evaluate(() => window.plugIn(2))
  await wait(200)
  await press(0)
  await press(1)
  await wait(500)
}
const who = () => page.evaluate(() => world.entities.filter((e) => e.playerCtl && !e.dead).map((e) => e.playerCtl.playerId + 1))
/** Hands of cards are answered with the first card, as in any evening. */
const answer = async () => {
  for (let i = 0; i < 12 && (await page.evaluate(() => world.entities.some((e) => e.playerCtl?.draft))); i++) await Promise.all([press(0), wait(100).then(() => press(1))])
}
/** Player two holds the stick to the right, and then down. How far does that get them? */
const walk = async () => {
  const at = () => page.evaluate(() => ({ ...world.entities.find((e) => e.playerCtl?.playerId === 1)?.pos }))
  const from = await at()
  for (const axes of [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 0, 0]]) {
    await page.evaluate((axes) => (window.__pads[1].axes = axes), axes)
    await wait(700)
  }
  const to = await at()
  return Math.hypot(to.x - from.x, to.y - from.y) > 0.5
}
const theEnd = () =>
  page.evaluate(() => {
    world.revivesLeft = 0
    for (const e of world.entities.filter((e) => e.playerCtl)) sporefall.verb(`kill ${e.id}`)
  })

// The menu's own Solo run, for only that is kept when the page closes.
await page.goto(`${BASE}/?debug&e2e=1`)
await page.getByRole('button', { name: 'Solo run' }).click()
await running()
await sitDown()
await answer()
check('two sit down', await who(), [1, 2])
await shot('two-of-them')

const again = async () => {
  await theEnd()
  await wait(1500)
  await page.getByRole('button', { name: 'Run it back' }).first().click()
  await wait(1500)
  await answer()
}
for (const nth of ['once', 'twice', 'three times']) {
  await again()
  check(`"Run it back" ${nth}: both land`, await who(), [1, 2])
  check('and player two walks', await walk(), true)
  await shot(`both-again-${nth.replace(' ', '-')}`)
}

// The second controller's battery goes, in the middle of it, and comes back.
const plug = (on) =>
  page.evaluate((on) => {
    window.__two ??= window.__pads[1]
    window.__pads = on ? [window.__pads[0], window.__two] : [window.__pads[0]]
  }, on)
await plug(false)
await wait(1000)
check('player two is unplugged: their body stays', await who(), [1, 2])
await plug(true)
await wait(300)
await press(1)
check('and plugged in again: the same one, not another', await who(), [1, 2])
check('and it walks', await walk(), true)
await plug(false)
await wait(300)
await again()
check('unplugged when the next run starts: player one alone', await who(), [1])
await plug(true)
await wait(300)
await press(1)
await wait(800)
await answer()
check('and back with one press', await who(), [1, 2])
check('and walks', await walk(), true)
await shot('plugged-in-again')

await theEnd()
await wait(1500)
await page.getByRole('button', { name: 'New Seed' }).first().click()
await wait(1500)
if ((await who()).length === 0 || (await page.evaluate(() => world.gameOver))) await page.getByRole('button', { name: /New Seed|sure/i }).first().click()
await wait(1500)
await answer()
check('"New Seed": both land there too', await who(), [1, 2])

const purse = await page.evaluate(() => {
  const two = world.entities.find((e) => e.playerCtl?.playerId === 1)
  return two && (two.playerCtl.cash = 77)
})
await wait(2500)
await page.reload()
await page.getByRole('button', { name: /^Back to your run/ }).click()
await running()
await sitDown()
await answer()
check('the page closed and opened: still two, not three', await who(), [1, 2])
check('and player two has their things', await page.evaluate(() => world.entities.filter((e) => e.playerCtl?.playerId === 1).map((e) => e.playerCtl.cash)), [purse])
check('and walks', await walk(), true)
await shot('after-the-break')
check('no page errors', errs, [])
await page.close()
await ctx.close()
muxVideo(join('two-again', 'two-again'), videoDir)
await browser.close()
console.log(failures ? `\n${failures} FAILED` : '\nall ok')
process.exit(failures ? 1 : 0)
