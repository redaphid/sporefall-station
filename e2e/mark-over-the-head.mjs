// The goal has a face, and until now the mark sat on it.
//
// A real page on phones, a laptop and a television. You stand three steps from what the
// floor asks for, and for two seconds every frame is read: where the mark is, and where
// the body it means is really drawn (__renderedProject).
//
//   • the boss, walking and fighting: the mark hangs over the head and never on the body
//   • while a "!" hangs there the mark waits, and it comes back
//   • at the upper edge of the glass the mark stays whole
//   • a thing without a head keeps the mark where it was
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=<screen>] node e2e/mark-over-the-head.mjs

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'mark-over-the-head')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got = '') => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${got && ` (${got})`}`)
  if (!ok) failures++
}
const SCREENS = [
  { name: 'laptop', width: 1280, height: 720 },
  { name: 'television', width: 1920, height: 1080 },
  { name: 'phone', width: 852, height: 393, touch: true },
  { name: 'least phone', width: 568, height: 320, touch: true },
]
/** How tall a body stands over its feet (tiles), and where its feet are: art.ts, anim.ts. */
const TALL = { boss: 1.5 * 1.5 * 0.96, other: 1.5 * 0.96 }
const FOOT = 0.25

const HELPERS = ({ TALL, FOOT }) => {
  const me = () => world.entities.find((e) => e.playerCtl)
  window.goal = () => world.byId.get(world.mission.targetEntityId)
  const { level } = world
  const bare = (x, y) => [0, 1].every((a) => [-1, 0, 1].every((b) => !level.solid[(Math.floor(y) + b) * level.w + Math.floor(x) + a]))
  /** You, `far` tiles from it on open floor, and hard to kill. */
  window.beside = (far, from = 0) => {
    const g = goal()
    Object.assign(me().health, { hp: 9000, max: 9000 })
    for (let turn = 0; turn < 64; turn++) {
      const a = from + (turn % 2 ? 1 : -1) * Math.ceil((turn % 16) / 2) * (Math.PI / 8), r = far + Math.floor(turn / 16)
      const [x, y] = [g.pos.x + Math.cos(a) * r, g.pos.y + Math.sin(a) * r]
      if (bare(x, y)) return void (Object.assign(me().pos, { x, y }), Object.assign(me().prevPos, { x, y }))
    }
  }
  const sign = () => document.querySelector('[data-mission-marker=target]')
  /** Two seconds of it: on every frame the mark, and the body it is about. */
  window.watch = async (ms = 2000) => {
    const seen = [], end = performance.now() + ms
    while (performance.now() < end) {
      await new Promise(requestAnimationFrame)
      const g = goal()
      if (!g || g.dead) break
      const m = sign(), r = m.getBoundingClientRect(), shown = m.style.display !== 'none' && +getComputedStyle(m).opacity > 0.5
      const k = +(getComputedStyle(m).getPropertyValue('--sf-scale') || 1)
      const feet = __renderedProject(g.pos.x, g.pos.y + FOOT), head = __renderedProject(g.pos.x, g.pos.y + FOOT - (TALL[g.archetype] ?? TALL.other)), mid = __renderedProject(g.pos.x, g.pos.y)
      seen.push({ shown, top: r.top, foot: r.bottom, x: (r.left + r.right) / 2, head: head.y * k, feet: feet.y * k, mid: mid.y * k, gx: head.x * k, tile: ((feet.y - head.y) * k) / (TALL[g.archetype] ?? TALL.other) })
    }
    return seen
  }
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME })
for (const s of SCREENS.filter((s) => !process.env.ONLY || s.name === process.env.ONLY)) {
  console.log(s.name)
  const page = await (await browser.newContext({ viewport: { width: s.width, height: s.height }, deviceScaleFactor: s.touch ? 2 : 1, ...(s.touch ? { hasTouch: true, isMobile: true } : {}) })).newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  const tag = s.name.replace(' ', '-')
  const drop = async (seed, floor) => {
    await page.goto(`${BASE}/?mode=solo&seed=${seed}&scenario=armed&floor=${floor}&draft=off&e2e=1&debug`)
    await page.waitForFunction(() => window.world?.tick > 30 && window.__renderedProject, null, { timeout: 90000 })
    await page.evaluate(HELPERS, { TALL, FOOT })
  }
  const shot = (what) => page.screenshot({ path: join(OUT, `${tag}-${what}.png`) })

  await drop(4, 5)
  const boss = await page.evaluate(() => goal()?.archetype)
  check(boss === 'boss', 'the floor asks for a boss', boss)
  await page.evaluate(() => beside(3))
  // Its name goes up when it sees you, and the mark waits for that to have been read.
  await page.waitForTimeout(6000)
  await page.evaluate(() => beside(3))
  await page.waitForTimeout(500)
  const fight = []
  for (let n = 0; n < 3; n++) {
    fight.push(...(await page.evaluate(() => watch(1500))))
    await shot(`boss-${n}`)
  }
  const up = fight.filter((f) => f.shown)
  const on = up.filter((f) => f.foot > f.head + 0.3 * f.tile)
  check(up.length > 5, 'the mark is up while you fight', `${up.length} of ${fight.length} frames`)
  check(!on.length, 'and never on the body', `${on.length} of ${up.length}${on.length ? `, ${Math.max(...on.map((f) => (f.foot - f.head) / f.tile)).toFixed(2)} tiles down the face` : ''}`)
  const far = up.filter((f) => f.head - f.foot > 0.9 * f.tile && f.top > 2)
  check(!far.length, 'nor out of its reach', far.length)
  check(up.every((f) => f.top > -2), 'and whole at the upper edge')

  // As far below it as the glass reaches: the head is over the edge.
  await page.evaluate(() => {
    const tile = __renderedProject(1, 1).y - __renderedProject(1, 0).y
    beside(innerHeight / (+getComputedStyle(document.querySelector('[data-mission-marker=target]')).getPropertyValue('--sf-scale') || 1) / 2 / tile - 1.4, Math.PI / 2 + 0.4)
  })
  await page.waitForTimeout(600)
  const edge = await page.evaluate(() => watch(1200))
  await shot('edge')
  const cut = edge.filter((f) => f.shown && f.top < -1)
  check(!cut.length, 'at the upper edge it is whole, or the arrow does it', `${edge.filter((f) => f.shown).length} of ${edge.length} frames shown, ${cut.length} cut`)

  for (const [what, seed, floor] of [['node', 1, 5], ['canister', 1, 3]]) {
    await drop(seed, floor)
    await page.evaluate(() => beside(3))
    await page.waitForTimeout(700)
    const seen = (await page.evaluate(() => watch(700))).filter((f) => f.shown)
    await shot(what)
    check(seen.length > 2 && seen.every((f) => f.foot < f.mid && f.mid - f.foot < 1.5 * f.tile), `a ${what} has it where it always was`, `${seen.length} frames`)
  }
  await page.context().close()
  check(!errors.length, 'no errors', errors.join())
}
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all good')
process.exit(failures ? 1 : 0)
