// "Burn back the Spore Node before it blooms": on some deep floors it stood inside a crate
// or a chair, and the first shots went into the furniture. Now it grows beside it. Three
// such floors: the node is there to be seen, and the first shots are the node's.
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] node e2e/burn-the-node.mjs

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
const videoDir = join(OUT, 'video-burn')
rmSync(videoDir, { recursive: true, force: true })
const size = { width: 1280, height: 720 }
const context = await browser.newContext({ viewport: size, recordVideo: { dir: videoDir, size } })
const page = await context.newPage()
const errs = []
page.on('pageerror', (e) => errs.push(String(e)))
page.on('console', (m) => isFault(m) && errs.push(m.text()))

for (const [seed, floor] of [[192, 7], [137, 5], [73, 7]]) {
  console.log(`seed ${seed} floor ${floor}`)
  await page.goto(`${BASE}/?mode=solo&scenario=armed&seed=${seed}&floor=${floor}`, { waitUntil: 'commit' })
  await page.waitForFunction((f) => window.world?.floor === f && world.tick > 0, floor, { timeout: 120000 })
  await page.evaluate(() => { for (const e of world.entities) if (e.ai) e.dead = true })
  while (await page.locator('.draft-card').count()) {
    await page.waitForTimeout(900)
    await page.locator('.draft-card').first().click({ timeout: 2000 }).catch(() => {})
  }
  const seen = await page.evaluate(() => {
    const { w: W, solid } = world.level
    const at = (e) => Math.floor(e.pos.y) * W + Math.floor(e.pos.x)
    const goal = (window.goal = world.byId.get(world.mission.targetEntityId))
    const things = new Map(world.entities.filter((e) => e !== goal && e.kind === 'interactable' && !e.dead).map((e) => [at(e), e]))
    window.cup = things.get(at(goal))
    // Two steps off with nothing between.
    const free = (x, y) => { const k = at(goal) + y * W + x; return !solid[k] && !things.has(k) }
    const [x, y] = [[0, 1], [1, 0], [-1, 0], [0, -1]].find(([x, y]) => free(x, y) && free(2 * x, 2 * y)) ?? [0, 1]
    const me = world.entities.find((p) => p.playerCtl)
    for (const p of [me.pos, me.prevPos]) Object.assign(p, { x: goal.pos.x + 2 * x, y: goal.pos.y + 2 * y })
    return { goal: goal.archetype, in: window.cup?.archetype, way: [-x, -y] }
  })
  await page.waitForTimeout(1200)
  await page.screenshot({ path: join(OUT, `burn-${seed}.png`) })
  check(seen.goal === 'sporeNode' && !seen.in, 'the node stands by itself', seen)
  // At the edge of the map they are not in the middle of the picture: move the mouse
  // until they look straight at it.
  const [wx, wy] = seen.way
  let [low, high] = wx ? [90, 640] : [90, 1190]
  let off = Infinity
  for (let i = 0; i < 12 && Math.abs(off) > 0.02; i++) {
    const mid = (low + high) / 2
    await page.mouse.move(wx ? 640 + wx * 540 : mid, wx ? mid : 360 + wy * 250)
    await page.waitForTimeout(150)
    const facing = await page.evaluate(() => world.entities.find((p) => p.playerCtl).facing)
    off = wx ? Math.sin(facing) : Math.cos(facing)
    if (off > 0) high = mid
    else low = mid
  }
  check(Math.abs(off) < 0.06, 'eye to eye with it', off)
  await page.mouse.down()
  const done = await page.waitForFunction(() => window.goal.dead || window.goal.health.hp < window.goal.health.max, null, { timeout: 15000 }).then(() => true, () => false)
  const spared = await page.evaluate(() => !window.cup || (!window.cup.dead && window.cup.health?.hp === window.cup.health?.max))
  check(done && spared, 'and the first shot is for the node', { done, spared })
  await page.waitForFunction(() => window.goal.dead && world.mission.complete, null, { timeout: 15000 }).catch(() => {})
  await page.mouse.up()
  check(await page.evaluate(() => world.mission.complete), 'burnt back')
  await page.waitForTimeout(900)
}
check(errs.length === 0, 'no page errors', errs.slice(0, 3))
await context.close()
muxVideo('burn-the-node', videoDir)
await browser.close()
console.log(failures ? `${failures} failed` : 'all pass')
process.exit(failures ? 1 : 0)
