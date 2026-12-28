// One hand on the mouse, the other round a mug. The arrow lies on the card they mean, and
// the clock used to take another one: the ring had stayed where the keys had left it.
//
//   • a laptop: the ring comes to the card under the arrow, and stays there when the arrow
//     goes on to nothing; left alone, that card is on the gun
//   • cards that come up under an arrow that lies still are not pointed at
//   • on the stairs with a friend on a controller: the mouse moves its owner's ring only,
//     and the keys still move it afterwards
//
//   E2E_CHROMIUM=... BASE_URL=http://127.0.0.1:PORT [ONLY=<part of a name>] node e2e/mouse-on-a-card.mjs

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'
import { PADS } from './pads.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'mouse-on-a-card')
mkdirSync(OUT, { recursive: true })
let failures = 0
let played = 0
const check = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}${ok ? '' : `, wanted ${JSON.stringify(want)}`}`)
  if (!ok) failures++
}

const HELPERS = () => {
  window.slot = (n) => world.entities.find((e) => e.playerCtl?.playerId === n)
  window.hand = (n = 0) => window.slot(n)?.playerCtl.draft
  window.mods = () => window.slot(0).loadout.inventory.flatMap((s) => (s.mods ?? []).map((m) => m.id))
  /** Whose ring is painted on which card. */
  window.rings = () => [...document.querySelectorAll('.draft-card')].map((c) => (getComputedStyle(c).outlineStyle === 'solid' ? [...c.children[0].children].map((s) => s.textContent).join() || 'nobody' : '-'))
  window.stairs = () => {
    world.mission.exitUnlocked = true
    const me = window.slot(0)
    for (const at of [me.pos, me.prevPos]) [at.x, at.y] = [world.level.exit.x + 0.5, world.level.exit.y + 0.5]
  }
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const scene = async (name, query, play) => {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  played++
  console.log(name)
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  await ctx.addInitScript(PADS)
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?mode=solo&debug&e2e=1&seed=3${query}`)
  await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 90000 })
  await page.evaluate(HELPERS)
  const card = (i) => page.evaluate((i) => {
    const r = document.querySelectorAll('.draft-card')[i].getBoundingClientRect()
    return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }
  }, i)
  /** As a hand moves it: from where it is, over whatever lies between. */
  const to = async (p) => page.mouse.move(p.x, p.y, { steps: 6 })
  const rings = () => page.evaluate(() => window.rings())
  const dealt = (n = 0) => page.waitForFunction((n) => window.hand(n) && document.querySelector('.draft-card'), n, { timeout: 30000 })
  await play({ page, card, to, rings, dealt, shot: (n) => page.screenshot({ path: join(OUT, `${name.replace(/\W+/g, '-')}-${n}.png`) }) })
  check('no page errors', errs, [])
  await ctx.close()
}
const ringOn = (n, i, who = 'P1') => Array.from({ length: n }, (_, k) => (k === i ? who : '-'))

await scene('a laptop', '', async ({ page, card, to, rings, dealt, shot }) => {
  await dealt()
  await page.mouse.move(640, 700)
  const offer = await page.evaluate(() => [...window.hand().offer])
  const first = await page.evaluate(() => window.hand().cursor)
  await shot('dealt')
  for (const i of [2, 0, 1].filter((i) => i !== first)) {
    await to(await card(i))
    await page.waitForTimeout(400)
    check(`the arrow on card ${i + 1}: the ring is there`, await rings(), ringOn(offer.length, i))
  }
  const last = [2, 0, 1].filter((i) => i !== first).at(-1)
  await shot('pointed')
  await to({ x: 640, y: 700 })
  await page.waitForTimeout(400)
  check('it goes on to nothing: the ring stays', await rings(), ringOn(offer.length, last))
  await page.evaluate(() => { window.hand().until = world.tick + 20 })
  await page.waitForFunction(() => !window.hand(), null, { timeout: 15000 })
  check('the clock takes that one', await page.evaluate(() => window.mods()), [offer[last]])
})

await scene('an arrow that lies still', '&draft=off&scenario=armed', async ({ page, card, to, rings, dealt }) => {
  await page.mouse.move(400, 380)
  await page.waitForTimeout(500)
  // Somebody is aiming to the left, and does not move again: the cards come up under it.
  await page.evaluate(() => window.stairs())
  await dealt()
  const at = await page.evaluate(() => window.hand().cursor)
  const spots = [await card(0), await card(1), await card(2)]
  await page.waitForTimeout(1500)
  check('nobody pointed at anything', await rings(), ringOn(3, at))
  await page.mouse.move(spots[2].x, spots[2].y)
  await page.waitForTimeout(400)
  check('and then somebody does', await rings(), ringOn(3, 2))
  void to
})

await scene('a friend on a controller', '&draft=off&scenario=armed', async ({ page, card, to, rings, dealt, shot }) => {
  await page.evaluate(() => window.plugIn(2)) // the first is on the table, for whoever has the mouse
  await page.waitForTimeout(1500)
  for (const pad of [0, 1])
    for (const on of [true, false]) {
      await page.evaluate(([pad, on]) => window.press(pad, 0, on), [pad, on])
      await page.waitForTimeout(400)
    }
  check('two of them', await page.evaluate(() => world.entities.filter((e) => e.playerCtl).length), 2)
  await page.mouse.move(640, 700)
  await page.evaluate(() => window.stairs())
  await dealt(1)
  const theirs = await page.evaluate(() => window.hand(1).cursor)
  const goal = (theirs + 1) % 3
  await to(await card(goal))
  await page.waitForTimeout(400)
  const want = ringOn(3, goal)
  want[theirs] = 'P2'
  check('the mouse has moved its owner`s ring, and nobody else`s', await rings(), want)
  await shot('sofa')
  await page.keyboard.press('ArrowRight', { delay: 120 })
  await page.waitForTimeout(300)
  check('and the keys move it on', await page.evaluate(() => window.hand().cursor), (goal + 1) % 3)
})

await browser.close()
if (!played) throw new Error(`no scene is called "${process.env.ONLY}"`)
console.log(failures ? `[mouse-on-a-card] ${failures} failed` : '[mouse-on-a-card] the ring is where the arrow is')
process.exit(failures ? 1 : 0)
