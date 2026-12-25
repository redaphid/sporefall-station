/**
 * What the friend sees: a host page and a guest page through one fight, side by
 * side. A wounded raid falls back to its Bog Mender while a mutant runs about on
 * fire and another gropes through spore. Both phones should wear the same marks:
 * the green cross, the ring at the medic's feet, "!!" and the slashed eye.
 *
 * Both pages are the real build over ?transport=tabs, run in lockstep on a fake
 * clock: 60 frames to the second on any machine, one screenshot every other
 * frame.
 *
 *   BASE_URL=http://127.0.0.1:4990 node e2e/coop-marks.mjs
 *
 * MARKS_NAME names the output. E2E_CHROMIUM: a browser already on the box, where
 * playwright's own is not.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { BASE, OUT } from './lib.mjs'

const NAME = process.env.MARKS_NAME ?? 'coop-marks'
const ROOM = `marks-${process.pid}`
const FPS = 30
const SCENE_S = 9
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
const host = await open('HOST', 'mode=host&draft=off&debug&zoom=1.25&seed=424242&name=Host')
const guest = await open('GUEST', 'mode=join&zoom=1.25&name=Guest')
await until(host, 'the guest in the lobby', () => document.querySelectorAll('#players > div').length >= 2)
await host.getByRole('button', { name: 'Start game' }).click()
await until(host, 'the host world', () => window.world?.tick > 30)
await until(guest, 'the guest world', () => window.world?.entities?.length > 1)

const now = await host.evaluate(() => Date.now())
for (const p of [host, guest]) await p.clock.pauseAt(Math.max(now, await p.evaluate(() => Date.now())) + 1000)
const step = async () => {
  for (const p of [host, guest]) {
    await p.clock.runFor(1000 / 60)
    await sleep(4)
  }
}

// The tank room by the airlock, emptied: the players along its west wall, the
// raid's medic across the room with its grunts up front, one mutant breathing spore, and one for the host to set alight.
await host.evaluate(() => {
  const w = window.world
  const { verb } = window.sporefall
  const [x, y] = [8, 53]
  for (const e of w.entities) if (e.ai) verb(`kill ${e.id}`)
  const players = w.entities.filter((e) => e.playerCtl).sort((a, b) => a.playerCtl.playerId - b.playerCtl.playerId)
  players.forEach((p, i) => {
    p.health.hp = p.health.max = 100_000
    verb(`teleport ${p.id} ${x} ${y + 2 * i}`)
  })
  players[0].loadout.inventory.push({ itemId: 'phosphorHose', qty: 60 })
  players[0].loadout.activeSlot = players[0].loadout.inventory.length - 1
  players[0].combat.weapon = 'phosphorHose'
  const spawn = (who, dx, dy) => {
    const known = new Set(w.entities.map((e) => e.id))
    verb(`spawn npc ${who} ${x + dx} ${y + dy}`)
    return w.entities.find((e) => !known.has(e.id))
  }
  const at = { x: x + 7, y: y + 2 }
  const mark = { ...players[1].pos }
  w.groups ??= { seq: 0, list: [] }
  const id = ++w.groups.seq
  const raid = [spawn('mender', 7, 2), spawn('drowner', 5, 3), spawn('drowner', 4, 2)]
  w.groups.list.push({ id, kind: 'raid', strategy: 'assault', phase: 'attack', since: w.tick, size: raid.length, rally: at, targetId: players[1].id, mark, markAt: w.tick })
  raid.forEach((e, i) => {
    e.ai.group = { id, role: i === 0 ? 'medic' : 'grunt' }
    e.ai.mode = 'aggro'
    e.ai.targetId = players[1].id
    e.ai.lastKnownTargetPos = { ...mark }
  })
  const blind = spawn('mutant', 2, 3)
  blind.fx = { spore: { until: w.tick + 240 } }
  spawn('mutant', 4, 0)
})

// Steady aim east until the near mutant catches, then hands off.
await host.mouse.move(600, 240)
let film = 0
let lit = false
for (let i = 0; i < SCENE_S * 60; i++) {
  if (i === 30) await host.keyboard.down('Space')
  // The grunts are at blows by now. They think better of it.
  if (i === 100) await host.evaluate(() => {
    for (const e of window.world.entities) if (e.ai?.group?.role === 'grunt') e.health.hp = Math.ceil(e.health.max * 0.25)
  })
  if (i > 30 && !lit) {
    lit = await host.evaluate(() => window.world.entities.some((e) => e.ai && e.fx?.burning))
    if (lit) await host.keyboard.up('Space')
  }
  await step()
  if (i % (60 / FPS) !== 0) continue
  const at = String(film++).padStart(5, '0')
  await Promise.all([host.screenshot({ path: join(shots, `host-${at}.png`) }), guest.screenshot({ path: join(shots, `guest-${at}.png`) })])
}
console.log(lit, JSON.stringify(await host.evaluate(() => window.world.entities.filter((e) => e.ai && !e.dead).map((e) => [e.id, e.archetype, e.ai.goal, e.ai.healing, e.health.hp, e.pos.x.toFixed(1), e.pos.y.toFixed(1), Object.keys(e.fx ?? {}).join()]))))
await browser.close()

const mp4 = join(OUT, `${NAME}.mp4`)
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error',
  ...['host', 'guest'].flatMap((who) => ['-framerate', String(FPS), '-i', join(shots, `${who}-%05d.png`)]),
  '-filter_complex', '[0:v][1:v]hstack', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
])
console.log(`[marks] ${film} frames a side -> ${mp4}`)
for (const e of errors) console.log(`  FAIL: ${e}`)
if (errors.length) process.exit(1)
