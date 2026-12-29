/**
 * A friend on a poor line watches the host dodge: a host page and a guest page
 * side by side. The host rolls right, rolls left with their eyes still on the
 * right, and rolls down the causeway from a standstill.
 *
 * Both pages are the real build over ?transport=tabs, run in lockstep on a fake
 * clock: 60 frames to the second on any machine, one screenshot every other
 * frame. It fails if the friend sees any roll as other than one tumble: started
 * over, cut short, or the wrong way round.
 *
 *   BASE_URL=http://127.0.0.1:4990 node e2e/coop-tumble.mjs
 *
 * TUMBLE_NAME names the output, a film and a .json of how far round both phones
 * had the host in every frame. LINE_MS="60,60" is the hold-up and what luck adds
 * to it. E2E_CHROMIUM: a browser already on the box, where playwright's own is
 * not.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { BASE, OUT, holdStill } from './lib.mjs'

const NAME = process.env.TUMBLE_NAME ?? 'coop-tumble'
const [LAG, LUCK] = (process.env.LINE_MS ?? '60,60').split(',').map(Number)
const ROOM = `tumble-${process.pid}`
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
      last = Math.max(last, Date.now() + LAG + luck() * LUCK)
      line.push(msg)
      setTimeout(() => post.call(this, line.shift()), last - Date.now())
    }
  }, { LAG, LUCK, dice })
  await page.goto(`${BASE}/?transport=tabs&room=${ROOM}&${query}`, { waitUntil: 'load' })
  return page
}
const host = await open('HOST', 'mode=host&draft=off&debug&zoom=2&seed=424242&name=Host', 1)
const guest = await open('GUEST', 'mode=join&zoom=2&name=Guest', 2)
await until(host, 'the guest in the lobby', () => document.querySelectorAll('#players > div').length >= 2)
await host.getByRole('button', { name: 'Start game' }).click()
await until(host, 'the host world', () => window.world?.tick > 30)
await until(guest, 'the guest world', () => window.world?.entities?.length > 1)

await holdStill(context.clock, host, 5000)
const step = async () => {
  await context.clock.runFor(1000 / 60)
  await sleep(8)
}

// The causeway behind the bunkhouse, with everyone sent home.
await host.evaluate(() => {
  const { verb } = window.sporefall
  for (const e of window.world.entities) if (e.ai) verb(`kill ${e.id}`)
  for (const e of window.world.entities) if (e.playerCtl) {
    e.health.hp = e.health.max = 100_000
    verb(`teleport ${e.id} ${e.playerCtl.playerId ? '9 44.5' : '7 46.4'}`)
  }
})
for (const p of [host, guest]) await p.evaluate(() => void (window.__poorLine = true))
for (let i = 0; i < 90; i++) await step()

/** How far round the host is on this screen, in degrees, or -1 on their feet. */
const round = () => {
  const { roll } = window.world.entities.find((b) => b.playerCtl?.playerId === 0).playerCtl
  const { tick } = window.world
  return roll && tick < roll.untilTick ? { deg: Math.round((1 - (roll.untilTick - tick) / 12) * 360), left: roll.dirX < -0.01 } : { deg: -1, left: false }
}
const down = (...keys) => async () => { for (const k of keys) await host.keyboard.down(k) }
const up = (...keys) => async () => { for (const k of keys) await host.keyboard.up(k) }
const LENGTH = 7
/** What happens, by the second it happens in. */
const scenes = [
  [0.5, () => host.mouse.move(600, 230)],
  [0.7, down('KeyD')],
  [0.9, () => host.keyboard.press('KeyF')],
  [1.4, up('KeyD')],
  [2.7, down('KeyA')],
  [2.9, () => host.keyboard.press('KeyF')],
  [3.4, up('KeyA')],
  [5, () => host.keyboard.press('KeyF')],
]
const trail = []
let film = 0
for (let i = 0; i < LENGTH * 60; i++) {
  for (const [at, act] of scenes) if (Math.round(at * 60) === i) await act()
  await step()
  trail.push({ s: i / 60, host: await host.evaluate(round), guest: await guest.evaluate(round) })
  if (i % (60 / FPS) !== 0) continue
  const at = String(film++).padStart(5, '0')
  await Promise.all([host.screenshot({ path: join(shots, `host-${at}.png`) }), guest.screenshot({ path: join(shots, `guest-${at}.png`) })])
}
await browser.close()

/** The rolls one phone drew, each as the degrees of every frame. */
const rolls = (who) => {
  const all = []
  trail.forEach((t, i) => {
    if (t[who].deg < 0) return
    if (i === 0 || trail[i - 1][who].deg < 0) all.push([])
    all.at(-1).push(t[who])
  })
  return all
}
const [theirs, seen] = [rolls('host'), rolls('guest')]
console.log(`[tumble] the host rolled ${theirs.length} times, and the friend saw ${seen.length}`)
if (theirs.length !== 3) errors.push(`the host rolled ${theirs.length} times: badly staged`)
if (seen.length !== theirs.length) errors.push(`the friend saw ${seen.length} rolls of ${theirs.length}`)
seen.forEach((frames, i) => {
  const deg = frames.map((f) => f.deg)
  const over = deg.filter((d, j) => j > 0 && d < deg[j - 1]).length
  console.log(`[tumble] roll ${i + 1}: ${Math.max(...deg)} degrees round at the most, started over ${over} times, ${frames[0].left ? 'left' : 'right'} (the host went ${theirs[i]?.[0].left ? 'left' : 'right'})`)
  if (Math.max(...deg) < 330) errors.push(`roll ${i + 1} got ${Math.max(...deg)} degrees round`)
  if (over) errors.push(`roll ${i + 1} started over ${over} times`)
  if (frames[0].left !== theirs[i]?.[0].left) errors.push(`roll ${i + 1} went round the wrong way`)
})

writeFileSync(join(OUT, `${NAME}.json`), JSON.stringify(trail))
const mp4 = join(OUT, `${NAME}.mp4`)
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error',
  ...['host', 'guest'].flatMap((who) => ['-framerate', String(FPS), '-i', join(shots, `${who}-%05d.png`)]),
  '-filter_complex', '[0:v][1:v]hstack', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
])
console.log(`[tumble] ${film} frames a side -> ${mp4}`)
for (const e of errors) console.log(`  FAIL: ${e}`)
if (errors.length) process.exit(1)
