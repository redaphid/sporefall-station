/**
 * Late for the fight: the host has met the Mireclaw Alpha in a wing whose
 * lights have gone out, and only then does a friend walk in. The friend must
 * see what the others see: the Alpha's health bar, and the dark.
 *
 * Both pages are the real build over ?transport=tabs, on a fake clock.
 *
 *   BASE_URL=http://127.0.0.1:4990 node e2e/coop-late.mjs
 *
 * LATE_NAME names the output. E2E_CHROMIUM: a browser already on the box, where
 * playwright's own is not.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { BASE, OUT, holdStill } from './lib.mjs'

const NAME = process.env.LATE_NAME ?? 'coop-late'
const ROOM = `late-${process.pid}`
const FPS = 15
const FILM_S = 3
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

const browser = await chromium.launch({ headless: true, executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const context = await browser.newContext({ viewport: { width: 640, height: 480 } })
await context.clock.install()
const errors = []
const open = async (who, query) => {
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(`${who}: ${e}`))
  await page.goto(`${BASE}/?transport=tabs&room=${ROOM}&${query}`, { waitUntil: 'load' })
  return page
}
const host = await open('HOST', 'mode=host&draft=off&debug&seed=7&name=Host')
await until(host, 'the lobby', () => document.querySelector('#players > div'))
await host.getByRole('button', { name: 'Start game' }).click()
await until(host, 'the host world', () => window.world?.tick > 30)
/** Down two floors, to where there are wards: the job done, the hatch taken. */
for (const floor of [2, 3]) {
  await host.evaluate(() => {
    const w = window.world
    const me = w.entities.find((e) => e.playerCtl)
    me.health.hp = me.health.max = 1e6
    w.mission.complete = w.mission.exitUnlocked = true
    window.sporefall.verb(`teleport ${me.id} ${w.level.exit.x + 0.5} ${w.level.exit.y + 0.5}`)
  })
  await until(host, `floor ${floor}`, `window.world.floor === ${floor}`)
}
await until(host, 'the wards', () => window.world.level.complex && window.world.director)

/** Everyone else sent home, and the Alpha let in. */
await host.evaluate(() => {
  const w = window.world
  for (const e of w.entities) if (e.ai) window.sporefall.verb(`kill ${e.id}`)
  const me = w.entities.find((e) => e.playerCtl)
  const ward = w.level.complex.wings
    .flatMap(({ rect: r }) => {
      const open = []
      for (let y = r.y; y < r.y + r.h - 1; y++)
        for (let x = r.x; x < r.x + r.w - 3; x++) {
          let clear = true
          for (let dy = 0; dy <= 1; dy++) for (let dx = 0; dx <= 3; dx++) clear &&= !w.level.solid[(y + dy) * w.level.w + x + dx]
          if (clear) open.push({ x: x + 0.5, y: y + 0.5 })
        }
      return open
    })
    .sort((a, b) => Math.hypot(a.x - me.pos.x, a.y - me.pos.y) - Math.hypot(b.x - me.pos.x, b.y - me.pos.y))[0]
  window.sporefall.verb(`teleport ${me.id} ${ward.x} ${ward.y}`)
  me.health.hp = me.health.max = 1e6
  delete me.playerCtl.draft // the hand of cards from the stairs
  window.sporefall.verb(`spawn npc boss ${ward.x + 3} ${ward.y}`)
  window.stage = ward
})
await until(host, 'the entrance', () => window.world.mission.bossRevealed)
await host.evaluate(() => {
  const boss = window.world.entities.find((e) => e.archetype === 'boss')
  boss.speed = 0
  boss.health.hp = boss.health.max * 0.8
  window.world.director.nextLightsAt = 0 // the lights go, and only then the door
})
await until(host, 'the dark', () => window.world.director.dark)

// The lights are out for twelve seconds: stop the clock (it is one for both
// pages) while the friend's page loads, and step it until they are in.
await holdStill(context.clock, host, 200)
const guest = await open('GUEST', 'mode=join&name=Guest')
const inside = () => window.world?.entities?.some((e) => e.playerCtl)
for (let i = 0; !(await guest.evaluate(inside)); i++) {
  if (i > 200) throw new Error('timed out waiting for the guest in the run')
  await context.clock.runFor(1000 / 60)
  await sleep(50)
}
await host.evaluate(() => {
  const friend = window.world.entities.filter((e) => e.playerCtl)[1]
  window.sporefall.verb(`teleport ${friend.id} ${window.stage.x} ${window.stage.y + 1}`)
  friend.health.hp = friend.health.max = 1e6
})

let film = 0
for (let i = 0; i < FILM_S * 60; i++) {
  await context.clock.runFor(1000 / 60)
  await sleep(8)
  if (i % (60 / FPS) !== 0) continue
  const at = String(film++).padStart(5, '0')
  await Promise.all([host.screenshot({ path: join(shots, `host-${at}.png`) }), guest.screenshot({ path: join(shots, `guest-${at}.png`) })])
}

const bar = () => {
  const el = document.querySelector('[data-role="boss-bar"]')
  return !!el && el.style.display !== 'none' && el.getBoundingClientRect().width > 0
}
/** How dark it got: the middle of the darkest frame of the last second, since the
 * brood bites, and a bite washes the whole screen red. */
const light = (who) => {
  const at = (n) => execFileSync('ffmpeg', ['-loglevel', 'error', '-i', join(shots, `${who}-${String(n).padStart(5, '0')}.png`), '-vf', 'crop=400:200:120:200,scale=1:1:flags=area,format=gray', '-f', 'rawvideo', '-'])[0]
  return Math.min(...Array.from({ length: FPS }, (_, i) => at(film - 1 - i)))
}
const bars = [await host.evaluate(bar), await guest.evaluate(bar)]
const lights = [light('host'), light('guest')]
console.log(`[late] boss bar: host ${bars[0]}, latecomer ${bars[1]}; brightness: host ${lights[0]}, latecomer ${lights[1]}`)
if (!bars[0]) errors.push('no boss bar on the host: badly staged')
if (!(await host.evaluate(() => !!window.world.director.dark))) errors.push('the lights are back on: badly staged')
if (!bars[1]) errors.push('the latecomer has no boss bar')
if (lights[1] > lights[0] * 1.3) errors.push(`the latecomer stands in a lit room: ${lights[1]} against ${lights[0]}`)
await browser.close()

const mp4 = join(OUT, `${NAME}.mp4`)
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error',
  ...['host', 'guest'].flatMap((who) => ['-framerate', String(FPS), '-i', join(shots, `${who}-%05d.png`)]),
  '-filter_complex', '[0:v][1:v]hstack', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
])
console.log(`[late] ${film} frames a side -> ${mp4}`)
for (const e of errors) console.log(`  FAIL: ${e}`)
if (errors.length) process.exit(1)
