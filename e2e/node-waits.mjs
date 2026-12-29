// Three cards on the glass, and a green thing behind them that would like to begin.
//
//   • down the real stairs to a floor with a Spore Node: while the cards are up its
//     clock says forty, second after second
//   • the card is taken: now it counts
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] node e2e/node-waits.mjs

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'node-waits')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
  if (!ok) failures++
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
for (const [width, height, touch] of [[1280, 720, false], [568, 320, true]]) {
  const name = `${width}x${height}`
  console.log(name)
  let page
  for (let seed = 1; ; seed++) {
    if (seed > 20) throw new Error('twenty stations and not one Spore Node')
    page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
    await page.goto(`${BASE}/?mode=solo&seed=${seed}&draft=off`, { waitUntil: 'commit' })
    await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 120000 })
    await page.evaluate(() => {
      world.floor = 5
      world.mission.exitUnlocked = true
      const me = world.entities.find((e) => e.playerCtl)
      for (const at of [me.pos, me.prevPos]) [at.x, at.y] = [world.level.exit.x + 0.5, world.level.exit.y + 0.5]
    })
    await page.waitForFunction(() => world.floor === 6, null, { timeout: 30000 })
    if (await page.evaluate(() => world.mission.template === 'contain')) break
    await page.close()
  }
  await page.evaluate(() => { for (const e of world.entities) if (e.ai) e.ai.dormant = true })
  /** `ticks` of the sim later, what the goal line says. */
  const later = async (ticks) => {
    const until = await page.evaluate((n) => world.tick + n, ticks)
    await page.waitForFunction((t) => world.tick >= t, until, { timeout: 120000 })
    return page.evaluate(() => ({ line: document.querySelector('[data-mission-chip]')?.textContent, cards: document.querySelectorAll('.draft-card').length }))
  }
  await page.waitForSelector('.draft-card')
  for (const n of [1, 2, 3]) {
    const now = await later(60)
    check(now.cards === 3 && / 40s\b/.test(now.line), `cards up ${n * 2} s: forty on the clock`, now)
  }
  await page.screenshot({ path: join(OUT, `${name}-cards-up.png`) })
  await page.evaluate(() => document.querySelector('.draft-card').click())
  await page.waitForFunction(() => !world.entities.find((e) => e.playerCtl).playerCtl.draft, null, { timeout: 20000 })
  const now = await later(95)
  const said = Number(/ (\d+)s\b/.exec(now.line)?.[1])
  check(said >= 34 && said <= 37, 'the card is taken: three seconds and a bit later it has counted them', now)
  await page.screenshot({ path: join(OUT, `${name}-taken.png`) })
  await page.close()
}
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all good')
process.exit(failures ? 1 : 0)
