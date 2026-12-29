// Noor stopped the station with somebody one foot in the doorway. The foot went in and out,
// in and out, for as long as it took to butter the bread.
//
// Pauses the real page while somebody walks, takes the cards off the glass and compares the
// pictures behind them, pixel by pixel.
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [OUT_DIR=...] node e2e/stands-still.mjs

import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const BASE = (process.env.BASE_URL ?? 'http://localhost:4173').replace(/\/$/, '')
const OUT = process.env.OUT_DIR ?? 'e2e/output/stands-still'
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got = '') => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}`)
  if (!ok) failures++
}
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME })
const page = await (await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true })).newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.goto(`${BASE}/?seed=3`)
const button = (words) => page.locator('button').filter({ hasText: words }).filter({ visible: true }).first()
await button('Solo run').waitFor({ timeout: 60000 })
await button('Solo run').tap()
await page.waitForFunction(() => window.world?.tick > 20, null, { timeout: 60000 })
await page.addStyleTag({ content: '.bare #ui, .bare #ui * { visibility: hidden !important }' })

const shots = async (name, n) => {
  await page.evaluate(() => document.documentElement.classList.add('bare'))
  const taken = []
  for (let i = 0; i < n; i++) {
    taken.push(await page.screenshot())
    await sleep(170 + i * 37) // never the same way into a tick twice
  }
  await page.evaluate(() => document.documentElement.classList.remove('bare'))
  taken.forEach((png, i) => writeFileSync(`${OUT}/${name}-${i}.png`, png))
  return new Set(taken.map((png) => png.toString('base64'))).size
}

for (const round of [1, 2, 3]) {
  // Somebody in sight walks, and in the middle of a step the page is paused.
  const walks = await page.evaluate(
    () =>
      new Promise((done) => {
        const me = world.entities.find((e) => e.playerCtl)
        delete me.playerCtl.draft
        me.health.hp = me.health.max = 9999
        const other = world.entities.find((e) => e.ai && !e.dead)
        for (const e of world.entities) if (e.ai && e !== other) e.dead = true
        Object.assign(other.pos, { x: me.pos.x + 5, y: me.pos.y })
        Object.assign(other.health, { hp: 9999, max: 9999 })
        const look = () => {
          const step = Math.hypot(other.pos.x - other.prevPos.x, other.pos.y - other.prevPos.y)
          if (step < 0.03 || step > 0.5 || Math.hypot(other.pos.x - me.pos.x, other.pos.y - me.pos.y) > 7) return requestAnimationFrame(look)
          document.querySelector('[data-role=pause-button]').click()
          done({ who: other.archetype, step: +(step * 32).toFixed(2) })
        }
        setTimeout(look, 600)
      }),
  )
  await page.locator('[data-role=pause-menu]').waitFor()
  await sleep(2500) // the last sparks fall
  const seen = await shots(`round-${round}`, 8)
  check(seen === 1, `paused in the middle of a step, eight looks see one picture`, { ...walks, seen })
  const tick = await page.evaluate(() => world.tick)
  await button('Resume').tap()
  await page.waitForFunction((t) => world.tick > t + 10, tick, { timeout: 20000 })
  check(true, 'and it goes on')
}
check(!errors.length, 'no page errors', errors)
await browser.close()
console.log(`[stands-still] ${failures ? `${failures} failed` : 'the foot stayed in the doorway'}`)
process.exit(failures ? 1 : 0)
