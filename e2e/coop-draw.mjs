/**
 * Four raiders in turn make up their minds about the friend: a host page and a
 * guest page side by side. Each stands easy a while, then goes for the gun, one
 * from every side of the pair, so the draw is seen in profile, from the front,
 * from behind and at a slant.
 *
 * Both pages are the real build over ?transport=tabs, run in lockstep on a fake
 * clock: 60 frames to the second on any machine, one screenshot every other
 * frame. It fails if the friend has not, on the whole, most of a draw's warning
 * before a first shot, or if any one shot comes with next to none. (The tabs link
 * sometimes sits on a packet for a few ticks, and the shot does not wait for it.)
 *
 *   BASE_URL=http://127.0.0.1:4990 node e2e/coop-draw.mjs
 *
 * DRAW_NAME names the output, a film and a .json of what each phone knew in
 * every frame. E2E_CHROMIUM: a browser already on the box, where playwright's
 * own is not.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { BASE, OUT, holdStill } from './lib.mjs'

const NAME = process.env.DRAW_NAME ?? 'coop-draw'
const ROOM = `draw-${process.pid}`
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
const context = await browser.newContext({ viewport: { width: 640, height: 640 } })
await context.clock.install()
const errors = []
const open = async (who, query, dice) => {
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(`${who}: ${e}`))
  // The tabs link rolls for each hold-up: the same luck every time.
  await page.addInitScript((dice) => void (Math.random = () => (dice = (dice * 1664525 + 1013904223) >>> 0) / 2 ** 32), dice)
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
    verb(`teleport ${e.id} ${e.playerCtl.playerId ? '9 44.6' : '7.6 45.4'}`)
  }
})
// Nothing on the glass: this is about a pair of hands.
for (const p of [host, guest]) await p.addStyleTag({ content: 'body :not(canvas) { visibility: hidden } canvas { visibility: visible }' })
for (let i = 0; i < 60; i++) await step()

/** Where each comes from, and what of them the pair will see. */
const RAIDERS = [
  ['in profile', 11.6, 44.6],
  ['from the front', 9, 42.6],
  ['from behind', 9.1, 46.8],
  ['at a slant', 11, 42.8],
]
/** Seconds one has: easy till the quarrel, then the draw and a few shots. */
const [TURN, QUARREL] = [2.4, 0.8]
const enter = ([, x, y]) => host.evaluate(([x, y]) => {
  const w = window.world
  const { verb } = window.sporefall
  for (const e of w.entities) if (e.ai) verb(`kill ${e.id}`)
  const known = new Set(w.entities.map((e) => e.id))
  verb(`spawn npc drowner ${x} ${y}`)
  const e = w.entities.find((b) => b.ai && !known.has(b.id))
  const friend = w.entities.find((b) => b.playerCtl?.playerId === 1)
  e.health.hp = e.health.max = 100_000
  e.facing = Math.atan2(friend.pos.y - y, friend.pos.x - x)
  Object.assign(e.ai, { mode: 'idle', thinkAt: Infinity })
}, [x, y])
const quarrel = () => host.evaluate(() => {
  const e = window.world.entities.find((b) => b.ai)
  const friend = window.world.entities.find((b) => b.playerCtl?.playerId === 1)
  Object.assign(e.ai, { mode: 'aggro', targetId: friend.id, lastKnownTargetPos: { ...friend.pos }, thinkAt: window.world.tick + 60 })
})
/** What a phone knows of the raider: where, from its own player, whether after
 * somebody, and whether they have fired yet. (Told, not seen: from this close a
 * shot can come and go between two snapshots.) */
const know = (slot) => {
  const { entities } = window.world
  const e = entities.find((b) => b.archetype === 'drowner' && !b.dead)
  const after = e && (e.ai ? e.ai.mode === 'aggro' : e.engagedShown === true)
  const { pos } = entities.find((b) => b.playerCtl?.playerId === slot)
  return { x: e?.pos.x - pos.x, y: e?.pos.y - pos.y, after: !!after, fired: !!e && (e.ai ? e.combat.cooldown > 0 : e.struckShown !== undefined) }
}
const trail = []
let film = 0
for (let i = 0; i < RAIDERS.length * TURN * 60; i++) {
  const [n, at] = [Math.floor(i / (TURN * 60)), i % (TURN * 60)]
  if (at === 0) await enter(RAIDERS[n])
  if (at === QUARREL * 60) await quarrel()
  await step()
  trail.push({ n, at, host: await host.evaluate(know, 0), guest: await guest.evaluate(know, 1) })
  if (i % (60 / FPS) !== 0) continue
  const no = String(film++).padStart(5, '0')
  await Promise.all([host.screenshot({ path: join(shots, `host-${no}.png`) }), guest.screenshot({ path: join(shots, `guest-${no}.png`) })])
}
await browser.close()

const warnings = RAIDERS.map(([how], n) => {
  const turn = trail.filter((t) => t.n === n && t.at >= QUARREL * 60)
  const notice = (who) => {
    const [told, shot] = [turn.find((t) => t[who].after)?.at, turn.find((t) => t[who].fired)?.at]
    if (shot === undefined) errors.push(`${how}: the ${who} never heard a shot: badly staged`)
    return told === undefined ? undefined : Math.round((shot - told) / 2)
  }
  const [mine, theirs] = [notice('host'), notice('guest')]
  console.log(`[draw] ${how}: ${mine} ticks from the quarrel to the first shot on the host, ${theirs ?? 'no word of it'} for the friend`)
  if (!(theirs >= 4)) errors.push(`${how}: the friend had ${theirs === undefined ? 'no' : `${theirs} ticks of`} warning`)
  return theirs ?? 0
})
const usual = warnings.reduce((a, b) => a + b, 0) / warnings.length
if (usual < 11) errors.push(`the friend had ${usual} ticks of warning on the whole, of a draw's 16`)

writeFileSync(join(OUT, `${NAME}.json`), JSON.stringify(trail))
const mp4 = join(OUT, `${NAME}.mp4`)
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error',
  ...['host', 'guest'].flatMap((who) => ['-framerate', String(FPS), '-i', join(shots, `${who}-%05d.png`)]),
  '-filter_complex', '[0:v][1:v]hstack', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
])
console.log(`[draw] ${film} frames a side -> ${mp4}`)
for (const e of errors) console.log(`  FAIL: ${e}`)
if (errors.length) process.exit(1)
