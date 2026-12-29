// The caretaker comes by with his list. Locker nine: "Somebody still using this?" There is
// a run in it, on floor two. "Leave it", says the game, once, and he nods, or he does not.
//
// A real page, and in the browser's place somebody who counts how often it is asked to
// keep our things (`navigator.storage.persist`):
//
//   • not at the menu, not on floor 1; once, up the first stairs, and never again that day
//   • the next day, the run found where it was left: once
//   • a yes of yesterday: not asked any more
//   • a browser that would put a question to the player: never
//   • a link's own run is kept nowhere: never
//   • a no, a fault, or a browser that knows nothing of it: the game goes on, and says nothing
//
//   node e2e/asks-to-stay.mjs     (BASE_URL: a served dist/; E2E_CHROMIUM or PW_CHROME; ONLY)

import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'

const BASE = (process.env.BASE_URL ?? 'http://localhost:4173').replace(/\/$/, '')

let failed = 0
let played = 0
const check = (what, got, want) => {
  const good = JSON.stringify(got) === JSON.stringify(want)
  if (!good) failed++
  console.log(`  ${good ? 'ok  ' : 'FAIL'} ${what}${good ? '' : ` (${JSON.stringify(got)}, wanted ${JSON.stringify(want)})`}`)
}
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })

/** `vendor`: what the browser calls its maker. `answer`: yes, no, throws, or nobody there. */
const phone = async (how, body) => {
  if (process.env.ONLY && !how.name.includes(process.env.ONLY)) return
  played++
  console.log(how.name)
  const ctx = await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' })
  await ctx.addInitScript(({ vendor = 'Google Inc.', answer = 'no' }) => {
    window.asked = 0
    Object.defineProperty(navigator, 'vendor', { get: () => vendor })
    const storage = {
      persisted: async () => localStorage.getItem('they-said-yes') !== null,
      persist: async () => {
        window.asked++
        if (answer === 'throws') throw new TypeError('not here')
        if (answer === 'yes') localStorage.setItem('they-said-yes', '')
        return answer === 'yes'
      },
    }
    Object.defineProperty(navigator, 'storage', { get: () => (answer === 'nobody' ? undefined : storage) })
  }, how)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => /addEventListener/.test(String(e)) || check('no page errors', String(e), ''))
  await body(page)
  await ctx.close()
}
const asked = (page) => page.evaluate(() => window.asked)
const open = async (page, query = 'mode=solo&draft=off&e2e=1') => {
  await page.goto(`${BASE}/?${query}`)
  await page.waitForFunction(() => window.world?.tick > 60, null, { timeout: 60000 })
}
/** Up the stairs, with nobody left to follow. */
const stairs = async (page) => {
  const next = await page.evaluate(() => {
    const { mission, level, floor } = world
    Object.assign(mission, { complete: true, exitUnlocked: true, lockdownTick: -1e6 })
    for (const e of world.entities) if (e.ai) e.dead = true
    const { pos, prevPos } = world.entities.find((e) => e.playerCtl)
    for (const p of [pos, prevPos]) Object.assign(p, { x: level.exit.x + 0.5, y: level.exit.y + 0.5 })
    return floor + 1
  })
  await page.waitForFunction((n) => world.floor === n, next, { timeout: 20000 })
  await page.evaluate(() => {
    for (const e of world.entities) if (e.ai) e.dead = true
    window.from = world.tick
  })
  await page.waitForFunction(() => world.tick > window.from + 60, null, { timeout: 20000 })
}

await phone({ name: 'an evening, and the next day' }, async (page) => {
  await page.goto(`${BASE}/`)
  await page.waitForSelector('[data-role="start-menu"]', { timeout: 60000 })
  await sleep(500)
  check('not at the menu', await asked(page), 0)
  await open(page)
  await page.waitForFunction(() => window.world.tick > 150, null, { timeout: 30000 })
  check('not on floor 1', await asked(page), 0)
  await stairs(page)
  check('once, up the first stairs', await asked(page), 1)
  await stairs(page)
  check('and not again on floor 3', await asked(page), 1)
  await open(page)
  check('the next day, on floor 3 where they left it: once', [await page.evaluate(() => world.floor), await asked(page)], [3, 1])
})

await phone({ name: 'they said yes', answer: 'yes' }, async (page) => {
  await open(page)
  await stairs(page)
  check('asked once', await asked(page), 1)
  await open(page)
  check('and not the next day', [await page.evaluate(() => world.floor), await asked(page)], [2, 0])
})

await phone({ name: 'a browser that would ask the player', vendor: '' }, async (page) => {
  await open(page)
  await stairs(page)
  check('is not asked', await asked(page), 0)
})

await phone({ name: 'a run that a link names' }, async (page) => {
  await open(page, 'mode=solo&draft=off&e2e=1&seed=7')
  await stairs(page)
  check('is kept nowhere, and nobody is asked', await asked(page), 0)
})

for (const answer of ['throws', 'nobody'])
  await phone({ name: `an answer nobody can use: ${answer}`, answer }, async (page) => {
    await open(page)
    await stairs(page)
    await stairs(page)
    check('the game goes on', await page.evaluate(() => world.floor), 3)
  })

await browser.close()
if (!played) throw new Error(`no scene is called "${process.env.ONLY}"`)
console.log(failed ? `[asks-to-stay] ${failed} failed` : '[asks-to-stay] nobody noticed a thing')
process.exit(failed ? 1 : 0)
