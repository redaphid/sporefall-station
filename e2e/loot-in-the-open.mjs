// Eight things that used to lie inside the furniture, where nobody saw them: a mod in a
// crate, one in a cabinet, a grenade behind the tins on a shelf. Now each lies beside it.
// One walks up to every one of them, sees it, and has it with a step.
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] node e2e/loot-in-the-open.mjs

import { chromium } from 'playwright'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { BASE, isFault, muxVideo, OUT } from './lib.mjs'

let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
  if (!ok) failures++
}
mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const videoDir = join(OUT, 'video-loot')
rmSync(videoDir, { recursive: true, force: true })
const size = { width: 1280, height: 720 }
const context = await browser.newContext({ viewport: size, recordVideo: { dir: videoDir, size } })
const page = await context.newPage()
const errs = []
page.on('pageerror', (e) => errs.push(String(e)))
page.on('console', (m) => isFault(m) && errs.push(m.text()))

/** [seed, floor, which of the floor's pieces, and the tile of the thing it lay in] */
for (const [seed, floor, pieces] of [
  [8, 1, [[12, 13, 55], [17, 25, 59]]],
  [9, 1, [[11, 17, 30], [18, 25, 53]]],
  [12, 1, [[14, 36, 7], [16, 38, 25]]],
  [3, 3, [[2, 12, 40], [6, 17, 23]]],
]) {
  await page.goto(`${BASE}/?mode=solo&scenario=armed&seed=${seed}&floor=${floor}`, { waitUntil: 'commit' })
  await page.waitForFunction((f) => window.world?.floor === f && world.tick > 0, floor, { timeout: 120000 })
  // Nobody about, least of all the gleaners: they take what they see, too.
  await page.evaluate(() => { for (const e of world.entities) if (e.ai) e.dead = true; window.pieces = world.entities.filter((e) => e.pickup) })
  while (await page.locator('.draft-card').count()) {
    await page.waitForTimeout(900)
    await page.locator('.draft-card').first().click({ timeout: 2000 }).catch(() => {})
  }
  for (const [n, tx, ty] of pieces) {
    const seen = await page.evaluate(
      ([n, tx, ty]) => {
        const { w: W, solid } = world.level
        const at = (e) => Math.floor(e.pos.y) * W + Math.floor(e.pos.x)
        const things = new Map(world.entities.filter((e) => e.kind === 'interactable' && !e.dead).map((e) => [at(e), e.archetype]))
        const e = window.pieces[n]
        const cup = things.get(ty * W + tx)
        // Two steps off on the free side, else one, looking at it.
        const free = (x, y) => { const k = Math.floor(e.pos.y + y) * W + Math.floor(e.pos.x + x); return !solid[k] && !things.has(k) }
        const [x, y] = [[0, 1], [1, 0], [-1, 0], [0, -1]].find(([x, y]) => free(x, y)) ?? [0, 1]
        const gap = free(2 * x, 2 * y) ? 1.6 : 1
        const me = world.entities.find((p) => p.playerCtl)
        for (const p of [me.pos, me.prevPos]) Object.assign(p, { x: e.pos.x + x * gap, y: e.pos.y + y * gap })
        return { what: e.archetype.replace(/^\w+\./, ''), cup, over: things.get(at(e)), off: Math.hypot(e.pos.x - tx - 0.5, e.pos.y - ty - 0.5), way: [-x, -y] }
      },
      [n, tx, ty],
    )
    await page.waitForTimeout(1100)
    await page.screenshot({ path: join(OUT, `loot-${seed}-${n}.png`) })
    check(!seen.over && seen.cup && seen.off <= 2, `${seen.what} lies beside the ${seen.cup}, in plain sight`, seen)
    const key = seen.way[0] > 0 ? 'KeyD' : seen.way[0] < 0 ? 'KeyA' : seen.way[1] > 0 ? 'KeyS' : 'KeyW'
    await page.keyboard.down(key)
    const had = await page.waitForFunction((n) => window.pieces[n].dead, n, { timeout: 4000 }).then(() => true, () => false)
    await page.keyboard.up(key)
    check(had, 'a step, and it is yours')
    await page.waitForTimeout(500)
  }
}
check(errs.length === 0, 'no page errors', errs.slice(0, 3))
await context.close()
muxVideo('loot-in-the-open', videoDir)
await browser.close()
console.log(failures ? `${failures} failed` : 'all pass')
process.exit(failures ? 1 : 0)
