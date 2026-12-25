/**
 * Nobody told the friend. Two phones: the friend goes down, dies for good, and
 * the host plays on. The friend's own screen must say so every step of the way,
 * where it used to let them walk about as a ghost.
 *
 * Both pages are the real build over ?transport=tabs, on a fake clock.
 *
 *   BASE_URL=http://127.0.0.1:4990 node e2e/coop-out.mjs
 *
 * OUT_NAME names the output. E2E_CHROMIUM: a browser already on the box, where
 * playwright's own is not.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { BASE, OUT } from './lib.mjs'

const NAME = process.env.OUT_NAME ?? 'coop-out'
const ROOM = `out-${process.pid}`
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
const host = await open('HOST', 'mode=host&draft=off&seed=7&name=Host')
const guest = await open('GUEST', 'mode=join&name=Guest')
const both = [['host', host], ['guest', guest]]
await until(host, 'the guest in the lobby', () => document.querySelectorAll('#players > div').length >= 2)
await host.getByRole('button', { name: 'Start game' }).click()
await until(host, 'the host world', () => window.world?.tick > 30)
await until(guest, 'the guest world', () => window.world?.entities?.length > 1)

/** A quiet floor: whoever goes down here goes down because we said so. */
const quiet = () =>
  host.evaluate(() => {
    for (const e of window.world.entities) {
      if (e.ai) window.sporefall.verb(`kill ${e.id}`)
      if (e.playerCtl) delete e.playerCtl.draft
    }
  })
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
/** What a phone's run-over screen says, or null while it is not up. */
const read = (page) =>
  page.evaluate(() => {
    const [title, line] = ['#headline', '#stats'].map((id) => document.querySelector(id))
    return title.parentElement.style.display === 'none' ? null : `${title.textContent}: ${line.textContent}`
  })
const expect = async (what, wanted) => {
  for (const [i, [who, page]] of both.entries()) {
    const said = await read(page)
    console.log(`[out] ${what}: ${who} ${JSON.stringify(said)} (frame ${film - 1})`)
    if (wanted[i] === null ? said !== null : !said?.includes(wanted[i])) errors.push(`${what}: the ${who} reads ${JSON.stringify(said)}, wanted ${JSON.stringify(wanted[i])}`)
  }
}

await quiet()
await context.clock.pauseAt((await host.evaluate(() => Date.now())) + 1000)
await roll(0.5)

// 1. The friend goes down, with the host too far off to help.
await host.evaluate(() => {
  const w = window.world
  const [h, f] = w.entities.filter((e) => e.playerCtl)
  w.revivesLeft = 1
  const { solid, w: wide } = w.level
  const [x, y] = [Math.floor(h.pos.x), Math.floor(h.pos.y)]
  const far = [[4, 0], [-4, 0], [0, 4], [0, -4], [3, 0], [-3, 0], [0, 3], [0, -3]].find(([dx, dy]) => !solid[(y + dy) * wide + x + dx])
  window.sporefall.verb(`teleport ${f.id} ${x + far[0] + 0.5} ${y + far[1] + 0.5}`)
  f.health.iframes = 0
  f.playerCtl.downed = { bleedTicks: 900, reviveProgress: 0 }
  f.health.hp = 0
})
await roll(2)
await expect('the friend is down', [null, 'A teammate can get you up'])

// 2. No revives left, and nobody came: dead for good.
await host.evaluate(() => {
  const f = window.world.entities.filter((e) => e.playerCtl)[1]
  f.dead = true
})
await roll(1)
await expect('the friend is dead', [null, 'Nobody can revive you now'])
await guest.keyboard.down('KeyD')
await roll(1.5)
await guest.keyboard.up('KeyD')
await context.clock.resume()

// 3. The host goes on without them.
await host.evaluate(() => {
  const w = window.world
  w.mission.complete = w.mission.exitUnlocked = true
  const h = w.entities.find((e) => e.playerCtl)
  window.sporefall.verb(`teleport ${h.id} ${w.level.exit.x + 0.5} ${w.level.exit.y + 0.5}`)
})
await until(host, 'floor 2', () => window.world.floor === 2)
await quiet()
await sleep(700)
await context.clock.pauseAt((await host.evaluate(() => Date.now())) + 500)
await roll(1.5)
await expect('a floor later', [null, 'Nobody can revive you now'])

// 4. Then the host goes too, and is told the truth as well: nobody is left.
await host.evaluate(() => {
  const w = window.world
  w.entities.find((e) => e.playerCtl).dead = true
})
await roll(1.5)
await expect('the last of them', ['Made it to floor 2', 'Made it to floor 2'])
await browser.close()

const mp4 = join(OUT, `${NAME}.mp4`)
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error',
  ...['host', 'guest'].flatMap((who) => ['-framerate', String(FPS), '-i', join(shots, `${who}-%05d.png`)]),
  '-filter_complex', '[0:v][1:v]vstack', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
])
console.log(`[out] ${film} frames a side -> ${mp4}`)
for (const e of errors) console.log(`  FAIL: ${e}`)
if (errors.length) process.exit(1)
