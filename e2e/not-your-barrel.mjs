// Odile has it right in her sights. Five halls away somebody she never met kicks a
// barrel, and her hands must not know about it.
//
// Real barrels, set off by the real rules, on a real floor; read off where the picture
// was really drawn on each frame (__renderedProject), the shake and all.
//
//   • on the glass the picture jumps, as it always did
//   • half a picture past the edge it still stirs, but less
//   • five halls away it stands still on every frame, however many there are
//   • and what hits YOU meanwhile is still felt
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=<screen>] node e2e/not-your-barrel.mjs

import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'not-your-barrel')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}`)
  if (!ok) failures++
}

const HELPERS = () => {
  const me = () => world.entities.find((e) => e.playerCtl)
  /** Nobody else about, and one player who can take it, in the middle of the floor. */
  window.hush = (x, y) => {
    for (const e of world.entities) if (e.kind === 'npc') e.dead = true
    Object.assign(me().health, { hp: 9000, max: 9000 })
    __verb(`teleport ${me().id} ${x} ${y}`)
  }
  const frame = () => new Promise(requestAnimationFrame)
  /** How far, in px, the picture stood from where it belongs, on each frame of a second
   * after `cause`. Taken at a place on the floor, which has no business moving. */
  window.jolts = async (cause) => {
    const at = () => __renderedProject(me().pos.x, me().pos.y)
    await frame()
    const home = at()
    cause()
    const out = []
    for (const end = performance.now() + 1000; performance.now() < end; ) {
      await frame()
      const now = at()
      out.push(+Math.hypot(now.x - home.x, now.y - home.y).toFixed(3))
    }
    return out
  }
  window.barrel = (dx, dy, n = 1) => {
    const ids = Array.from({ length: n }, (_, i) => JSON.parse(__verb(`spawn object barrel ${me().pos.x + dx + (i % 5) * 0.3} ${me().pos.y + dy + Math.floor(i / 5) * 0.3}`)).id)
    return () => ids.forEach((id) => __verb(`kill ${id}`))
  }
}

const SCREENS = [
  ['phone', { width: 852, height: 393 }, true],
  ['small phone', { width: 568, height: 320 }, true],
  ['television', { width: 1920, height: 1080 }, false],
].filter(([name]) => !process.env.ONLY || name === process.env.ONLY)

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME })
const curves = {}
for (const [name, viewport, touch] of SCREENS) {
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
    const jolts = await page.evaluate(([dx, dy, n]) => jolts(barrel(dx, dy, n)), [dx, dy, n])
    await page.waitForTimeout(700)
    ;(curves[name] ??= {})[label] = jolts
    return Math.max(...jolts)
  }
  const here = await at('here', 5, 0)
  const past = await at('past the edge', 0, half + 1 + 2.4 + half)
  const far = await at('five halls away', -28, -28)
  const twenty = await at('twenty of them', -28, -28, 20)
  check(here > 3, 'a barrel on the glass: the picture jumps by', here)
  check(past > 0 && past < here, 'half a picture past the edge: less', past)
  check(far === 0, 'five halls away: not by a hair', far)
  check(twenty === 0, 'twenty of them there: nor then', twenty)
  const both = await page.evaluate(() => {
    const boom = barrel(-28, -28)
    const next = []
    world.events = new Proxy([...world.events], {
      set: (all, k, v) => ((all[k] = v), k === 'length' && v === 0 && next.splice(0).forEach((e) => all.push(e)), true),
    })
    const me = world.entities.find((e) => e.playerCtl)
    return jolts(() => (boom(), next.push({ type: 'hit', x: me.pos.x, y: me.pos.y, targetId: me.id, amount: 30 })))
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
