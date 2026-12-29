/**
 * A shared game, played from the couch: two phones over the dev tabs transport,
 * a controller paired to each, and nobody's thumbs on the glass.
 *
 * Each pad in turn joins, takes the second card of its player's opening hand,
 * walks that player east, fires, takes out a grenade,
 * opens the menu with Start and shuts it again. The run fails if a pad moves
 * nobody, moves somebody else, or drives its player while the menu is up. Then
 * the friend's second pad gets a go: there is one player on a phone in a shared
 * game, so it drives that same one.
 *
 *   pnpm run build && pnpm exec vite preview --host 127.0.0.1 --port 4999 --strictPort &
 *   BASE_URL=http://127.0.0.1:4999 node e2e/coop-pads.mjs
 *
 * E2E_CHROMIUM names a Chromium when Playwright's own is not installed. Writes
 * e2e/output/coop-pads.mp4 (host left, friend right), or PADS_NAME instead.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { holdStill } from './lib.mjs'

const BASE = (process.env.BASE_URL ?? 'http://127.0.0.1:4999').replace(/\/+$/, '')
const NAME = process.env.PADS_NAME ?? 'coop-pads'
const OUT = join(dirname(fileURLToPath(import.meta.url)), 'output')
const shots = join(OUT, `frames-${NAME}`)
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })
const FPS = 15
const [A, RT, START, R3, DOWN, LEFT, RIGHT] = [0, 7, 9, 11, 13, 14, 15]

const FAKE_PADS = () => {
  const held = [new Set(), new Set()]
  let count = 1
  window.__pads = { hold: (i, b) => held[i].add(b), drop: (i, b) => held[i].delete(b), plug: (n) => (count = n) }
  const snapshot = (index) => ({
    id: `Couch pad ${index} (STANDARD GAMEPAD Vendor: 045e Product: 028e)`,
    index,
    connected: true,
    mapping: 'standard',
    timestamp: performance.now(),
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, (_, b) => ({ pressed: held[index].has(b), touched: held[index].has(b), value: held[index].has(b) ? 1 : 0 })),
  })
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [0, 1, 2, 3].map((i) => (i < count ? snapshot(i) : null)) })
}

const errors = []
const check = (ok, what) => {
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${what}`)
  if (!ok) errors.push(what)
}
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
await context.addInitScript(FAKE_PADS)
await context.clock.install()
const open = async (who, query) => {
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(`${who}: ${e}`))
  await page.goto(`${BASE}/?transport=tabs&room=pads-${process.pid}&${query}`, { waitUntil: 'load' })
  return page
}
const host = await open('host', 'mode=host&debug&zoom=1.25&seed=424242&name=Host')
const friend = await open('friend', 'mode=join&zoom=1.25&name=Friend')
await until(host, 'the friend in the lobby', () => document.querySelectorAll('#players > div').length >= 2)
await host.getByRole('button', { name: 'Start game' }).click()
await until(host, 'the host world', () => window.world?.tick > 30)
await until(friend, 'the friend world', () => window.world?.entities?.length > 1)

// One clock for both pages: they share a context, and to run it for each in turn
// is to run it twice.
await holdStill(context.clock, host, 1000)
let film = 0
/** Run both phones on for `s` seconds, filming. */
const roll = async (s) => {
  for (let i = 0; i < s * 60; i++) {
    await context.clock.runFor(1000 / 60)
    await sleep(8)
    if (i % (60 / FPS) !== 0) continue
    const at = String(film++).padStart(5, '0')
    await Promise.all([host.screenshot({ path: join(shots, `host-${at}.png`) }), friend.screenshot({ path: join(shots, `friend-${at}.png`) })])
  }
}

/** Host's truth about both players: [host, friend]. */
const truth = () =>
  host.evaluate(() =>
    window.world.entities
      .filter((e) => e.playerCtl)
      .sort((a, b) => a.playerCtl.playerId - b.playerCtl.playerId)
      .map((e) => ({ x: e.pos.x, y: e.pos.y, slot: e.loadout.activeSlot, cooldown: e.combat.cooldown })),
  )
