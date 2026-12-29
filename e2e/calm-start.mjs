// The first deck, the card is taken, and the hand is off again for a glass of water.
// One of theirs stands five steps away and is not interested. Then somebody takes a step.
//
//   • card taken by mouse, by Space and by thumb: ten seconds later nobody hunts, and
//     not a scratch
//   • one real step (a key, a finger on the stick): now they do
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] node e2e/calm-start.mjs

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'calm-start')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
  if (!ok) failures++
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const DESK = { viewport: { width: 1280, height: 720 } }
const PHONE = { viewport: { width: 568, height: 320 }, hasTouch: true, isMobile: true }
for (const [name, opts, take] of [
  ['mouse', DESK, (page) => page.locator('.draft-card').nth(2).click()],
  ['space', DESK, (page) => page.keyboard.press('Space', { delay: 120 })],
  ['thumb', PHONE, (page) => page.locator('.draft-card').nth(1).tap()],
]) {
  console.log(name)
  const page = await browser.newPage(opts)
  await page.goto(`${BASE}/?mode=solo&seed=7`, { waitUntil: 'commit' })
  await page.waitForSelector('.draft-card', { timeout: 120000 })
  const later = async (ticks) => {
    const until = await page.evaluate((n) => world.tick + n, ticks)
    await page.waitForFunction((t) => world.tick >= t, until, { timeout: 180000 })
    return page.evaluate(() => {
      const me = world.entities.find((e) => e.playerCtl)
      const foe = world.byId.get(window.foe)
      return { hp: me.health.hp, hunted: foe?.ai.targetId === me.id, calm: !!world.calm, cards: !!me.playerCtl.draft }
    })
  }
  await later(45)
  await take(page)
  // One of theirs, in plain sight, facing us. Nobody else, who might get there first.
  await page.evaluate(() => {
    const me = world.entities.find((e) => e.playerCtl)
    const foe = world.entities.find((e) => ['acolyte', 'mutant', 'warden', 'brute'].includes(e.archetype))
    for (const e of world.entities) if (e.ai && e !== foe) e.dead = true
    const clear = (x, y) => {
      if (x < 1 || y < 1 || x > world.level.w - 1 || y > world.level.h - 1) return false
      for (let i = 0; i <= 10; i++) {
        const t = world.level.tiles[Math.floor(me.pos.y + ((y - me.pos.y) * i) / 10) * world.level.w + Math.floor(me.pos.x + ((x - me.pos.x) * i) / 10)]
        if (t !== world.level.tiles[Math.floor(me.pos.y) * world.level.w + Math.floor(me.pos.x)]) return false
      }
      return true
    }
    const spots = [4.5, 4, 3.5, 3, 2.5].flatMap((r) => [...Array(16).keys()].map((k) => [me.pos.x + r * Math.cos((k * Math.PI) / 8), me.pos.y + r * Math.sin((k * Math.PI) / 8)]))
    const [x, y] = spots.find(([x, y]) => clear(x, y))
    foe.pos.x = foe.prevPos.x = x
    foe.pos.y = foe.prevPos.y = y
    foe.facing = Math.atan2(me.pos.y - y, me.pos.x - x)
    foe.speed = 0
    me.health.iframes = 0
    window.foe = foe.id
  })
  const full = (await later(1)).hp
  const now = await later(300)
  check(!now.cards && now.calm && !now.hunted && now.hp === full, 'ten seconds of nothing: not hunted, not a scratch', now)
  await page.screenshot({ path: join(OUT, `${name}-calm.png`) })
  if (name === 'thumb') {
    // The left stick, a push to the side and back.
    const cdp = await page.context().newCDPSession(page)
    const at = (x, y) => [{ x, y, id: 1 }]
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(85, 250) })
    for (const x of [95, 110, 125]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(x, 250) })
    await later(3)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } else await page.keyboard.press('KeyD', { delay: 120 })
  const then = await later(45)
  check(!then.calm && then.hunted, 'one step: now they come', then)
  await page.screenshot({ path: join(OUT, `${name}-stepped.png`) })
  await page.close()
}
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all good')
process.exit(failures ? 1 : 0)
