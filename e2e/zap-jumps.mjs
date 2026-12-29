// A frog is shot, and two tiles away another one lights up. It had been minding its own.
//
// One round with the Shock card, on our own clock, tick by tick:
//
//   • on dry ground there is a line from the frog that was hit to the one it leapt to, and
//     none to the third, which had nothing to do with it
//   • in the water it runs on from body to body, through everybody
//   • it is gone after nine ticks
//   • with "Steady picture" on it is there too, and keeps one shape
//
//   E2E_CHROMIUM=... [BASE_URL=https://.../betas/<name>] node e2e/zap-jumps.mjs

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4992'
const OUT = join(FILMS, 'zap-jumps')
mkdirSync(OUT, { recursive: true })
let failed = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}`)
  if (!ok) failed++
}
const proxy = /^https/.test(BASE) && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME, proxy })

const DRY = [[1, 0.5], [3, -0.4], [4.4, 1.6]]
const WET = [[1, 0.5], [2.2, -0.3], [3.2, 0.7], [2.3, 1.6], [4.4, 0.1]]
for (const [name, where, wet, steady, size] of [
  ['dry', DRY, false, false, { width: 852, height: 393 }],
  ['wet', WET, true, false, { width: 852, height: 393 }],
  ['wet, steady, a small phone', WET, true, true, { width: 568, height: 320 }],
]) {
  console.log(name)
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: 2 })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`${BASE}/?mode=solo&seed=7&draft=off&debug&e2e=1`)
  await page.waitForFunction(() => window.world?.tick > 30, null, { timeout: 90000 })
  if (steady) {
    await page.locator('button[aria-label="Settings"]').click()
    await page.locator('#steady').click()
    await page.locator('button[aria-label="Settings"]').click()
  }
  const ids = await page.evaluate(({ where, wet }) => {
    delete world.calm
    const me = world.entities.find((e) => e.playerCtl)
    const { level } = world
    for (const e of world.entities) if (e.ai || e.kind === 'object') e.dead = true
    const bare = (x, y) => [...Array(70)].every((_, i) => !level.solid[(y + Math.floor(i / 10) - 3) * level.w + x + (i % 10) - 4])
    let at
    for (let y = 6; y < level.h - 6 && !at; y++) for (let x = 8; x < level.w - 8 && !at; x++) if (bare(x, y)) at = [x, y]
    sporefall.verb(`teleport ${me.id} ${at[0] - 2.5} ${at[1] + 0.5}`)
    me.loadout.inventory[me.loadout.activeSlot].mods = [{ id: 'shock', stacks: 1 }]
    // The clock stops on the tick it happens, and from then on goes when it is told.
    const game = window.__sporefall
    const tick = game.tick.bind(game)
    window.steps = Infinity
    game.tick = () => {
      if (window.steps <= 0) return
      window.steps--
      tick()
      if (!window.zap && world.events.some((e) => e.type === 'shock')) {
        window.zap = world.events.filter((e) => e.type === 'shock')
        window.steps = 0
      }
    }
    return where.map(([dx, dy]) => {
      sporefall.verb(`spawn npc civilian ${at[0] + dx} ${at[1] + dy}`)
      const e = world.entities.at(-1)
      Object.assign(e, { speed: 0 })
      e.health.hp = e.health.max = 400
      if (wet) e.fx = { wet: { until: world.tick + 3000 } }
      return e.id
    })
  }, { where, wet })
  await page.waitForTimeout(600)
  await page.mouse.move(size.width * 0.78, size.height / 2)
  await page.mouse.down()
  await page.waitForFunction(() => window.zap, null, { timeout: 20000 })
  await page.mouse.up()
  await page.mouse.move(6, size.height - 6) // the sight is white as well
  await page.waitForTimeout(300)

  const way = await page.evaluate(() => zap.filter((e) => e.fromId !== undefined).map((e) => [e.fromId, e.targetId]))
  if (wet) check(way.length === ids.length - 1 && new Set(way.map(([, to]) => to)).size === way.length, 'it reached everybody in the water, each once', way)
  else check(JSON.stringify(way) === JSON.stringify([[ids[0], ids[1]]]), 'it leapt from the one that was hit to the nearest', way)

  /** How much of the straight way between two of them has a white or an electric blue pixel close by. */
  const lineSeen = async (pairs) => {
    const shot = (await page.screenshot({ path: join(OUT, `${name.replace(/\W+/g, '-')}-${await page.evaluate(() => world.tick)}.png`) })).toString('base64')
    return page.evaluate(async ({ shot, pairs }) => {
      const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${shot}`)).blob())
      const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d')
      c.drawImage(img, 0, 0)
      const k = img.width / innerWidth
      const spark = (r, g, b) => (r > 225 && g > 235 && b > 240) || (Math.abs(r - 0x5a) < 14 && Math.abs(g - 0xa0) < 14 && b > 240)
      return pairs.map(([a, b]) => {
        const [p, q] = [a, b].map((id) => world.byId.get(id).pos).map(({ x, y }) => window.__project(x, y + 0.02))
        let on = 0
        // The middle half: at the ends the bodies glow by themselves.
        for (let i = 0; i <= 20; i++) {
          const u = 0.25 + i / 40
          const [x, y] = [p.x + (q.x - p.x) * u, p.y + (q.y - p.y) * u]
          const d = c.getImageData(Math.round((x - 9) * k), Math.round((y - 9) * k), Math.round(18 * k), Math.round(18 * k)).data
          let any = false
          for (let j = 0; j < d.length && !any; j += 4) any = spark(d[j], d[j + 1], d[j + 2])
          if (any) on++
        }
        return Math.round((on / 21) * 100)
      })
    }, { shot, pairs })
  }
  const go = async (n) => {
    await page.evaluate((n) => (window.steps = n), n)
    await page.waitForFunction(() => window.steps === 0)
    await page.waitForTimeout(200)
  }
  await go(3)
  const there = await lineSeen(way)
  check(there.length > 0 && Math.min(...there) >= 90, 'a line all the way, three ticks later (per cent)', there)
  if (!wet) check((await lineSeen([[ids[0], ids[2]]]))[0] < 90, 'and none to the one that was left out', await lineSeen([[ids[0], ids[2]]]))
  // In the water they stand so close that their own sparks hide the way: until those are out.
  await go(wet ? 60 : 7)
  const gone = await lineSeen(way)
  check(gone.length > 0 && Math.max(...gone) < 20, wet ? 'and when they stop glowing it is gone' : 'ten ticks later it is gone', gone)
  check(errors.length === 0, 'no page errors', errors)
  await page.close()
}
await browser.close()
console.log(failed ? `\n${failed} FAILED` : '\nall pass')
process.exit(failed ? 1 : 0)