const menuUp = (page) => page.evaluate(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Resume' && b.offsetParent !== null))
const hold = async (page, b, s, i = 0) => {
  await page.evaluate(([n, k]) => window.__pads.hold(n, k), [i, b])
  await roll(s)
  await page.evaluate(([n, k]) => window.__pads.drop(n, k), [i, b])
  await roll(0.35)
}

await roll(0.5)
// The opening hand. A push on the pad has to show on the card before you push
// again, on the friend's phone too, though it is the host's sim that moves it.
const hand = (page, id) => page.evaluate((n) => window.world.entities.find((e) => e.playerCtl?.playerId === n)?.playerCtl.draft, id)
const mods = (id) => host.evaluate((n) => window.world.entities.find((e) => e.playerCtl?.playerId === n).loadout.inventory.flatMap((s) => (s.mods ?? []).map((m) => m.id)), id)
for (const [who, page, me] of [['the host', host, 0], ['the friend', friend, 1]]) {
  await hold(page, A, 0.2)
  const { offer, cursor } = (await hand(page, me)) ?? {}
  check(offer?.length > 1 && cursor === 0, `${who} is dealt a hand (${offer}), and joining takes no card`)
  await page.evaluate((b) => window.__pads.hold(0, b), RIGHT)
  let took = 0
  while (took < 60 && (await hand(page, me))?.cursor !== 1) {
    await roll(1 / 60)
    took++
  }
  // The friend's push goes to the host and back, over a link slower than any phone's.
  check(took <= (me === 0 ? 6 : 24), `${who}'s pad lights the second card in ${(took / 60).toFixed(2)} s`)
  await page.evaluate((b) => window.__pads.drop(0, b), RIGHT)
  await roll(0.2)
  await hold(page, A, 0.15)
  check((await mods(me)).join() === offer?.[1] && !(await hand(page, me)), `${who}'s pad takes it (${await mods(me)})`)
}

// Two lanes in the quiet tank room, everyone else gone home. The grenade
// is in a different pocket on each player, so a pad must know whose it is.
await host.evaluate(() => {
  const { world: w, sporefall } = window
  for (const e of w.entities) if (e.ai) sporefall.verb(`kill ${e.id}`)
  for (const p of w.entities.filter((e) => e.playerCtl)) {
    const spare = p.playerCtl.playerId === 1 ? [{ itemId: 'coilRepeater', qty: 9 }] : []
    p.loadout.inventory = [{ itemId: 'rivetDriver', qty: 1 }, ...spare, { itemId: 'grenade', qty: 2 }]
    p.loadout.activeSlot = 0
    sporefall.verb(`teleport ${p.id} 9 ${54 + 2 * p.playerCtl.playerId}`)
  }
})
await roll(0.5)
for (const [who, page, me] of [['the host', host, 0], ['the friend', friend, 1]]) {
  const other = 1 - me
  const from = await truth()
  await hold(page, RIGHT, 0.8)
  const walked = await truth()
  check(walked[me].x - from[me].x > 1.5, `${who}'s pad walks ${who} (${(walked[me].x - from[me].x).toFixed(1)} tiles east)`)
  check(Math.abs(walked[other].x - from[other].x) < 0.01, `${who}'s pad moves nobody else`)

  await page.evaluate((b) => window.__pads.hold(0, b), RT)
  await roll(0.5)
  check((await truth())[me].cooldown > 0, `${who}'s pad fires`)
  await page.evaluate((b) => window.__pads.drop(0, b), RT)
  await roll(0.5)
  await hold(page, R3, 0.15)
  await roll(0.6)
  check((await truth())[me].slot === 1 + me, `${who}'s pad takes out ${who}'s own grenade (pocket ${(await truth())[me].slot})`)

  await hold(page, START, 0.1)
  check(await menuUp(page), `Start opens the menu on ${who}'s phone`)
  const still = await truth()
  await hold(page, DOWN, 0.5)
  check(Math.abs((await truth())[me].y - still[me].y) < 0.01, `${who} stands still while the menu is up`)
  await hold(page, START, 0.1)
  check(!(await menuUp(page)), `Start closes it again`)
}

await friend.evaluate(() => window.__pads.plug(2))
await roll(0.2)
await hold(friend, A, 0.2, 1)
const before = await truth()
await hold(friend, LEFT, 0.5, 1)
const after = await truth()
check(after.length === 2, `a second pad on the friend's phone adds no player (${after.length} in the game)`)
check(before[1].x - after[1].x > 0.8, `it drives the friend (${(before[1].x - after[1].x).toFixed(1)} tiles west)`)
check(Math.abs(after[0].x - before[0].x) < 0.01, 'it does not drive the host')
await browser.close()

const mp4 = join(OUT, `${NAME}.mp4`)
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error',
  ...['host', 'friend'].flatMap((who) => ['-framerate', String(FPS), '-i', join(shots, `${who}-%05d.png`)]),
  '-filter_complex', '[0:v][1:v]hstack', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
])
console.log(`[pads] ${film} frames a side -> ${mp4}`)
for (const e of errors) console.log(`  FAIL: ${e}`)
if (errors.length) process.exit(1)
