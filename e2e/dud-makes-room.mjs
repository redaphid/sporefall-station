// Four places on the gun, and in one of them a Choke, tightening nothing. For seven
// floors every new card went past it into the bag. Now it gets up.
//
//   • the full gun and a card that works: the card says which one goes, is not grey,
//     and every word is inside it, on three screens
//   • taken: it is in the Choke's place, the Choke is behind the line in the bag
//   • a gem off the floor does the same
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] node e2e/dud-makes-room.mjs

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'dud-makes-room')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
  if (!ok) failures++
}
const FULL = ['pierce', 'choke', 'bounce', 'split']

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
for (const [width, height, touch] of [[1280, 720, false], [740, 360, true], [568, 320, true]]) {
  const name = `${width}x${height}`
  console.log(name)
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: touch, isMobile: touch })
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?mode=solo&seed=12&draft=off`, { waitUntil: 'commit' })
  await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 120000 })
  const onGun = () => page.evaluate(() => world.entities.find((e) => e.playerCtl).loadout.inventory[0].mods.map((m) => m.id))
  // Seed 12 deals pierce, explosive, glassCannon on the stairs from floor 1.
  await page.evaluate((ids) => {
    const me = world.entities.find((e) => e.playerCtl)
    me.loadout.inventory[0].mods = ids.map((id) => ({ id, stacks: 1 }))
    world.mission.exitUnlocked = true
    for (const at of [me.pos, me.prevPos]) [at.x, at.y] = [world.level.exit.x + 0.5, world.level.exit.y + 0.5]
  }, FULL)
  await page.waitForSelector('.draft-card', { timeout: 60000 })
  await page.waitForTimeout(600)
  const row = await page.evaluate(() => {
    for (const e of world.entities) if (e.ai) e.dead = true
    const box = (e) => e.getBoundingClientRect()
    const inside = (a, b) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5
    const glass = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
    return [...document.querySelectorAll('.draft-card')].map((c) => ({
      id: c.dataset.modId,
      grey: !!c.dataset.inert,
      notes: [...c.querySelectorAll('.draft-verdict')].map((n) => n.textContent),
      advice: c.querySelector('.draft-advice')?.textContent ?? '',
      out: [...(inside(box(c), glass) ? [] : ['the card']), ...[...c.children].filter((e, i) => i && box(e).height && !inside(box(e), box(c))).map((e) => e.textContent)],
    }))
  })
  await page.screenshot({ path: join(OUT, `${name}-cards.png`) })
  const card = row.findIndex((c) => c.id === 'glassCannon')
  check(row[card]?.advice === '🎯 does nothing: to the bag' && !row[card].grey && row[card].notes.length === 0, 'the card says who goes, and nothing of "stowed"', row)
  check(row.find((c) => c.id === 'pierce')?.advice === '', 'a second Piercing goes on the first and moves nobody', row)
  check(row.every((c) => c.out.length === 0), 'every word is in its card, every card on the glass', row.map((c) => c.out))
  await page.evaluate((i) => document.querySelectorAll('.draft-card')[i].click(), card)
  await page.waitForFunction(() => !world.entities.find((e) => e.playerCtl).playerCtl.draft, null, { timeout: 30000 })
  check((await onGun()).join() === 'pierce,glassCannon,bounce,split,choke', 'it is in the dud`s place, the dud in the bag', await onGun())
  await page.waitForTimeout(700)
  await page.screenshot({ path: join(OUT, `${name}-taken.png`) })

  // The same off the floor: a gem that is lying about, brought to our feet.
  // The full gun first, and a moment for the screen to have seen it.
  await page.evaluate((ids) => {
    world.entities.find((e) => e.playerCtl).loadout.inventory[0].mods = ids.map((id) => ({ id, stacks: 1 }))
  }, FULL)
  await page.waitForTimeout(600)
  const gem = await page.evaluate(() => {
    const me = world.entities.find((e) => e.playerCtl)
    const it = world.entities.find((e) => e.pickup)
    it.archetype = 'mod.heavy'
    it.pickup = { itemId: 'heavy', qty: 1 }
    ;[it.pos.x, it.pos.y] = [me.pos.x, me.pos.y]
    return !!it
  })
  await page.waitForTimeout(600)
  check(gem && (await onGun()).join() === 'pierce,heavy,bounce,split,choke', 'a gem off the floor does the same', await onGun())
  const said = await page.evaluate(() => document.querySelector('[data-role="toast"]')?.textContent.replace(/[\u00a0\u2003]/g, ' '))
  check(/^Got .*Heavy Rounds: 14 → 18 dmg ▲/.test(said ?? ''), 'and the line says what it did, not "stowed"', said)
  await page.screenshot({ path: join(OUT, `${name}-gem.png`) })
  check(errs.length === 0, 'no page errors', errs)
  await ctx.close()
}
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all good')
process.exit(failures ? 1 : 0)
