/**
 * What is in everyone's hands, on both phones, down to what has been fitted to
 * it: a host page and a guest page through one fight, side by side. Two raiders
 * with guns, one with a lance and one with nothing but its horns come for the pair. Then it goes quiet and the
 * weapons go home, and at last the host wanders off to look at something, and
 * the guest's arrow should say who went.
 *
 * Both pages are the real build over ?transport=tabs, run in lockstep on a fake
 * clock: 60 frames to the second on any machine, one screenshot every other
 * frame. It fails if the two phones ever disagree about who holds what, or if
 * the guest misses a single swing or shot of the fight. The tabs link is too slow
 * for every snapshot, so it only sees them all if none is thrown away with one.
 *
 *   BASE_URL=http://127.0.0.1:4990 node e2e/coop-arms.mjs
 *
 * ARMS_NAME names the output. E2E_CHROMIUM: a browser already on the box, where
 * playwright's own is not.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { BASE, OUT } from './lib.mjs'

const NAME = process.env.ARMS_NAME ?? 'coop-arms'
const ROOM = `arms-${process.pid}`
const FPS = 30
/** The fight, the quiet after it, and the walk. */
const [FIGHT_S, QUIET_S, WALK_S] = [5, 6, 1]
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
// company across it.
await host.evaluate(() => {
  const w = window.world
  const { verb } = window.sporefall
  const [x, y] = [8, 53]
  for (const e of w.entities) if (e.ai) verb(`kill ${e.id}`)
  const players = w.entities.filter((e) => e.playerCtl).sort((a, b) => a.playerCtl.playerId - b.playerCtl.playerId)
  players.forEach((p, i) => {
    p.health.hp = p.health.max = 100_000
    verb(`teleport ${p.id} ${x + 1} ${y + 1 + 1.75 * i}`)
    verb(`addMod ${p.id} ${['frost', 'rapid'][i]} 2`)
  })
  for (const [who, dx, dy, weapon, mod] of [
    ['drowner', 6, 0, undefined, 'pierce'],
    ['acolyte', 6, 3, 'scatterFunnel'],
    ['breacher', 4, 1],
    ['brute', 5, 2],
  ]) {
    const known = new Set(w.entities.map((e) => e.id))
    verb(`spawn npc ${who} ${x + dx} ${y + dy}`)
    const e = w.entities.find((b) => !known.has(b.id))
    if (weapon) e.combat.weapon = weapon
    if (mod) verb(`addMod ${e.id} ${mod}`)
    e.health.hp = e.health.max = 100_000
    e.ai.mode = 'aggro'
    e.ai.targetId = players[1].id
    e.ai.lastKnownTargetPos = { ...players[1].pos }
  }
})

const hands = () => {
  const fitted = (e) => (e.loadout?.inventory.find((s) => s.itemId === e.combat.weapon)?.mods ?? []).map((m) => ` +${m.id} x${m.stacks}`).join('')
  return Object.fromEntries(window.world.entities.filter((e) => e.combat).map((e) => [e.id, `${e.archetype}${e.playerCtl ? e.playerCtl.playerId : ''} ${e.combat.weapon}${fitted(e)}`]))
}
// Aim east from the off: a gun shows best from the side.
await host.mouse.move(600, 240)
/** Every blow, frame by frame, as each phone knows it: on the host a cooldown
 * that rose, on the guest a strike it was told of. */
for (const [page, sign] of [[host, 'cooldown'], [guest, 'told']])
  await page.evaluate((how) => {
    const last = new Map()
    window.__blows = {}
    const look = () => {
      for (const e of window.world.entities) {
        const now = how === 'told' ? e.struckShown : e.combat?.cooldown
        if (now === undefined) continue
        const was = last.get(e.id)
        if (how === 'told' ? now !== was : now > (was ?? Infinity)) {
          const who = `${e.archetype}${e.playerCtl?.playerId ?? ''}`
          window.__blows[who] = (window.__blows[who] ?? 0) + 1
        }
        last.set(e.id, now)
      }
      requestAnimationFrame(look)
    }
    look()
  }, sign)
const blows = (page) => page.evaluate(() => window.__blows)
let film = 0
const total = (FIGHT_S + QUIET_S + WALK_S) * 60
for (let i = 0; i < total; i++) {
  // Both hold fire for a moment, then the host opens fire east and the friend joins in.
  if (i === 45) await host.keyboard.down('Space')
  if (i === 90) await guest.keyboard.down('Space')
  if (i === 240) for (const p of [host, guest]) await p.keyboard.up('Space')
  // The company stands down before it leaves: the last blow is still on its way.
  if (i === FIGHT_S * 60 - 15) await host.evaluate(() => {
    for (const e of window.world.entities) if (e.ai) e.ai.dormant = true
  })
  if (i === FIGHT_S * 60) await host.evaluate(() => {
    // Whoever the brute shoved about is stood back up in the middle, to put the gun away in peace.
    for (const e of window.world.entities) {
      if (e.ai) window.sporefall.verb(`kill ${e.id}`)
      if (e.playerCtl) window.sporefall.verb(`teleport ${e.id} 11 ${55.5 - 1.5 * e.playerCtl.playerId}`)
    }
  })
  if (i === (FIGHT_S + QUIET_S) * 60) await host.evaluate(() => {
    window.sporefall.verb(`teleport ${window.world.entities.find((e) => e.playerCtl?.playerId === 0).id} 24 53`)
  })
  await step()
  if (i % (60 / FPS) !== 0) continue
  const at = String(film++).padStart(5, '0')
  await Promise.all([host.screenshot({ path: join(shots, `host-${at}.png`) }), guest.screenshot({ path: join(shots, `guest-${at}.png`) })])
  if (i % 60 === 30) {
    const [mine, theirs] = await Promise.all([host.evaluate(hands), guest.evaluate(hands)])
    for (const [id, what] of Object.entries(theirs)) if (mine[id] !== undefined && mine[id] !== what) errors.push(`${(i / 60).toFixed(1)}s: the host says "${mine[id]}", the guest "${what}"`)
    if (i === 90) console.log(`[arms] in hand, on the guest: ${Object.values(theirs).join(', ')}`)
  }
}
const [made, told] = [await blows(host), await blows(guest)]
const all = (o) => Object.values(o).reduce((a, b) => a + b, 0)
console.log(`[arms] blows: ${all(made)} on the host, ${all(told)} seen by the guest (${Object.entries(made).map(([who, n]) => `${who} ${told[who] ?? 0}/${n}`).join(', ')})`)
for (const who of ['player0', 'player1', 'drowner', 'brute']) if (!made[who]) errors.push(`${who} never struck: the fight is badly staged`)
for (const [who, n] of Object.entries(made)) if (told[who] !== n) errors.push(`${who} struck ${n} times, and the guest saw ${told[who] ?? 0}`)
await browser.close()

const mp4 = join(OUT, `${NAME}.mp4`)
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error',
  ...['host', 'guest'].flatMap((who) => ['-framerate', String(FPS), '-i', join(shots, `${who}-%05d.png`)]),
  '-filter_complex', '[0:v][1:v]hstack', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
])
console.log(`[arms] ${film} frames a side -> ${mp4}`)
for (const e of errors) console.log(`  FAIL: ${e}`)
if (errors.length) process.exit(1)
