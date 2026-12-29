/**
 * Five grenades, five presses, one long burst of fire, on a phone. The thumb leans
 * on the aim stick, which is also the trigger, and never quite lets go: three times
 * it hops over to THROW and straight back, and twice a second finger does the
 * reaching while it stays where it is. Every press must throw.
 *
 * The real build with real touches, on a fake clock: 60 frames to the second on any
 * machine, one screenshot every other frame.
 *
 *   BASE_URL=http://127.0.0.1:4990 node e2e/feature-throw-while-firing.mjs
 *
 * THROW_NAME names the film.
 * E2E_CHROMIUM: a browser already on the box, where playwright's own is not.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { BASE, OUT, holdStill } from './lib.mjs'

const NAME = process.env.THROW_NAME ?? 'throw-while-firing'
const FPS = 30
const GRENADES = 5
const shots = join(OUT, `frames-${NAME}`)
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })

const world = JSON.parse(readFileSync(new URL('../src/game/__fixtures__/combat-stage.json', import.meta.url), 'utf8'))
const me = world.entities.find((e) => e.playerCtl)
Object.assign(me, { pos: { x: 6, y: 11 }, prevPos: { x: 6, y: 11 }, facing: 0 })
me.loadout.inventory.push({ itemId: 'grenade', qty: GRENADES })
// The mutants are big ones tonight: they live to see the fifth grenade.
for (const e of world.entities) e.health.hp = e.health.max = 900

const browser = await chromium.launch({ headless: true, executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const context = await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true })
await context.clock.install()
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(`${BASE}/?mode=solo&e2e=1&world=@inline`, { waitUntil: 'load' })
await page.waitForFunction(() => typeof window.__loadWorld === 'function')
await page.evaluate((w) => window.__loadWorld(w), world)
for (let i = 0; i < 400 && !(await page.evaluate(() => window.world?.tick > 5)); i++) await sleep(50)
await holdStill(context.clock, page, 500)

const cdp = await context.newCDPSession(page)
const button = await page.getByText(/^THROW/).boundingBox()
const THROW = { x: button.x + button.width / 2, y: button.y + button.height / 2, id: 2 }
const STICK = { x: 560, y: 250, id: 1 }
const PULLED = { ...STICK, x: STICK.x + 45 }
/** Fingers on the glass, and a ring under each so that the film shows them. */
const touch = async (type, points) => {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points })
}
const rings = (points) => page.evaluate((at) => {
  for (const old of document.querySelectorAll('[data-finger]')) old.remove()
  for (const { x, y } of at) {
    const ring = document.createElement('div')
    ring.dataset.finger = ''
    ring.style.cssText = `position:fixed;left:${x - 17}px;top:${y - 17}px;width:34px;height:34px;border-radius:50%;background:#ffd84a55;border:2px solid #ffd84a;z-index:99;pointer-events:none`
    document.body.append(ring)
  }
}, points)

const pull = async () => {
  await touch('touchStart', [STICK])
  await touch('touchMove', [PULLED])
  await rings([PULLED])
}
const beats = [[10, pull]]
/** The thumb hops off the trigger, onto THROW and back: a fifth of a second. */
const hop = (at) => beats.push(
  [at, async () => { await touch('touchEnd', []); await rings([]) }],
  [at + 4, async () => { await touch('touchStart', [THROW]); await rings([THROW]) }],
  [at + 10, async () => { await touch('touchEnd', []); await rings([]) }],
  [at + 13, pull],
)
/** The other hand comes over and taps, and the thumb never moves. */
const reach = (at) => beats.push(
  [at, async () => { await touch('touchStart', [PULLED, THROW]); await rings([PULLED, THROW]) }],
  // DevTools can only lift every finger at once: the thumb is back before the game looks.
  [at + 6, async () => { await touch('touchEnd', []); await pull() }],
)
const PRESSES = [70, 163, 250, 341, 432]
hop(PRESSES[0])
hop(PRESSES[1])
hop(PRESSES[2])
reach(PRESSES[3])
reach(PRESSES[4])

const bag = () => page.evaluate(() => window.world.entities.find((e) => e.playerCtl).loadout.inventory.find((s) => s.itemId === 'grenade')?.qty ?? 0)
const left = []
let film = 0
for (let i = 0; i < 540; i++) {
  for (const [at, act] of beats) if (at === i) await act()
  await context.clock.runFor(1000 / 60)
  await sleep(8)
  if (PRESSES.some((at) => i === at + 40)) left.push(await bag())
  if (i % (60 / FPS) === 0) await page.screenshot({ path: join(shots, `${String(film++).padStart(5, '0')}.png`) })
}
await browser.close()

console.log(`[throw] grenades left after each press: ${left.join(', ')}`)
left.forEach((n, k) => {
  if (n !== GRENADES - 1 - k) errors.push(`press ${k + 1} left ${n} in the bag, not ${GRENADES - 1 - k}`)
})
const mp4 = join(OUT, `${NAME}.mp4`)
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(shots, '%05d.png'),
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4])
console.log(`[throw] ${film} frames -> ${mp4}`)
for (const e of errors) console.log(`  FAIL: ${e}`)
if (errors.length) process.exit(1)
