/**
 * Where is it? A host and a guest stand at the hatch, the objective a long way
 * off. Both must have the arrow, pointing the same way; then the guest taps the
 * objective, and the camera goes and looks at it.
 *
 * Both pages are the real build over ?transport=tabs, on a fake clock.
 *
 *   BASE_URL=http://127.0.0.1:4990 node e2e/coop-objective.mjs
 *
 * OBJECTIVE_NAME names the output. E2E_CHROMIUM: a browser already on the box,
 * where playwright's own is not.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { BASE, OUT } from './lib.mjs'

const NAME = process.env.OBJECTIVE_NAME ?? 'coop-objective'
const ROOM = `objective-${process.pid}`
const FPS = 15
const [STAND_S, LOOK_S] = [2, 2]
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
const context = await browser.newContext({ viewport: { width: 640, height: 480 } })
await context.clock.install()
const errors = []
const open = async (who, query) => {
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(`${who}: ${e}`))
  await page.goto(`${BASE}/?transport=tabs&room=${ROOM}&${query}`, { waitUntil: 'load' })
  return page
}
const host = await open('HOST', 'mode=host&draft=off&debug&seed=1&name=Host')
const guest = await open('GUEST', 'mode=join&name=Guest')
await until(host, 'the guest in the lobby', () => document.querySelectorAll('#players > div').length >= 2)
await host.getByRole('button', { name: 'Start game' }).click()
await until(host, 'the host world', () => window.world?.tick > 30)
await until(guest, 'the guest world', () => window.world?.entities?.length > 1)
await context.clock.pauseAt((await host.evaluate(() => Date.now())) + 1000)

let film = 0
const roll = async (seconds) => {
  for (let i = 0; i < seconds * 60; i++) {
    await context.clock.runFor(1000 / 60)
    await sleep(8)
    if (i % (60 / FPS) !== 0) continue
    const at = String(film++).padStart(5, '0')
    await Promise.all([host.screenshot({ path: join(shots, `host-${at}.png`) }), guest.screenshot({ path: join(shots, `guest-${at}.png`) })])
  }
}
/** The arrow at the edge of the screen: what it says and which way it turns. */
const arrow = () => {
  const el = document.querySelector('[data-mission-marker="edge"]')
  if (!el || el.style.display === 'none') return null
  return { says: el.querySelector('[data-edge-label]').textContent, turn: el.querySelector('[data-edge-arrow]').style.transform }
}

await roll(STAND_S)
const [mine, theirs] = [await host.evaluate(arrow), await guest.evaluate(arrow)]
console.log(`[objective] host ${JSON.stringify(mine)}, guest ${JSON.stringify(theirs)}`)
if (!mine) errors.push('no arrow on the host: badly staged')
if (!theirs) errors.push('the guest has no arrow to the objective')
const metres = (a) => Number(a?.says.match(/(\d+)m/)?.[1])
if (mine && theirs && Math.abs(metres(mine) - metres(theirs)) > 3) errors.push(`${mine.says} for the host, ${theirs.says} for the guest`)

await guest.locator('button', { hasText: 'Floor 1' }).first().click()
await roll(0.2)
const row = guest.locator('[data-mission-panel] button').first()
if (await row.count()) await row.click()
else errors.push('nothing to tap in the objective panel')
await roll(LOOK_S)
await browser.close()

const mp4 = join(OUT, `${NAME}.mp4`)
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error',
  ...['host', 'guest'].flatMap((who) => ['-framerate', String(FPS), '-i', join(shots, `${who}-%05d.png`)]),
  '-filter_complex', '[0:v][1:v]hstack', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
])
console.log(`[objective] ${film} frames a side -> ${mp4}`)
for (const e of errors) console.log(`  FAIL: ${e}`)
if (errors.length) process.exit(1)
