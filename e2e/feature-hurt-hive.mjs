/**
 * One sporeling, nearly dead, and somebody at the far end of the hall who will not
 * stop shooting at the ceiling. It should run until it is well away. It used to run
 * until it could no longer see the gun, wonder what that noise was, turn round, and
 * see the gun.
 *
 * An acolyte did the same in a doorway, for another reason: the station was calling
 * everybody back. So did a hound, for no reason at all.
 *
 * The real build on a fake clock: 60 frames to the second on any machine, one
 * screenshot every other frame. The strip at the top is the film's, not the game's:
 * how far away it is, second by second.
 *
 *   BASE_URL=http://127.0.0.1:4990 node e2e/feature-hurt-hive.mjs
 *
 * HIVE_NAME names the film, and HIVE_KIND puts another creature in it: sporeling, pod,
 * acolyte (a wall with a gap in it, and the station on alert) or gloamhound.
 * E2E_CHROMIUM: a browser already on the box, where playwright's own is not.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { BASE, OUT, holdStill } from './lib.mjs'

const NAME = process.env.HIVE_NAME ?? 'hurt-hive'
const KIND = process.env.HIVE_KIND ?? 'sporeling'
const { hp, speed, sight, behavior = 'vermin', faction = 'rootcult', called = false } = {
  sporeling: { hp: 22, speed: 4.4, sight: 9 },
  pod: { hp: 26, speed: 3, sight: 8 },
  acolyte: { hp: 35, speed: 3.6, sight: 8, behavior: 'hunter', called: true },
  gloamhound: { hp: 32, speed: 4.2, sight: 10, behavior: 'hound', faction: 'neutral' },
}[KIND]
const FPS = 30
const SECONDS = 9
const shots = join(OUT, `frames-${NAME}`)
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })

const [W, H] = [60, 13]
const rows = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) =>
  x === 0 || y === 0 || x === W - 1 || y === H - 1 || (called && x === 18 && Math.abs(y - 6) > 1) ? '#' : x === 10 && y === 6 ? '@' : '.').join(''))

const world = JSON.parse(readFileSync(new URL('../src/game/__fixtures__/combat-stage.json', import.meta.url), 'utf8'))
world.level = { rows }
world.mission = { ...world.mission, targetEntityId: undefined, targetBuilding: -1 }
const [me, body] = world.entities
const at = (x, y) => ({ pos: { x, y }, prevPos: { x, y } })
Object.assign(me, at(10.5, 6.5), { facing: -Math.PI / 2 })
me.loadout.inventory[0].qty = 9999
world.entities = [me, {
  ...body, ...at(14.5, 6.5), archetype: KIND, speed, facing: Math.PI,
  health: { hp: 3, max: hp, iframes: 0 }, combat: { weapon: 'fists', cooldown: 0 },
  ai: { mode: 'idle', faction, home: { x: 14.5, y: 6.5 }, thinkAt: 0, sightRange: sight, behavior },
}]
if (called) Object.assign(world.mission, { bossAggroTriggered: true, alertTick: 0, alertFocusId: me.id, alertMark: { x: 10.5, y: 6.5 } })
world.hostile = true

const browser = await chromium.launch({ headless: true, executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true })
await context.clock.install()
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(`${BASE}/?mode=solo&e2e=1&draft=off&world=@inline`, { waitUntil: 'load' })
await page.waitForFunction(() => typeof window.__loadWorld === 'function')
await page.evaluate((w) => window.__loadWorld(w), world)
for (let i = 0; i < 400 && !(await page.evaluate(() => window.world?.tick > 1)); i++) await sleep(50)
await holdStill(context.clock, page, 200)

await page.evaluate(([kind, seconds, sightRange]) => {
  const log = { turns: 0, goals: [], away: [], hp: 0 }
  window.__hurt = log
  const canvas = Object.assign(document.createElement('canvas'), { width: 844, height: 56 })
  canvas.style.cssText = 'position:fixed;left:0;top:0;z-index:99;pointer-events:none'
  document.body.append(canvas)
  const g = canvas.getContext('2d')
  window.__sporefall.localInput = {
    sample: () => {
      const w = window.__world
      const p = w.entities.find((e) => e.playerCtl)
      const b = w.entities.find((e) => e.archetype === kind)
      const goal = b.ai.goal
      if (log.goals.at(-1) !== goal) log.goals.push(goal)
      log.turns = Math.max(0, log.goals.length - 1)
      log.hp = b.health.hp
      log.away.push(Math.hypot(b.pos.x - p.pos.x, b.pos.y - p.pos.y))
      g.fillStyle = '#0b1016e0'
      g.fillRect(0, 0, 844, 56)
      const y = (tiles) => 52 - (Math.min(tiles, 2.4 * sightRange) / (2.4 * sightRange)) * 48
      g.fillStyle = '#5b6b78'
      g.fillRect(0, y(sightRange), 844, 1)
      g.font = '11px monospace'
      g.fillText(`${sightRange} tiles: as far as it sees`, 6, y(sightRange) - 3)
      g.strokeStyle = '#ffd84a'
      g.lineWidth = 2
      g.beginPath()
      log.away.forEach((d, i) => g.lineTo((i / (seconds * 30)) * 844, y(d)))
      g.stroke()
      g.fillStyle = '#ffd84a'
      g.fillText(`changed its mind ${log.turns} times`, 660, 50)
      return { seq: 0, moveX: 0, moveY: 0, aimX: 0, aimY: -1, attack: true, interact: false, special: false, throwItem: false, roll: false }
    },
  }
}, [KIND, SECONDS, sight])

let film = 0
for (let i = 0; i < SECONDS * 60; i++) {
  await context.clock.runFor(1000 / 60)
  await sleep(6)
  if (i % (60 / FPS) === 0) await page.screenshot({ path: join(shots, `${String(film++).padStart(5, '0')}.png`) })
}
const log = await page.evaluate(() => window.__hurt)
await browser.close()

const most = Math.max(...log.away)
console.log(`[hurt-hive] ${KIND}: ${log.goals.join(' > ')}; ${log.turns} changes of mind, ${most.toFixed(1)} tiles away at the most, hp ${log.hp}`)
if (most < 1.8 * sight) errors.push(`it never got further than ${most.toFixed(1)} tiles`)
if (log.turns > 4) errors.push(`it changed its mind ${log.turns} times in ${SECONDS} seconds`)
const mp4 = join(OUT, `${NAME}.mp4`)
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(shots, '%05d.png'),
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4])
console.log(`[hurt-hive] ${film} frames -> ${mp4}`)
for (const e of errors) console.log(`  FAIL: ${e}`)
if (errors.length) process.exit(1)
