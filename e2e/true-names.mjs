// CARDS AND LOBBY TELL IT AS IT IS, on a phone, tapped with a finger:
//
//   • a door is called what it is drawn as: wood outside, a hatch on the decks;
//   • a friend's card on a creature says what it is to them, as the host's does;
//   • a host with a full room is no longer waiting for players.
//
// Run: BASE_URL=<a served build> node e2e/true-names.mjs
// Env: E2E_OUT, PW_CHROME or E2E_CHROMIUM (the browser to use)
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const BASE = process.env.BASE_URL ?? 'http://localhost:4994'
const OUT = join(process.env.E2E_OUT ?? join(dirname(fileURLToPath(import.meta.url)), 'output'), 'true-names')
const CROWD = 8
mkdirSync(OUT, { recursive: true })
const failures = []
const report = (what, got, want) => {
  const good = want instanceof RegExp ? want.test(got ?? '') : got === want
  console.log(good ? `  ok — ${what}: ${got}` : `  FAIL — ${what}: ${JSON.stringify(got)}, not ${want}`)
  if (!good) failures.push(what)
}
const browser = await chromium.launch({
  executablePath: process.env.PW_CHROME || process.env.E2E_CHROMIUM || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const phone = { viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
const errs = []
const openPage = async (ctx, query) => {
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?debug&e2e&${query}`)
  return page
}
const whereOnScreen = (page, id) =>
  page.evaluate((id) => {
    const e = world.entities.find((e) => e.id === id)
    const { x, y } = window.__project(e.pos.x, e.pos.y)
    return [x, y]
  }, id)
/** Tap at `at`, and then the chip that comes up: the whole card, as read. */
const read = async (page, at) => {
  await page.touchscreen.tap(...at)
  await page.waitForTimeout(500)
  const chip = await page.locator('.inspect-card').boundingBox()
  if (!chip) return undefined
  await page.touchscreen.tap(chip.x + chip.width / 2, chip.y + chip.height / 2)
  await page.waitForTimeout(500)
  return page.evaluate(() => {
    const card = document.querySelector('.inspect-card')
    return card.style.display === 'none' ? undefined : card.innerText.replace(/\s+/g, ' ').trim()
  })
}
/** On the host: a quiet floor, no hand of cards to choose from, and the players two tiles from `pick`, in the open. */
const gather = (page, pick) =>
  page.evaluate((pick) => {
    for (const e of world.entities) {
      if (e.ai) e.dead = true
      if (e.playerCtl) delete e.playerCtl.draft
    }
    const { level } = world
    const shut = (x, y) => level.solid[Math.floor(y) * level.w + Math.floor(x)] || world.entities.some((e) => !e.playerCtl && Math.hypot(e.pos.x - x, e.pos.y - y) < 0.7)
    for (const e of world.entities.filter(new Function('e', `return ${pick}`))) {
      const way = [[0, 1], [0, -1], [1, 0], [-1, 0]].find(([dx, dy]) => [1, 2].every((n) => !shut(e.pos.x + dx * n, e.pos.y + dy * n)))
      if (!way) continue
      for (const p of world.entities) if (p.playerCtl) sporefall.verb(`teleport ${p.id} ${e.pos.x + way[0] * 2} ${e.pos.y + way[1] * 2}`)
      return e.id
    }
  }, pick)

console.log('a door')
{
  const ctx = await browser.newContext(phone)
  const page = await openPage(ctx, 'mode=solo&seed=3')
  await page.waitForFunction(() => window.world?.tick > 10, null, { timeout: 60000 })
  /** Down to `floor`, by the stairs. */
  const descend = async (floor) => {
    while ((await page.evaluate(() => world.floor)) < floor) {
      const from = await page.evaluate(() => {
        for (const e of world.entities) if (e.ai) e.dead = true
        Object.assign(world.mission, { complete: true, exitUnlocked: true })
        const { x, y } = world.level.exit
        sporefall.verb(`teleport ${world.entities.find((e) => e.playerCtl).id} ${x} ${y}`)
        return world.floor
      })
      await page.waitForFunction((from) => world.floor > from, from, { timeout: 30000 })
    }
  }
  for (const [floor, where, name] of [[1, 'outside', 'Wooden Door'], [3, 'on the decks', 'Bulkhead Hatch']]) {
    await descend(floor)
    const id = await gather(page, 'e.door && !e.door.open')
    await page.waitForTimeout(3500) // the floor's own name has its moment first
    const at = await whereOnScreen(page, id)
    const told = await read(page, at)
    await page.screenshot({ path: join(OUT, `door-${where.replace(/\W/g, '-')}.png`) })
    report(where, told, new RegExp(`^\\W*${name}`, 'i'))
  }
  await ctx.close()
}

console.log('a creature, on the phone of a friend')
{
  const ctx = await browser.newContext(phone)
  const room = `&transport=tabs&room=names-${process.pid}`
  const host = await openPage(ctx, `mode=host&seed=3&name=Odile${room}`)
  await host.waitForSelector('[data-role="lobby"]', { timeout: 60000 })
  const friend = await openPage(ctx, `mode=join&name=Bram${room}`)
  await host.waitForFunction(() => document.querySelectorAll('#players > *').length >= 2, null, { timeout: 60000 })
  await host.getByRole('button', { name: 'Start game' }).click()
  await friend.waitForFunction(() => window.world?.entities?.length > 1, null, { timeout: 60000 })
  await host.waitForFunction(() => window.world?.tick > 10)
  await gather(host, 'e.door')
  const id = await host.evaluate(() => {
    const [p] = world.entities.filter((e) => e.playerCtl)
    const { level } = world
    const [dx, dy] = [[2, 0], [-2, 0], [0, 2], [0, -2]].find(([dx, dy]) => [0.5, 1].every((n) => !level.solid[Math.floor(p.pos.y + dy * n) * level.w + Math.floor(p.pos.x + dx * n)]))
    sporefall.verb(`spawn npc mutant ${p.pos.x + dx} ${p.pos.y + dy}`)
    const m = world.entities.findLast((e) => e.archetype === 'mutant')
    m.status = { ...m.status, stun: 1e6 }
    return m.id
  })
  for (const page of [host, friend]) {
    await page.bringToFront()
    await page.waitForTimeout(1500)
  }
  await friend.waitForFunction((id) => world.entities.some((e) => e.id === id), id, { timeout: 20000 })
  await friend.waitForTimeout(1500)
  // A friend's page has no `__project`: they stand in the middle of their screen, 32 px to the tile.
  const at = await friend.evaluate((id) => {
    const { self, entities } = window.__sporefall.peekView()
    const { x, y } = entities.find((e) => e.id === id).pos
    return [innerWidth / 2 + (x - self.pos.x) * 32, innerHeight / 2 + (y - self.pos.y) * 32]
  }, id)
  report('the friend reads', await read(friend, at), /Toward you Hostile/i)
  await friend.screenshot({ path: join(OUT, 'friend-creature.png') })
  await ctx.close()
}

console.log('the lobby')
{
  const ctx = await browser.newContext({ ...phone, viewport: { width: 568, height: 320 } })
  const room = `&transport=tabs&room=full-${process.pid}`
  const host = await openPage(ctx, `mode=host&name=Odile${room}`)
  await host.waitForSelector('[data-role="lobby"]', { timeout: 60000 })
  const count = (n) => host.waitForFunction((n) => document.querySelectorAll('#players > *').length === n, n, { timeout: 90000 })
  const says = () => host.evaluate(() => document.querySelector('#status').textContent)
  const crew = []
  for (let n = 2; n <= CROWD; n++) {
    if (n === CROWD) report(`${n - 1} of ${CROWD} here`, await says(), 'Waiting for players…')
    crew.push(await openPage(ctx, `mode=join&name=Hand${n}${room}`))
    await count(n)
  }
  report('everyone here', await says(), "Everyone's here. The room is full")
  await host.bringToFront()
  await host.waitForTimeout(300)
  await host.screenshot({ path: join(OUT, 'full-lobby.png') })
  await ctx.close()
}

report('no page errors', errs.join(' | '), '')
await browser.close()
console.log(failures.length ? `[true-names] ${failures.length} FAILED` : '[true-names] all ok')
process.exitCode = failures.length ? 1 : 0
