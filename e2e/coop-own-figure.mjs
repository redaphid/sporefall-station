/**
 * A friend on a poor line, as they see themselves: a host page and a guest page
 * side by side. The friend is shoved twice where they stand, runs the length of
 * a wall with a shoulder to it, then walks and rolls about, and then does it again
 * with the throw button, which is a backflip once the last grenade is gone. Then
 * they push a crate about, and walk on the host's heels. Last they back away from
 * something only they can see, firing. It is the friend who is tried here.
 *
 * Both pages are the real build over ?transport=tabs, run in lockstep on a fake
 * clock: 60 frames to the second on any machine, one screenshot every other
 * frame. Every letter between them is held up a while, by a different amount
 * each time but the same amounts every run. It fails if the friend's own figure
 * ever jumps further than legs or a roll could take it, does not come to rest
 * where the host has it, tumbles when the host did not roll it, stands inside the
 * crate or the host, or looks anywhere but where it aims.
 *
 *   BASE_URL=http://127.0.0.1:4990 node e2e/coop-own-figure.mjs
 *
 * FIGURE_NAME names the output, a film and a .json of where both phones had the
 * friend in every frame. LINE_MS="60,90" is the hold-up and what luck adds to
 * it. E2E_CHROMIUM: a browser already on the box, where playwright's own is not.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { BASE, OUT, holdStill } from './lib.mjs'

const NAME = process.env.FIGURE_NAME ?? 'coop-own-figure'
const [LAG, LUCK] = (process.env.LINE_MS ?? '60,90').split(',').map(Number)
const ROOM = `figure-${process.pid}`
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

// The causeway behind the bunkhouse, with everyone sent home. The host stands
// across it, out of the way.
await host.evaluate(() => {
  const { verb } = window.sporefall
  for (const e of window.world.entities) if (e.ai) verb(`kill ${e.id}`)
  for (const e of window.world.entities) if (e.playerCtl) {
    e.health.hp = e.health.max = 100_000
    verb(`teleport ${e.id} ${e.playerCtl.playerId ? '6 45' : '9 43'}`)
  }
})
for (const p of [host, guest]) await p.evaluate(() => void (window.__poorLine = true))
for (let i = 0; i < 90; i++) await step()

const where = () => {
  const e = window.world.entities.find((b) => b.playerCtl?.playerId === 1)
  /** How deep the friend is in a crate or the host, on this screen. */
  const deep = Math.max(0, ...window.world.entities.map((b) => (b.archetype === 'crate' ? 0.75 : b.playerCtl && b !== e ? 0.7 : 0) - Math.hypot(b.pos.x - e.pos.x, b.pos.y - e.pos.y)))
  return { x: e.pos.x, y: e.pos.y, tick: window.world.tick, deep, look: e.facing, rolling: (e.playerCtl.roll?.untilTick ?? 0) > window.world.tick }
}
const shove = (x, y) => host.evaluate(([x, y]) => {
  window.world.entities.find((b) => b.playerCtl?.playerId === 1).vel = { x, y }
}, [x, y])
const down = (...keys) => async () => { for (const k of keys) await guest.keyboard.down(k) }
const up = (...keys) => async () => { for (const k of keys) await guest.keyboard.up(k) }
const [RUN, ROLLS, FLIPS, CRATE, FILE, BACK, LENGTH] = [5.5, 11, 17, 22, 28, 33, 38.5]
/** What happens, by the second it happens in. */
const scenes = [
  [0.5, () => shove(6, -3)],
  [3, () => shove(-5, 3)],
  [RUN, down('KeyD', 'KeyS')],
  [RUN + 3, up('KeyD', 'KeyS')],
  [ROLLS, down('KeyA', 'KeyW')],
  [ROLLS + 0.2, up('KeyW')],
  [ROLLS + 0.6, () => guest.keyboard.press('KeyF')],
  [ROLLS + 1.8, up('KeyA')],
  [ROLLS + 1.8, down('KeyD')],
  [ROLLS + 2.2, () => guest.keyboard.press('KeyF')],
  [ROLLS + 3.2, up('KeyD')],
  [ROLLS + 4, () => host.evaluate(() => {
    const { loadout } = window.world.entities.find((b) => b.playerCtl?.playerId === 1)
    loadout.inventory = loadout.inventory.filter((s) => s.itemId !== 'grenade')
  })],
  [FLIPS, down('KeyA')],
  [FLIPS + 0.4, () => guest.keyboard.press('KeyG')],
  [FLIPS + 1.1, () => guest.keyboard.press('KeyF')], // too soon: still out of breath
  [FLIPS + 1.8, up('KeyA')],
  [FLIPS + 1.8, down('KeyD')],
  [FLIPS + 2.2, () => guest.keyboard.press('KeyG')],
  [FLIPS + 3.1, up('KeyD')],
  [CRATE, () => host.evaluate(() => {
    const { x, y } = window.world.entities.find((b) => b.playerCtl?.playerId === 1).pos
    const { id } = JSON.parse(window.sporefall.verb(`spawn interactable crate ${x + 1.6} ${y}`))
    // The verb makes a bare one, and a crate without health is nobody's obstacle.
    Object.assign(window.world.byId.get(id), { radius: 0.4, health: { hp: 20, max: 20, iframes: 0 } })
  })],
  [CRATE + 1, down('KeyD')],
  [CRATE + 3.5, up('KeyD')],
  [FILE, () => host.evaluate(() => {
    for (const e of window.world.entities) if (e.archetype === 'crate') window.sporefall.verb(`kill ${e.id}`)
    const [me, friend] = [0, 1].map((id) => window.world.entities.find((b) => b.playerCtl?.playerId === id))
    window.sporefall.verb(`teleport ${me.id} ${friend.pos.x - 1.1} ${friend.pos.y}`)
  })],
  [FILE + 1.5, down('KeyA')],
  [FILE + 1.5, () => host.keyboard.down('KeyA')],
  [FILE + 3.5, up('KeyA')],
  [FILE + 3.5, () => host.keyboard.up('KeyA')],
  [BACK, () => guest.mouse.move(40, 230)],
  [BACK + 0.5, down('KeyD', 'KeyJ')],
  [BACK + 2, up('KeyD')],
  [BACK + 2.2, () => guest.mouse.move(600, 230)],
  [BACK + 2.4, down('KeyA')],
  [BACK + 3.9, up('KeyA', 'KeyJ')],
]
/** Two seconds and more after a shove or a stop, the friend is at rest. The tabs
 * link may take one of them to say so. */
