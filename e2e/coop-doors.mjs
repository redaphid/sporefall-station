/**
 * What does it say on yours? A host and a guest look at the same three things: a
 * locked door, a mod lying on the floor, and a sealed hatch two floors down. Both
 * phones must say the same about each.
 *
 * Both pages are the real build over ?transport=tabs, on a fake clock, with
 * thumbs: the USE button is only drawn on a touch screen.
 *
 *   BASE_URL=http://127.0.0.1:4990 node e2e/coop-doors.mjs
 *
 * DOORS_NAME names the output. E2E_CHROMIUM: a browser already on the box, where
 * playwright's own is not.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { BASE, OUT } from './lib.mjs'

const NAME = process.env.DOORS_NAME ?? 'coop-doors'
const ROOM = `doors-${process.pid}`
const FPS = 15
const shots = join(OUT, `frames-${NAME}`)
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })

const until = async (page, what, fn, ms = 60_000) => {
  const t0 = Date.now()
  while (!(await page.evaluate(fn).catch(() => undefined))) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`)
    await sleep(100)
  }
}

const browser = await chromium.launch({ headless: true, executablePath: process.env.E2E_CHROMIUM })
const context = await browser.newContext({ viewport: { width: 800, height: 400 }, hasTouch: true, isMobile: true })
await context.clock.install()
const errors = []
const open = async (who, query) => {
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(`${who}: ${e}`))
  await page.goto(`${BASE}/?transport=tabs&room=${ROOM}&debug&${query}`, { waitUntil: 'load' })
  return page
}
// Seed 7's third floor keeps its objective behind a hatch that wants the power cut.
const host = await open('HOST', 'mode=host&draft=off&seed=7&name=Host')
const guest = await open('GUEST', 'mode=join&name=Guest')
const both = [['host', host], ['guest', guest]]
await until(host, 'the guest in the lobby', () => document.querySelectorAll('#players > div').length >= 2)
await host.getByRole('button', { name: 'Start game' }).click()
await until(host, 'the host world', () => window.world?.tick > 30)
await until(guest, 'the guest world', () => window.world?.entities?.length > 1)

/** Nobody else about: this is a reading lesson. */
const alone = () => {
  for (const e of window.world.entities) {
    if (e.ai) window.sporefall.verb(`kill ${e.id}`)
    if (e.playerCtl) {
      e.health.hp = e.health.max = 1e6
      delete e.playerCtl.draft
    }
  }
}
/** Put the party by the thing `pick` chooses, on its open side, `gap` tiles off. */
const gather = (pick, gap) =>
  host.evaluate(
    ([pick, gap]) => {
      const w = window.world
      const thing = w.entities.find(new Function('e', `return ${pick}`))
      if (!thing) return null
      const solid = (x, y) => w.level.solid[Math.floor(y) * w.level.w + Math.floor(x)]
      const { x, y } = thing.pos
      const [dx, dy] = [[-1, 0], [1, 0], [0, 1], [0, -1]].find(([dx, dy]) => !solid(x + dx, y + dy) && !solid(x + 2 * dx, y + 2 * dy)) ?? [0, 1]
      for (const e of w.entities) if (e.playerCtl) window.sporefall.verb(`teleport ${e.id} ${x + dx * gap} ${y + dy * gap}`)
      return { id: thing.id, x, y, dx, dy, archetype: thing.archetype }
    },
    [pick, gap],
  )

let film = 0
const roll = async (seconds) => {
  for (let i = 0; i < seconds * 60; i++) {
    await context.clock.runFor(1000 / 60)
    await sleep(8)
    if (i % (60 / FPS) !== 0) continue
    const at = String(film++).padStart(5, '0')
    await Promise.all(both.map(([who, page]) => page.screenshot({ path: join(shots, `${who}-${at}.png`) })))
  }
}
/** Hold both phones to the same words, and say which picture shows them. */
const agree = (what, [mine, theirs]) => {
  console.log(`[doors] ${what}: host ${JSON.stringify(mine)}, guest ${JSON.stringify(theirs)} (frame ${film - 1})`)
  if (!mine) errors.push(`${what}: nothing on the host, badly staged`)
  else if (mine !== theirs) errors.push(`${what}: the host reads ${JSON.stringify(mine)}, the guest ${JSON.stringify(theirs)}`)
}
const ask = (fn, arg) => Promise.all(both.map(([, page]) => page.evaluate(fn, arg)))

await host.evaluate(alone)
await context.clock.pauseAt((await host.evaluate(() => Date.now())) + 1000)
await roll(0.5)
// The button changes its words, so mark it while it still says USE.
await ask(() => (window.useButton = [...document.querySelectorAll('[data-role="touch-controls"] *')].find((b) => !b.children.length && b.textContent === 'USE')))

