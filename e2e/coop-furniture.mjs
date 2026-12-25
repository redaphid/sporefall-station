/**
 * The same rooms on two phones: a host page and a guest page stand side by side
 * in the best furnished corners of the floor, and every locker, shelf and bunk
 * the guest is shown must stand against its wall as the host's does.
 *
 * Both pages are the real build over ?transport=tabs, on a fake clock.
 *
 *   BASE_URL=http://127.0.0.1:4990 node e2e/coop-furniture.mjs
 *
 * FURNITURE_NAME names the output. E2E_CHROMIUM: a browser already on the box,
 * where playwright's own is not.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { BASE, OUT } from './lib.mjs'

const NAME = process.env.FURNITURE_NAME ?? 'coop-furniture'
const ROOM = `furniture-${process.pid}`
const FPS = 15
const [STOPS, STOP_S] = [6, 1.6]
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
const host = await open('HOST', 'mode=host&draft=off&debug&zoom=1.25&seed=1&name=Host')
const guest = await open('GUEST', 'mode=join&zoom=1.25&name=Guest')
await until(host, 'the guest in the lobby', () => document.querySelectorAll('#players > div').length >= 2)
await host.getByRole('button', { name: 'Start game' }).click()
await until(host, 'the host world', () => window.world?.tick > 30)
await until(guest, 'the guest world', () => window.world?.entities?.length > 1)
const now = await host.evaluate(() => Date.now())
for (const p of [host, guest]) await p.clock.pauseAt(Math.max(now, await p.evaluate(() => Date.now())) + 1000)

/** The crew sent home, then the free spots with the most furniture against a
 * wall within three tiles, no two of them near each other. */
const stops = await host.evaluate((n) => {
  const w = window.world
  for (const e of w.entities) if (e.ai) window.sporefall.verb(`kill ${e.id}`)
  const props = w.entities.filter((e) => e.kind === 'interactable')
  const near = (x, y, r) => props.filter((e) => Math.max(Math.abs(e.pos.x - x), Math.abs(e.pos.y - y)) < r)
  const spots = props
    .filter((e) => e.mount)
    .map((e) => ({ x: e.pos.x + Math.cos(e.facing), y: e.pos.y + Math.sin(e.facing) }))
    .filter((s) => near(s.x, s.y, 0.8).length === 0)
    .map((s) => ({ ...s, n: near(s.x, s.y, 3).filter((e) => e.mount).length }))
    .sort((a, b) => b.n - a.n)
  const out = []
  for (const s of spots) if (out.length < n && out.every((o) => Math.hypot(o.x - s.x, o.y - s.y) > 8)) out.push(s)
  return out
}, STOPS)

const mounts = () => Object.fromEntries(window.world.entities.filter((e) => e.kind === 'interactable').map((e) => [e.id, `${e.archetype} ${e.mount ?? 'free'}`]))
let film = 0
let checked = 0
for (const s of stops) {
  await host.evaluate(({ x, y }) => {
    for (const e of window.world.entities) if (e.playerCtl) window.sporefall.verb(`teleport ${e.id} ${x} ${y}`)
  }, s)
  for (let i = 0; i < STOP_S * 60; i++) {
    for (const p of [host, guest]) {
      await p.clock.runFor(1000 / 60)
      await sleep(4)
    }
    if (i % (60 / FPS) !== 0) continue
    const at = String(film++).padStart(5, '0')
    await Promise.all([host.screenshot({ path: join(shots, `host-${at}.png`) }), guest.screenshot({ path: join(shots, `guest-${at}.png`) })])
  }
  const [mine, theirs] = await Promise.all([host.evaluate(mounts), guest.evaluate(mounts)])
  const off = Object.entries(theirs).filter(([id, what]) => mine[id] !== undefined && mine[id] !== what)
  checked += Object.keys(theirs).length
  console.log(`[furniture] ${s.x.toFixed(1)},${s.y.toFixed(1)}: ${Object.keys(theirs).length} pieces on the guest, ${off.length} out of place`)
  if (off.length) errors.push(`at ${s.x},${s.y}: ${off.length} pieces out of place, "${off[0][1]}" for "${mine[off[0][0]]}" among them`)
}
if (stops.length < STOPS || checked < 40) errors.push(`only ${stops.length} stops and ${checked} pieces: badly staged`)
await browser.close()

const mp4 = join(OUT, `${NAME}.mp4`)
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error',
  ...['host', 'guest'].flatMap((who) => ['-framerate', String(FPS), '-i', join(shots, `${who}-%05d.png`)]),
  '-filter_complex', '[0:v][1:v]hstack', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
])
console.log(`[furniture] ${film} frames a side -> ${mp4}`)
for (const e of errors) console.log(`  FAIL: ${e}`)
if (errors.length) process.exit(1)
