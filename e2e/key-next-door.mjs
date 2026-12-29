// The last hatch is sealed, and what opens it is not in there with the goal. It lies in
// some other room, on a clear piece of floor, and works: a card walked over and held to
// the hatch, a generator cut, a spore node burnt back. Three floors where it used to lie
// at the goal's feet.
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=card] node e2e/key-next-door.mjs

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

/** In the page: the hatch, its key, and the goal's room wall to wall. */
const look = () => {
  const { w: W, solid } = world.level
  const at = (e) => Math.floor(e.pos.y) * W + Math.floor(e.pos.x)
  const hatch = world.byId.get(world.mission.objectiveDoorId)
  const d = hatch.door
  // Once it is in a pocket it is off the floor: then where it lay.
  const key = window.key ?? (d.nodeId !== undefined ? world.byId.get(d.nodeId) : world.entities.find((e) => (d.keyId ? e.pickup?.itemId === d.keyId : e.archetype === 'generator' && e.wing === d.wing)))
  const goal = world.byId.get(world.mission.targetEntityId)
  const doors = new Set(world.entities.filter((e) => e.door).map(at))
  const room = new Set([at(goal)])
  for (const k of room) for (const n of [k + 1, k - 1, k + W, k - W]) if (!solid[n] && !doors.has(n)) room.add(n)
  // Where one can stand, the sides first where no door is as near to the hand.
  const things = new Set(world.entities.filter((e) => e.kind === 'interactable' && !e.dead && !e.door).map(at))
  const byDoor = (k) => [k + 1, k - 1, k + W, k - W].some((n) => doors.has(n))
  const sides = (e) =>
    [[1, 0], [-1, 0], [0, 1], [0, -1]]
      .map(([x, y]) => ({ x, y, k: at(e) + x + y * W }))
      .filter(({ k }) => !solid[k] && !room.has(k) && !things.has(k))
      .sort((a, b) => (e.door ? 0 : byDoor(a.k) - byDoor(b.k)))
      .map(({ x, y }) => [x, y])
  const inside = world.entities.filter((e) => e !== key && !e.dead && (e.kind === 'interactable' || e.pickup) && at(e) === at(key)).map((e) => e.archetype)
  return { hatch, key, room, sides, at, inside }
}

for (const [name, seed, floor] of [
  ['card', 3, 2],
  ['generator', 67, 3],
  ['node', 54, 3],
]) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) continue
  console.log(name)
  const videoDir = join(OUT, `video-key-${name}`)
  rmSync(videoDir, { recursive: true, force: true })
  const size = { width: 1280, height: 720 }
  const context = await browser.newContext({ viewport: size, recordVideo: { dir: videoDir, size } })
  const page = await context.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  page.on('console', (m) => isFault(m) && errs.push(m.text()))
  await page.goto(`${BASE}/?mode=solo&scenario=armed&seed=${seed}&floor=${floor}`, { waitUntil: 'commit' })
  await page.waitForFunction((f) => window.world?.floor === f, floor, { timeout: 120000 })
  while (await page.locator('.draft-card').count()) {
    await page.waitForTimeout(900)
    await page.locator('.draft-card').first().click({ timeout: 2000 }).catch(() => {})
  }
  await page.evaluate(`window.look = ${look}`)
  // Nobody about but the goal, and that one thinks of nothing.
  const found = await page.evaluate(() => {
    for (const e of world.entities) {
      if (!e.ai) continue
      if (e.id === world.mission.targetEntityId) delete e.ai
      else e.dead = true
    }
    const { key, room, at, inside } = look()
    window.key = key
    return { beside: room.has(at(key)), inside, key: key.archetype }
  })
  check(!found.beside, `the ${name} is not in the room it opens`, found)
  check(found.inside.length === 0, 'and stands on a clear tile', found.inside)
  /** Stand the player on an open side of `what`, `gap` tiles off; says which way it lies. */
  const stand = (what, gap) =>
    page.evaluate(
      ([what, gap]) => {
        const seen = look()
        const e = what === 'key' ? window.key : seen.hatch
        const [x, y] = seen.sides(e)[0] ?? [1, 0]
        const me = world.entities.find((p) => p.playerCtl)
        for (const p of [me.pos, me.prevPos]) Object.assign(p, { x: e.pos.x + x * gap, y: e.pos.y + y * gap })
        return { x: -x, y: -y }
      },
      [what, gap],
    )
  const press = async (key, ms) => {
    await page.keyboard.down(key)
    await page.waitForTimeout(ms)
    await page.keyboard.up(key)
  }
  const way = await stand('key', 1)
  await page.waitForTimeout(1200)
  await page.screenshot({ path: join(OUT, `key-${name}-1.png`) })
  if (name === 'card') {
    await press(way.x > 0 ? 'KeyD' : way.x < 0 ? 'KeyA' : way.y > 0 ? 'KeyS' : 'KeyW', 500)
    const held = await page.evaluate(() => world.entities.find((p) => p.playerCtl).loadout.inventory.map((s) => s.itemId))
    check(held.some((i) => i.startsWith('keycard.')), 'one step, and it is in the hand', held)
    await stand('hatch', 0.9)
    await page.waitForTimeout(700)
    await press('KeyE', 150)
  } else if (name === 'generator') {
    await press('KeyE', 150)
  } else {
    // Blue flame would do; so does lead.
    await page.mouse.move(640 + way.x * 90, 360 + way.y * 90)
    await page.mouse.down()
    await page.waitForFunction(() => window.key.dead, null, { timeout: 15000 }).catch(() => {})
    await page.mouse.up()
  }
  const free = await page
    .waitForFunction(() => { const { door } = look().hatch; return door.open || (!door.locked && !door.overgrown) }, null, { timeout: 15000 })
    .then(() => true, () => false)
  check(free, 'and the hatch gives way', await page.evaluate(() => look().hatch.door))
  await stand('hatch', 1.4)
  await page.waitForTimeout(1200)
  await page.screenshot({ path: join(OUT, `key-${name}-2.png`) })
  check(errs.length === 0, 'no page errors', errs.slice(0, 3))
  await context.close()
  muxVideo(`key-${name}`, videoDir)
}
await browser.close()
console.log(failures ? `${failures} failed` : 'all pass')
process.exit(failures ? 1 : 0)
