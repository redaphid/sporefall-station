// "P1 and P2 are choosing cards," says a line over their heads, and Cleo, who has just
// come aboard with the smallest phone of the three, cannot find the ring that says WALK.
// It was under the line.
//
//   • station 6, second floor: Odile and Bram choose their cards, Cleo joins
//   • on five sizes of glass the line stands inside it, over nothing the HUD has put
//     there and not over the way to the lift
//
//   E2E_CHROMIUM=... [BASE_URL=https://.../betas/<name>] node e2e/beside-them.mjs

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const BASE = process.env.BASE_URL ?? 'http://localhost:4992'
const OUT = join(process.env.E2E_OUT ?? 'e2e/output', 'beside-them')
mkdirSync(OUT, { recursive: true })
let failed = 0
const check = (ok, what, got) => {
  if (!ok) failed++
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${got === undefined ? '' : `: ${JSON.stringify(got)}`}`)
}
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME })
const context = await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
const errors = []
const come = async (name, mode) => {
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`${BASE}/?transport=tabs&room=seedstore&seed=6&mode=${mode}&name=${name}&debug&e2e=1&draft=off`)
  return page
}
const up = (page) => page.waitForFunction(() => window.world?.tick > 20 && world.entities.some((e) => e.playerCtl), null, { timeout: 90000 })
const [odile, bram] = [await come('Odile', 'host'), await come('Bram', 'join')]
await odile.waitForFunction(() => document.querySelectorAll('#players > div').length >= 2, null, { timeout: 60000 })
await odile.getByRole('button', { name: /start game/i }).tap()
await Promise.all([up(odile), up(bram)])
const quiet = () => odile.evaluate(() => {
  for (const e of world.entities) if (e.ai) e.dead = true
})
await quiet()
await odile.evaluate(() => {
  Object.assign(world.mission, { complete: true, exitUnlocked: true, lockdownTick: -1e6 })
  for (const e of world.entities) if (e.playerCtl) for (const q of [e.pos, e.prevPos]) if (q) Object.assign(q, { x: world.level.exit.x + 0.5, y: world.level.exit.y + 0.5 })
})
await odile.waitForFunction(() => world.floor === 2, null, { timeout: 20000 })
await quiet()
for (const page of [odile, bram]) await page.locator('.draft-card').first().waitFor({ timeout: 20000 })
const cleo = await come('Cleo', 'join')
await up(cleo)

/** What the line lies over, once whatever makes way has made way. */
const under = () => cleo.evaluate(() => {
  const tag = document.querySelector('[data-role="choosing-tag"]')
  if (tag.style.opacity !== '1') return ['there is no line']
  const t = tag.getBoundingClientRect()
  const bad = t.left < 0 || t.top < 0 || t.right > innerWidth || t.bottom > innerHeight ? ['the edge of the glass'] : []
  for (const el of document.querySelectorAll('[data-hud-box], [data-mission-marker="edge"]')) {
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height || getComputedStyle(el).opacity === '0') continue
    if (t.left < r.right && t.right > r.left && t.top < r.bottom && t.bottom > r.top) bad.push(el.dataset.role ?? (el.dataset.hudBox || el.textContent.slice(0, 24)))
  }
  return bad
})
for (const [width, height] of [[568, 320], [667, 375], [740, 360], [852, 393], [390, 844]]) {
  await cleo.setViewportSize({ width, height })
  let over = []
  for (let look = 0; look < 8; look++) {
    await cleo.waitForTimeout(500)
    over = await under()
    if (look > 0 && over.length === 0) break
  }
  await cleo.screenshot({ path: join(OUT, `${width}x${height}.png`) })
  const text = await cleo.evaluate(() => document.querySelector('[data-role="choosing-tag"]').textContent)
  check(over.length === 0 && text === 'P1 and P2 are choosing cards', `${width}x${height}: "${text}" covers nothing`, over)
}
const rings = await cleo.evaluate(() => [...document.querySelectorAll('[data-hud-box^="first-"]')].filter((e) => e.getBoundingClientRect().width).length)
check(rings === 2, 'and both rings for the thumbs are there to be covered', rings)
check(errors.length === 0, 'no page errors', errors)
await browser.close()
console.log(failed ? `\n${failed} FAILED` : '\nall pass')
process.exit(failed ? 1 : 0)