const RESTS = [2.9, RUN - 0.1, ROLLS - 0.1, FLIPS - 0.1, CRATE - 0.1, FILE - 0.1, BACK - 0.1, LENGTH - 0.1]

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

// Their phone takes a step at each tick of its own, about every other frame.
const ticks = trail.filter((t, i) => i === 0 || t.guest.tick !== trail[i - 1].guest.tick)
const strides = ticks.slice(1).map(({ s, guest }, i) => ({ s, d: Math.hypot(guest.x - ticks[i].guest.x, guest.y - ticks[i].guest.y) / Math.max(1, guest.tick - ticks[i].guest.tick) }))
const longest = (from, to) => Math.max(...strides.filter((t) => t.s >= from && t.s < to).map((t) => t.d))
// A step is 0.15 tiles and a step of a roll is 0.4. What is over is catching up.
// Behind the host there is most of it: the friend leans on a back that, by the
// time their phone hears so, has long set off.
for (const [what, from, to, most] of [['stood and were shoved', 0, RUN, 0.25], ['ran along the wall', RUN, ROLLS, 0.25], ['rolled', ROLLS, FLIPS, 0.55], ['flipped', FLIPS, CRATE, 0.55], ['pushed a crate', CRATE, FILE, 0.25], ['walked behind the host', FILE, BACK, 0.3], ['backed away', BACK, LENGTH, 0.25]]) {
  const far = longest(from, to)
  console.log(`[figure] the longest step they took as they ${what}: ${far.toFixed(3)} tiles`)
  if (far > most) errors.push(`${far.toFixed(2)} tiles in one step as they ${what}`)
}
for (const at of RESTS) {
  const t = trail[Math.round(at * 60)]
  const off = Math.hypot(t.guest.x - t.host.x, t.guest.y - t.host.y)
  console.log(`[figure] ${at}s, at rest: ${off.toFixed(3)} tiles from where the host has them`)
  if (off > 0.07) errors.push(`${off.toFixed(2)} tiles off, ${at}s in`)
}
for (const [what, from, to] of [['rolled', ROLLS, FLIPS], ['flipped', FLIPS, CRATE]]) {
  const tumbles = (who) => trail.filter((t, i) => t.s >= from && t.s < to && t[who].rolling && !trail[i - 1][who].rolling).length
  console.log(`[figure] they ${what} ${tumbles('host')} times on the host's phone, ${tumbles('guest')} on their own`)
  if (tumbles('host') !== 2) errors.push(`they ${what} ${tumbles('host')} times: badly staged`)
  if (tumbles('guest') !== tumbles('host')) errors.push(`they ${what} ${tumbles('guest')} times on their own phone, not ${tumbles('host')}`)
}
for (const [what, from, to] of [['pushed a crate', CRATE + 1, FILE], ['walked behind the host', FILE + 1.5, BACK]]) {
  const [theirs, own] = ['host', 'guest'].map((who) => Math.max(...trail.filter((t) => t.s >= from && t.s < to).map((t) => t[who].deep)))
  console.log(`[figure] as they ${what} they were ${theirs.toFixed(2)} tiles inside it on the host's phone, ${own.toFixed(2)} on their own`)
  if (own > theirs + 0.25) errors.push(`${own.toFixed(2)} tiles inside, as they ${what}`)
}
for (const [what, from, to, aim] of [['walked right and shot left', BACK + 0.6, BACK + 2, Math.PI], ['walked left and shot right', BACK + 2.4, BACK + 3.9, 0]]) {
  const askew = (who) => Math.max(...trail.filter((t) => t.s >= from && t.s < to).map((t) => Math.abs(Math.atan2(Math.sin(t[who].look - aim), Math.cos(t[who].look - aim)))))
  console.log(`[figure] as they ${what} they looked ${askew('guest').toFixed(2)} radians off on their own phone, ${askew('host').toFixed(2)} on the host's`)
  if (askew('guest') > 0.5) errors.push(`they looked ${askew('guest').toFixed(1)} radians off as they ${what}`)
}
const ran = Math.max(...trail.map((t) => t.host.x)) - trail[0].host.x
if (ran < 5) errors.push(`they only got ${ran.toFixed(1)} tiles along: the walk is badly staged`)

writeFileSync(join(OUT, `${NAME}.json`), JSON.stringify(trail))
const mp4 = join(OUT, `${NAME}.mp4`)
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error',
  ...['host', 'guest'].flatMap((who) => ['-framerate', String(FPS), '-i', join(shots, `${who}-%05d.png`)]),
  '-filter_complex', '[0:v][1:v]hstack', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
])
console.log(`[figure] ${film} frames a side -> ${mp4}`)
for (const e of errors) console.log(`  FAIL: ${e}`)
if (errors.length) process.exit(1)
