/**
 * A friend on a poor line watches the host go up and down the causeway: a host
 * page and a guest page side by side. The host walks, turns about, stops short,
 * and rolls; the friend only stands and watches. Then the host rolls once more
 * just as the line goes dead for half a second.
 *
 * Both pages are the real build over ?transport=tabs, run in lockstep on a fake
 * clock: 60 frames to the second on any machine, one screenshot every other
 * frame. Every letter between them is held up a while, by a different amount
 * each time but the same amounts every run. It fails if the friend ever sees
 * the host run at a pace no legs have, step backwards mid-stride, stand where
 * they have not yet been, or be in one place and then another without the way
 * between.
 *
 *   BASE_URL=http://127.0.0.1:4990 node e2e/coop-glide.mjs
 *
 * GLIDE_NAME names the output, a film and a .json of where both phones had the
 * host in every frame. LINE_MS="60,150" is the hold-up and what luck adds to
 * it. E2E_CHROMIUM: a browser already on the box, where playwright's own is not.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { BASE, OUT, holdStill } from './lib.mjs'

const NAME = process.env.GLIDE_NAME ?? 'coop-glide'
const [LAG, LUCK] = (process.env.LINE_MS ?? '60,150').split(',').map(Number)
const ROOM = `glide-${process.pid}`
const FPS = 30
const shots = join(OUT, `frames-${NAME}`)
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })

const until = async (page, what, fn, ms = 40_000) => {
  const t0 = Date.now()
  for (;;) {
    const v = await page.evaluate(fn).catch(() => undefined)
    if (v) return v
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`)
    await sleep(100)
  }
}

const browser = await chromium.launch({ headless: true, executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const context = await browser.newContext({ viewport: { width: 640, height: 480 } })
await context.clock.install()
const errors = []
const open = async (who, query, dice) => {
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(`${who}: ${e}`))
  // The poor line: nothing is lost and nothing overtakes, as on Bluetooth.
  await page.addInitScript(({ LAG, LUCK, dice }) => {
    const luck = () => (dice = (dice * 1664525 + 1013904223) >>> 0) / 2 ** 32
    Math.random = luck // the tabs link rolls for a hold-up of its own
    const post = BroadcastChannel.prototype.postMessage
    let last = 0
    const line = []
    window.__poorLine = false
    BroadcastChannel.prototype.postMessage = function (msg) {
      if (!window.__poorLine) return post.call(this, msg)
      last = Math.max(last, window.__deadUntil ?? 0, Date.now() + LAG + luck() * LUCK)
      // First in, first out, whatever a timer makes of a fraction of a millisecond.
      line.push(msg)
      setTimeout(() => post.call(this, line.shift()), last - Date.now())
    }
  }, { LAG, LUCK, dice })
  await page.goto(`${BASE}/?transport=tabs&room=${ROOM}&${query}`, { waitUntil: 'load' })
  return page
}
const host = await open('HOST', 'mode=host&draft=off&debug&zoom=1.25&seed=424242&name=Host', 1)
const guest = await open('GUEST', 'mode=join&zoom=1.25&name=Guest', 2)
await until(host, 'the guest in the lobby', () => document.querySelectorAll('#players > div').length >= 2)
await host.getByRole('button', { name: 'Start game' }).click()
await until(host, 'the host world', () => window.world?.tick > 30)
await until(guest, 'the guest world', () => window.world?.entities?.length > 1)

// One clock for both pages: they are of one context, and to run it for each of
// them in turn is to run it twice.
await holdStill(context.clock, host, 1000)
const step = async () => {
  await context.clock.runFor(1000 / 60)
  await sleep(8)
}

// The causeway behind the bunkhouse, with everyone sent home. The friend stands
// across it, out of the way.
await host.evaluate(() => {
  const { verb } = window.sporefall
  for (const e of window.world.entities) if (e.ai) verb(`kill ${e.id}`)
  for (const e of window.world.entities) if (e.playerCtl) {
    e.health.hp = e.health.max = 100_000
    verb(`teleport ${e.id} ${e.playerCtl.playerId ? '10 43' : '6 45'}`)
  }
})
for (const p of [host, guest]) await p.evaluate(() => void (window.__poorLine = true))
for (let i = 0; i < 90; i++) await step()

const where = () => {
  const e = window.world.entities.find((b) => b.playerCtl?.playerId === 0)
  return { x: e.pos.x, y: e.pos.y, tick: window.world.tick }
}
const down = (...keys) => async () => { for (const k of keys) await host.keyboard.down(k) }
const up = (...keys) => async () => { for (const k of keys) await host.keyboard.up(k) }
const [EAST, WEST, SHORT, ROLL, DEAD, LENGTH] = [0.5, 3, 5.5, 8, 11, 14]
/** What the host does, by the second they do it in. */
const scenes = [
  [EAST, down('KeyD')],
  [WEST, up('KeyD')],
  [WEST, down('KeyA')],
  [SHORT, up('KeyA')],
  [SHORT + 0.6, down('KeyD')],
  [SHORT + 1, up('KeyD')],
  [SHORT + 1.5, down('KeyD')],
  [SHORT + 1.9, up('KeyD')],
  [ROLL, down('KeyA')],
  [ROLL + 0.5, () => host.keyboard.press('KeyF')],
  [ROLL + 1.5, up('KeyA')],
  [DEAD, down('KeyD')],
  [DEAD + 0.45, () => host.evaluate(() => void (window.__deadUntil = Date.now() + 550))],
  [DEAD + 0.5, () => host.keyboard.press('KeyF')],
  [DEAD + 1.5, up('KeyD')],
]
const trail = []
let film = 0
for (let i = 0; i < LENGTH * 60; i++) {
  for (const [at, act] of scenes) if (Math.round(at * 60) === i) await act()
  await step()
  trail.push({ s: i / 60, host: await host.evaluate(where), guest: await guest.evaluate(where) })
  if (i % (60 / FPS) !== 0) continue
  const at = String(film++).padStart(5, '0')
  await Promise.all([host.screenshot({ path: join(shots, `host-${at}.png`) }), guest.screenshot({ path: join(shots, `guest-${at}.png`) })])
}
await browser.close()

