/**
 * Everybody in the tank room gets hit, on a poor line: a host page and a guest
 * page side by side. The two players shoot at a brute and a breacher who are
 * past caring, and a pair of acolytes shoot back.
 *
 * Both pages are the real build over ?transport=tabs, run in lockstep on a fake
 * clock: 60 frames to the second on any machine, one screenshot a frame for the
 * fight. Every letter between them is held up a while, by a different amount each time but
 * the same amounts every run. A struck body turns white and flinches; it fails
 * if one did on the host's phone and not on the friend's, or the other way
 * round. Then the crew dies and goes again. It also fails if the friend ever
 * reads, on a floor they are standing on, that they are connecting, or that the
 * run they have just begun is over.
 *
 * A body struck again before the white has faded was struck twice, however long the
 * one white looks: every blow sets anew when the white ends, so those are counted.
 * A poor line can bring two blows close enough for that, on the friend's phone alone.
 *
 *   BASE_URL=http://127.0.0.1:4990 node e2e/coop-flinch.mjs
 *
 * FLINCH_NAME names the output, a film and a .json of who was white in every
 * frame, and until when. LINE_MS="60,90" is the hold-up and what luck adds to it. E2E_CHROMIUM:
 * a browser already on the box, where playwright's own is not.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { BASE, OUT } from './lib.mjs'

const NAME = process.env.FLINCH_NAME ?? 'coop-flinch'
const [LAG, LUCK] = (process.env.LINE_MS ?? '60,90').split(',').map(Number)
const ROOM = `flinch-${process.pid}`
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

const browser = await chromium.launch({ headless: true, executablePath: process.env.E2E_CHROMIUM })
const context = await browser.newContext({ viewport: { width: 640, height: 480 } })
await context.clock.install()
const errors = []
const open = async (who, query, dice) => {
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(`${who}: ${e}`))
  // The poor line: nothing is lost and nothing overtakes, as on Bluetooth.
  await page.addInitScript(({ LAG, LUCK, dice }) => {
    const post = BroadcastChannel.prototype.postMessage
    let last = 0
    const line = []
    window.__poorLine = false
    BroadcastChannel.prototype.postMessage = function (msg) {
      if (!window.__poorLine) return post.call(this, msg)
      dice = (dice * 1664525 + 1013904223) >>> 0
      last = Math.max(last, Date.now() + LAG + (dice / 2 ** 32) * LUCK)
      // First in, first out, whatever a timer makes of a fraction of a millisecond.
      line.push(msg)
      setTimeout(() => post.call(this, line.shift()), last - Date.now())
    }
  }, { LAG, LUCK, dice })
  await page.goto(`${BASE}/?transport=tabs&room=${ROOM}&${query}`, { waitUntil: 'load' })
  return page
}
const host = await open('HOST', 'mode=host&draft=off&debug&zoom=2.5&seed=424242&name=Host', 1)
const guest = await open('GUEST', 'mode=join&zoom=2.5&name=Guest', 2)
/** Frames in which the friend, standing on a floor, was told something untrue. */
await guest.evaluate(() => {
  window.__untrue = { connecting: 0, over: 0 }
  const look = () => {
    requestAnimationFrame(look)
    const me = window.world?.entities?.find((e) => e.playerCtl?.playerId === 1)
    if (!me) return
    const says = document.body.innerText
    if (says.includes('Connecting…')) window.__untrue.connecting++
    // The new run starts at the airlock, some way from where the last one ended.
    const from = window.__fell
    if (from && Math.hypot(me.pos.x - from.x, me.pos.y - from.y) > 3 && says.includes('YOU GOT ROLLED')) window.__untrue.over++
  }
  look()
})
await until(host, 'the guest in the lobby', () => document.querySelectorAll('#players > div').length >= 2)
await host.getByRole('button', { name: 'Start game' }).click()
await until(host, 'the host world', () => window.world?.tick > 30)
await until(guest, 'the guest world', () => window.world?.entities?.length > 1)

// One clock for both pages: they share a context, and to run it for each in turn
// is to run it twice. On a busy machine the second ahead can be gone by the time it
// is asked for, and a clock is not stopped in the past: ask again, further on.
for (let ahead = 1000; ; ahead *= 2) {
  try {
    await context.clock.pauseAt((await host.evaluate(() => Date.now())) + ahead)
    break
  } catch (e) {
    if (ahead > 8000) throw e
  }
}
const step = async () => {
  await context.clock.runFor(1000 / 60)
  await sleep(8)
}