// 1. A locked door.
await gather('e.door && e.door.locked && !e.door.open && !e.door.sealKind && !e.door.overgrown', 1)
await roll(2)
agree('a locked door', await ask(() => window.useButton && `${window.useButton.textContent}${window.useButton.style.opacity === '0.4' ? ', greyed out' : ''}`))

// 2. A mod on the floor, tapped from a little way off. A mod's card is titled
// with its own name; an older build says "Mod Frost".
const MOD_TITLES = ['Mod ', ...[...readFileSync(new URL('../src/game/data/mods.ts', import.meta.url), 'utf8').matchAll(/ name: '([^']+)'/g)].map((m) => m[1])]
const mod = await gather("e.archetype.startsWith('mod.')", 2)
await roll(1)
// The camera is on its own player, so the mod lies that way: feel along the line,
// from the player out, until the chip that opens is a mod's, then open it up.
const card = () => document.querySelector('.inspect-card')?.innerText.replace(/\s+/g, ' ').trim()
for (const [who, page] of both) {
  let found = false
  for (const [px, off] of [48, 56, 64, 72, 80, 96].flatMap((px) => [0, 12, -12].map((off) => [px, off]))) {
    await page.touchscreen.tap(400 - mod.dx * px + mod.dy * off, 200 - mod.dy * px + mod.dx * off)
    await context.clock.runFor(100)
    await sleep(60)
    const text = await page.evaluate(card)
    found = MOD_TITLES.some((title) => text?.startsWith(title))
    if (!found) continue
    const chip = await page.locator('.inspect-card').boundingBox()
    await page.touchscreen.tap(chip.x + chip.width / 2, chip.y + chip.height / 2)
    break
  }
  if (!found) errors.push(`no card opened for the ${who}: badly staged`)
}
await roll(1.5)
agree('a mod on the floor', await ask(card))
await context.clock.resume()

// 3. Two floors down, a sealed hatch, walked into.
for (const floor of [2, 3]) {
  await host.evaluate(() => {
    const w = window.world
    w.mission.complete = w.mission.exitUnlocked = true
    for (const e of w.entities) if (e.playerCtl) window.sporefall.verb(`teleport ${e.id} ${w.level.exit.x + 0.5} ${w.level.exit.y + 0.5}`)
  })
  await until(host, `floor ${floor}`, `window.world.floor === ${floor}`)
}
await until(guest, 'the guest on floor 3', () => window.world.floor === 3 || window.world.entities.some((e) => e.door))
await host.evaluate(alone)
await sleep(500)
await context.clock.pauseAt((await host.evaluate(() => Date.now())) + 500)
const hatch = await gather("e.door && (e.door.overgrown || ['keycard', 'power'].includes(e.door.sealKind))", 1.8)
if (!hatch) errors.push('no sealed hatch on this floor: badly staged')
await roll(0.5)
const key = { '-1,0': 'KeyD', '1,0': 'KeyA', '0,1': 'KeyW', '0,-1': 'KeyS' }[`${hatch?.dx},${hatch?.dy}`]
const said = []
for (const [who, page] of both) {
  // One at a time: a doorway has room for one.
  await page.keyboard.down(key)
  await roll(0.8)
  await page.keyboard.up(key)
  said.push(await page.evaluate(() => { const t = document.querySelector('[data-role="toast"]'); return t && t.style.opacity === '1' ? t.textContent : null }))
  // The longest thing a hatch can say, on this very phone.
  const [left, right, wide] = await page.evaluate(() => {
    const t = document.querySelector('[data-role="toast"]')
    const said = t.textContent
    t.textContent = 'Sealed. A teammate has the essence lab keycard, or blast it with your Grenade special'
    const { left, right } = t.getBoundingClientRect()
    t.textContent = said
    return [left, right, innerWidth]
  })
  if (left < 0 || right > wide) errors.push(`${who}: a long line runs off the screen, ${left}..${right} of ${wide}`)
  console.log(`[doors] ${who} walks up to it (frame ${film - 1})`)
  await roll(0.4)
  await host.evaluate(([i, x, y]) => {
    const e = window.world.entities.filter((e) => e.playerCtl)[i]
    window.sporefall.verb(`teleport ${e.id} ${x} ${y}`)
  }, [both.findIndex(([w]) => w === who), hatch.x + hatch.dx * 2.4, hatch.y + hatch.dy * 2.4])
}
agree('a sealed hatch', said)
await browser.close()

const mp4 = join(OUT, `${NAME}.mp4`)
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error',
  ...['host', 'guest'].flatMap((who) => ['-framerate', String(FPS), '-i', join(shots, `${who}-%05d.png`)]),
  '-filter_complex', '[0:v][1:v]vstack', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
])
console.log(`[doors] ${film} frames a side -> ${mp4}`)
for (const e of errors) console.log(`  FAIL: ${e}`)
if (errors.length) process.exit(1)
