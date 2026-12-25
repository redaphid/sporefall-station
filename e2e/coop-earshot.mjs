/**
 * What the friend hears: a host page and a guest page through one fight, side by
 * side. The host sets off blasts and then the station alarm; the guest stands
 * beside it moving a mouse, which is what used to make its phone go deaf.
 *
 * Both pages are the real build over ?transport=tabs, run in lockstep on a fake
 * clock: 60 frames to the second on any machine, one screenshot every other
 * frame. The counter in the corner is ours: it counts the voices the page's
 * synth really starts.
 *
 *   BASE_URL=http://127.0.0.1:4990 node e2e/coop-earshot.mjs
 *
 * EARSHOT_NAME names the output. EARSHOT_BEFORE=1 records an old build, whose
 * guest is expected to fail, without judging it.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { BASE, OUT } from './lib.mjs'

const NAME = process.env.EARSHOT_NAME ?? 'coop-earshot'
const BEFORE = process.env.EARSHOT_BEFORE === '1'
const ROOM = `earshot-${process.pid}`
const SIZE = { width: 640, height: 480 }
const FPS = 30
const FIGHT_S = 7
const SCENE_S = 12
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

/** Runs in the page before the game: count voices, and show the count. */
const countVoices = (who) => {
  const said = (window.__heard = { voices: 0, banner: false })
  for (const make of ['createOscillator', 'createBufferSource']) {
    const real = AudioContext.prototype[make]
    AudioContext.prototype[make] = function (...args) {
      said.voices++
      return real.apply(this, args)
    }
  }
  addEventListener('DOMContentLoaded', () => {
    const tag = document.createElement('div')
    tag.style.cssText =
      'position:fixed;right:8px;bottom:8px;z-index:99999;padding:6px 12px;font:700 20px monospace;color:#fff;background:#000c;border-radius:6px;pointer-events:none'
    document.body.append(tag)
    const paint = () => {
      if (/STATION ALERT/.test(document.body.innerText)) said.banner = true
      tag.textContent = `${who}  \u266a ${said.voices}`
      requestAnimationFrame(paint)
    }
    paint()
  })
}

// E2E_CHROMIUM: a browser already on the box, where playwright's own is not.
const browser = await chromium.launch({ headless: true, executablePath: process.env.E2E_CHROMIUM })
const context = await browser.newContext({ viewport: SIZE })
await context.clock.install()
const errors = []
const open = async (who, query) => {
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(`${who}: ${e}`))
  await page.addInitScript(countVoices, who)
  await page.goto(`${BASE}/?transport=tabs&room=${ROOM}&${query}`, { waitUntil: 'load' })
  return page
}
const host = await open('HOST', 'mode=host&draft=off&debug&zoom=1.6&seed=424242&name=Host')
const guest = await open('GUEST', 'mode=join&zoom=1.6&name=Guest')
await until(host, 'the guest in the lobby', () => document.querySelectorAll('#players > div').length >= 2)
await host.getByRole('button', { name: 'Start game' }).click()
await until(host, 'the host world', () => window.world?.tick > 30)
await until(guest, 'the guest world', () => window.world?.entities?.length > 1)
await guest.mouse.click(60, 560) // a gesture, so its synth may speak

// The stage: the tank room by the airlock, emptied, with both players along its
// west wall and room on the east side for whoever comes to complain.
const ROOM_AT = { x: 8, y: 53 }
await host.evaluate(({ x, y }) => {
  const w = window.world
  const players = w.entities.filter((e) => e.playerCtl).sort((a, b) => a.playerCtl.playerId - b.playerCtl.playerId)
  for (const e of w.entities) if (e.ai) window.sporefall.verb(`kill ${e.id}`)
  players.forEach((p, i) => {
    p.health.hp = p.health.max = 100_000
    window.sporefall.verb(`teleport ${p.id} ${x} ${y + 2 * i}`)
  })
  window.sporefall.verb(`addMod ${players[0].id} explosive`)
}, ROOM_AT)

// From here the clock is ours. One step is one 60 Hz frame on each page, the
// guest's after the host's packets have crossed, its mouse moving throughout.
const now = await host.evaluate(() => Date.now())
for (const p of [host, guest]) await p.clock.pauseAt(Math.max(now, await p.evaluate(() => Date.now())) + 1000)
let frame = 0
const step = async () => {
  await host.clock.runFor(1000 / 60)
  await sleep(4)
  await guest.mouse.move(460 + 50 * Math.cos(frame / 9), 240 + 50 * Math.sin(frame / 9))
  await guest.clock.runFor(1000 / 60)
  await sleep(4)
  frame++
}
const seconds = async (n, each = async () => {}) => {
  for (let i = 0; i < n * 60; i++) {
    await each(i)
    await step()
    if (i % (60 / FPS) !== 0) continue
    const at = String(film++).padStart(5, '0')
    await Promise.all([host.screenshot({ path: join(shots, `host-${at}.png`) }), guest.screenshot({ path: join(shots, `guest-${at}.png`) })])
  }
}
let film = 0
for (let i = 0; i < 90; i++) await step()
for (const p of [host, guest]) await p.evaluate(() => (window.__heard.voices = 0))

const mutant = (dy) => host.evaluate(({ x, y, dy }) => window.sporefall.verb(`spawn npc mutant ${x + 5} ${y + dy}`), { ...ROOM_AT, dy })
// The host leans on the trigger, east, at whoever comes.
await host.mouse.move(600, 230)
await host.mouse.down()
await seconds(FIGHT_S, async (i) => i % 54 === 0 && (await mutant(((i / 54) % 3) - 1)))
await host.mouse.up()
// Somebody pockets the canister, and the station notices.
await host.evaluate(() => {
  const p = window.world.entities.find((e) => e.playerCtl?.playerId === 0)
  p.loadout.inventory.push({ itemId: 'canister', qty: 1 })
})
await seconds(SCENE_S - FIGHT_S)
const [h, g] = await Promise.all([host, guest].map((p) => p.evaluate(() => window.__heard)))
await browser.close()

const mp4 = join(OUT, `${NAME}.mp4`)
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error',
  ...['host', 'guest'].flatMap((who) => ['-framerate', String(FPS), '-i', join(shots, `${who}-%05d.png`)]),
  '-filter_complex', '[0:v][1:v]hstack', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
])

console.log(`[earshot] host ${JSON.stringify(h)} guest ${JSON.stringify(g)} -> ${mp4}`)
const failures = [...errors]
if (h.voices < 20) failures.push(`the host only heard ${h.voices} sounds: no fight to judge by`)
if (!h.banner) failures.push('the station alarm never went up on the host')
if (g.voices < h.voices * 0.8) failures.push(`the guest heard ${g.voices} sounds to the host's ${h.voices}`)
if (!g.banner) failures.push('the guest never saw STATION ALERT')
for (const f of failures) console.log(`  ${BEFORE ? 'before' : 'FAIL'}: ${f}`)
if (!BEFORE && failures.length) process.exit(1)
