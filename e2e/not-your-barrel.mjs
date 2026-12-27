// Odile has it right in her sights. Five halls away somebody she never met kicks a
// barrel, and her hands must not know about it.
//
// Real barrels, set off by the real rules, on a real floor; read off where the picture
// was really drawn on each frame (__renderedProject), the shake and all.
//
//   • on the glass the picture jumps, as it always did
//   • half a picture past the edge it still stirs, but less
//   • five halls away it stands still on every frame, however many there are
//   • on a television, which shows most of the deck, it stirs by how far off it is
//   • and what hits YOU meanwhile is still felt
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=<screen>] [TRIES=9] node e2e/not-your-barrel.mjs

import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'not-your-barrel')
mkdirSync(OUT, { recursive: true })
const TRIES = +(process.env.TRIES ?? 1)
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}`)
  if (!ok) failures++
}

const HELPERS = () => {
  const me = () => world.entities.find((e) => e.playerCtl)
  /** The open floor nearest to a place: ground on it and on all sides. */
  const { level } = world
  const bare = (x, y) => [-1, 0, 1].every((a) => [-1, 0, 1].every((b) => !level.solid[(y + b) * level.w + x + a]))
  const open = (x, y) => {
    let best
    for (let ty = 1; ty < level.h - 1; ty++) for (let tx = 1; tx < level.w - 1; tx++) if (bare(tx, ty) && !(best?.[2] <= Math.hypot(tx + 0.5 - x, ty + 0.5 - y))) best = [tx + 0.5, ty + 0.5, Math.hypot(tx + 0.5 - x, ty + 0.5 - y)]
    return best.slice(0, 2)
  }
  /** Nobody else about, and one player who can take it, in the middle of the floor. */
  window.hush = (x, y) => {
    for (const e of world.entities) if (!e.playerCtl) e.dead = true
    Object.assign(me().health, { hp: 9000, max: 9000 })
    __verb(`teleport ${me().id} ${open(x, y).join(' ')}`)
  }
  // What we do has to fall inside a tick: whatever happened before it began is forgotten.
  const due = []
  world.events = new Proxy([...world.events], {
    set: (all, k, v) => ((all[k] = v), k === 'length' && v === 0 && due.splice(0).forEach((act) => act()), true),
  })
  Math.random = () => 1 // the shake throws dice; let it always throw as far as it can
  const frame = () => new Promise(requestAnimationFrame)
  /** How far, in px, the picture stood from where it belongs, on each frame of a second
   * after `cause`. Taken at a place on the floor, which has no business moving. */
  window.jolts = async (cause) => {
    const at = () => __renderedProject(me().pos.x, me().pos.y)
    await frame()
    const home = at()
    due.push(cause)
    const out = []
    for (const end = performance.now() + 1000; performance.now() < end; ) {
      await frame()
      const now = at()
      out.push(+Math.hypot(now.x - home.x, now.y - home.y).toFixed(3))
    }
    return out
  }
  const put = (what, x, y, more) => Object.assign(world.byId.get(JSON.parse(__verb(`spawn ${what} ${x} ${y}`)).id), more)
  /** `n` barrels in a heap over there, and the stray shot that sets them off. */
  window.barrel = (dx, dy, n = 1) => {
    const [x, y] = open(me().pos.x + dx, me().pos.y + dy)
    for (let i = 0; i < n; i++) put('interactable barrel', x + (i % 5) * 0.3, y + Math.floor(i / 5) * 0.3, { health: { hp: 15, max: 15, iframes: 0 }, flammable: true })
    return () => put('projectile bullet', x, y - 0.1, { vel: { x: 0, y: 1 }, projectile: { ownerId: 0, damage: 40, ttl: 20 } })
  }
}

const SCREENS = [
  ['phone', { width: 852, height: 393 }, true],
  ['small phone', { width: 568, height: 320 }, true],
  // Shows nearly all of this deck at once, so nothing on it is ever far.
  ['television', { width: 1920, height: 1080 }, false, true],
].filter(([name]) => !process.env.ONLY || name === process.env.ONLY)

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME })
const curves = {}
for (const [name, viewport, touch, all] of SCREENS) {
  console.log(name)
  const page = await (await browser.newContext({ viewport, hasTouch: touch, isMobile: touch })).newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`${BASE}/?mode=solo&seed=22&floor=1&draft=off&debug&e2e=1`)
  await page.waitForFunction(() => window.world?.tick > 20, null, { timeout: 60000 })
  await page.evaluate(HELPERS)
  await page.evaluate(() => hush(world.level.w / 2, world.level.h / 2))
  await page.waitForTimeout(2500)
  // The picture, in tiles: past its lower edge is the nearest way out of it.
  const half = await page.evaluate(() => {
    const me = world.entities.find((e) => e.playerCtl)
    const [a, b] = [__renderedProject(me.pos.x, me.pos.y), __renderedProject(me.pos.x, me.pos.y + 1)]
    const k = window.innerWidth / document.querySelector('canvas').getBoundingClientRect().width
    return document.querySelector('canvas').clientHeight / 2 / (b.y - a.y) / (k || 1)
  })
  const at = async (label, dx, dy, n) => {
    const tries = []
    for (let i = 0; i < TRIES; i++) {
      tries.push(await page.evaluate(([dx, dy, n]) => jolts(barrel(dx, dy, n)), [dx, dy, n]))
      await page.waitForTimeout(700)
    }
    // Frame by frame the middle one: how many ticks fall into a frame is luck.
    const middle = tries[0].map((_, i) => tries.map((t) => t[i] ?? 0).sort((a, b) => a - b)[TRIES >> 1])
    ;(curves[name] ??= {})[label] = middle
    return Math.max(...middle)
  }
  const here = await at('here', 5, 0)
  const past = await at('past the edge', 0, half + 1 + 2.4 + half)
  const far = await at('five halls away', -28, -28)
  const twenty = await at('twenty of them', -28, -28, 20)
  check(here > 3, 'a barrel on the glass: the picture jumps by', here)
  check(past > 1 && past < here * 0.8, 'half a picture past the edge: less', past)
  if (all) {
    check(far > 0 && far < here * 0.9, 'five halls away, a little past the edge of so big a picture: less', far)
  } else {
    check(far === 0, 'five halls away: not by a hair', far)
    check(twenty === 0, 'twenty of them there: nor then', twenty)
  }
  const both = await page.evaluate(() => {
    const [boom, me] = [barrel(-28, -28), world.entities.find((e) => e.playerCtl)]
    return jolts(() => (boom(), world.events.push({ type: 'hit', x: me.pos.x, y: me.pos.y, targetId: me.id, amount: 30 })))
  })
  check(Math.max(...both) > 2, 'and a blow to you meanwhile is felt', Math.max(...both))
  check(!errors.length, 'no errors', errors)
  await page.screenshot({ path: join(OUT, `${name.replace(' ', '-')}.png`) })
  await page.context().close()
}
writeFileSync(join(OUT, 'curves.json'), JSON.stringify(curves))
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all good')
process.exit(failures ? 1 : 0)