const WALK = 0.15 // tiles in a tick
const ticks = trail.filter((t, i) => i === 0 || t.guest.tick !== trail[i - 1].guest.tick)
const stride = ticks.slice(1).map((t, i) => ({ s: t.s, d: (t.guest.x - ticks[i].guest.x) / (t.guest.tick - ticks[i].guest.tick) }))
const during = (from, to) => stride.filter((t) => t.s >= from && t.s < to).map((t) => t.d)
// The news of a turn is up to a third of a second old, and the drawing eases round it.
for (const [what, from, to, way] of [['walked east', EAST + 0.6, WEST, 1], ['walked west', WEST + 0.8, SHORT, -1]]) {
  const steps = during(from, to).map((d) => d * way)
  const [least, most] = [Math.min(...steps), Math.max(...steps)]
  console.log(`[glide] as the host ${what}, a step is ${WALK}: the friend saw ${least.toFixed(3)} to ${most.toFixed(3)}`)
  if (least < 0) errors.push(`${(-least).toFixed(2)} tiles backwards as they ${what}`)
  if (most > WALK * 2.6) errors.push(`a step of ${most.toFixed(2)} tiles as they ${what}`)
}
// They do catch up at a run, as whoever hears late of a roll must draw it.
const longest = Math.max(...during(DEAD, LENGTH).map(Math.abs))
console.log(`[glide] as the line went dead, the friend saw them go ${longest.toFixed(3)} tiles in a tick`)
if (longest > 0.85) errors.push(`gone from one place and there in another, ${longest.toFixed(1)} tiles off`)
/** How far past everywhere the host had yet been did the friend see them? */
const ahead = Math.max(...trail.map((t, i) => {
  const been = trail.slice(Math.max(0, i - 90), i + 1).map((q) => q.host.x)
  return Math.max(t.guest.x - Math.max(...been), Math.min(...been) - t.guest.x)
}))
console.log(`[glide] at worst, ${ahead.toFixed(3)} tiles past anywhere the host had been`)
if (ahead > 0.6) errors.push(`seen ${ahead.toFixed(2)} tiles past anywhere they had been`)
const ran = Math.max(...trail.map((t) => t.host.x)) - trail[0].host.x
if (ran < 5) errors.push(`they only got ${ran.toFixed(1)} tiles along: the walk is badly staged`)

writeFileSync(join(OUT, `${NAME}.json`), JSON.stringify(trail))
const mp4 = join(OUT, `${NAME}.mp4`)
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error',
  ...['host', 'guest'].flatMap((who) => ['-framerate', String(FPS), '-i', join(shots, `${who}-%05d.png`)]),
  '-filter_complex', '[0:v][1:v]hstack', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
])
console.log(`[glide] ${film} frames a side -> ${mp4}`)
for (const e of errors) console.log(`  FAIL: ${e}`)
if (errors.length) process.exit(1)