// The tank room by the airlock, emptied but for four who will not fall down.
await host.evaluate(() => {
  const w = window.world
  const { verb } = window.sporefall
  const [x, y] = [8, 53]
  for (const e of w.entities) if (e.ai) verb(`kill ${e.id}`)
  const players = w.entities.filter((e) => e.playerCtl).sort((a, b) => a.playerCtl.playerId - b.playerCtl.playerId)
  players.forEach((p, i) => {
    p.health.hp = p.health.max = 100_000
    verb(`teleport ${p.id} ${x + 1} ${y + 1 + 1.75 * i}`)
  })
  for (const [who, dx, dy, gun] of [['brute', 4, 1], ['breacher', 4, 2.75], ['acolyte', 6, 0, 'rivetDriver'], ['acolyte', 6, 3.6, 'rivetDriver']]) {
    const known = new Set(w.entities.map((e) => e.id))
    verb(`spawn npc ${who} ${x + dx} ${y + dy}`)
    const e = w.entities.find((b) => !known.has(b.id))
    e.health.hp = e.health.max = 100_000
    e.speed = 0
    e.ai.dormant = true // nobody fires until both films are rolling
    if (gun) {
      e.combat.weapon = gun
      e.ai.mode = 'aggro'
      e.ai.targetId = players[known.size % 2].id
    }
  }
})
for (const p of [host, guest]) await p.evaluate(() => void (window.__poorLine = true))
for (let i = 0; i < 60; i++) await step()

/** Who is white this frame, as this phone draws them, and until which of its ticks:
 * every blow sets that anew. */
const white = () => Object.fromEntries(window.world.entities
  .filter((e) => (e.status?.hitFlashUntil ?? 0) > window.world.tick && e.health)
  .map((e) => [e.id, { who: `${e.archetype}${e.playerCtl?.playerId ?? ''}`, until: e.status.hitFlashUntil }]))
await host.mouse.move(600, 240)
await guest.mouse.move(600, 240)
const seen = { host: [], guest: [] }
let film = 0
const FIGHT = 8 * 60
for (let i = 0; i < FIGHT + 30; i++) {
  if (i === 20) for (const p of [host, guest]) await p.keyboard.down('Space')
  if (i === 20) await host.evaluate(() => { for (const e of window.world.entities) if (e.ai?.targetId !== undefined) e.ai.dormant = false })
  if (i === FIGHT - 60) for (const p of [host, guest]) await p.keyboard.up('Space')
  if (i === FIGHT - 60) await host.evaluate(() => { for (const e of window.world.entities) if (e.ai) e.ai.dormant = true })
  await step()
  const at = String(film++).padStart(5, '0')
  for (const [who, page] of [['host', host], ['guest', guest]]) seen[who].push(await page.evaluate(white))
  await Promise.all([host.screenshot({ path: join(shots, `host-${at}.png`) }), guest.screenshot({ path: join(shots, `guest-${at}.png`) })])
}
const flashes = (frames) => {
  const n = {}
  for (const f of frames)
    for (const [id, { who, until }] of Object.entries(f)) {
      n[id] ??= { who, n: 0 }
      if (until !== n[id].until) Object.assign(n[id], { until, n: n[id].n + 1 })
    }
  return n
}
const [struck, told] = [flashes(seen.host), flashes(seen.guest)]
for (const id of new Set([...Object.keys(struck), ...Object.keys(told)])) {
  const [a, b] = [struck[id]?.n ?? 0, told[id]?.n ?? 0]
  console.log(`[flinch] ${(struck[id] ?? told[id]).who}: went white ${a} times on the host's phone, ${b} on the friend's`)
  if (a !== b) errors.push(`${(struck[id] ?? told[id]).who} went white ${a} times, and the friend saw ${b}`)
}
for (const who of ['player0', 'player1', 'brute', 'breacher']) if (!Object.values(struck).some((s) => s.who === who)) errors.push(`${who} was never hit: the fight is badly staged`)

// The crew dies, all of it, and goes again.
await host.evaluate(() => { window.world.gameOver = true })
for (let i = 0; i < 60; i++) await step()
await guest.screenshot({ path: join(OUT, `${NAME}-over.png`) })
await guest.evaluate(() => { window.__fell = { ...window.world.entities.find((e) => e.playerCtl?.playerId === 1).pos } })
await host.getByRole('button', { name: 'Run it back' }).click()
for (let i = 0; i < 60; i++) {
  await step()
  await guest.screenshot({ path: join(shots, `again-${String(i).padStart(2, '0')}.png`) })
}
const untrue = await guest.evaluate(() => window.__untrue)
console.log(`[flinch] frames the friend was told, on their floor, "Connecting…": ${untrue.connecting}; that the new run was over: ${untrue.over}`)
if (untrue.connecting) errors.push(`${untrue.connecting} frames of "Connecting…"`)
if (untrue.over) errors.push(`${untrue.over} frames of the last run's end over the new one`)
await browser.close()

writeFileSync(join(OUT, `${NAME}.json`), JSON.stringify(seen))
const mp4 = join(OUT, `${NAME}.mp4`)
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error',
  ...['host', 'guest'].flatMap((who) => ['-framerate', String(FPS), '-i', join(shots, `${who}-%05d.png`)]),
  '-filter_complex', '[0:v][1:v]hstack', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
])
console.log(`[flinch] ${film} frames a side -> ${mp4}`)
for (const e of errors) console.log(`  FAIL: ${e}`)
if (errors.length) process.exit(1)
