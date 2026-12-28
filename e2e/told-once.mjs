// Somebody tells you. A keyboard and a controller have a key for the roll, for the
// grenade and for what you carry, and no button that says so: each is named once it
// would help, until it has been done.
//
// The unit tests (ui/tricks.test.ts) hold the when and the where; here it is seen on
// real screens, with real keys, against the real rules:
//
//   • keys: three in a heap, SHIFT lobs a grenade; a blow, F rolls; a find, Q throws it
//   • each goes as soon as it is done, and is not said again after a reload either
//   • a controller: its own buttons, and the new one after a remap
//   • it lies on no other HUD, not on him, not on somebody who is down
//   • thumbs, and somebody still learning to walk, get nothing
//
// Run: BASE_URL=http://127.0.0.1:PORT node e2e/told-once.mjs   ONLY=<part of a name>

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'
import { PADS } from './pads.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4991'
const OUT = join(FILMS, 'told-once')
mkdirSync(OUT, { recursive: true })
let failures = 0
let played = 0
const check = (what, got, want) => {
  const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want)
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}${ok || typeof want === 'function' ? '' : `, wanted ${JSON.stringify(want)}`}`)
  if (!ok) failures++
}

const HELPERS = () => {
  world.mode = 'normal'
  window.me = () => world.entities.find((e) => e.playerCtl?.playerId === 0)
  for (const e of world.entities) if (e.ai) e.dead = true
  // Nothing in the bag but the gun, and floor all round: a clear throw to the right.
  window.me().loadout.inventory = window.me().loadout.inventory.filter((s) => s.itemId !== 'grenade')
  const { level } = world
  const bare = (x, y) => [-1, 0, 1].every((dy) => [-1, 0, 1, 2, 3, 4, 5, 6].every((dx) => !level.solid[(y + dy) * level.w + x + dx]))
  const props = world.entities.filter((e) => !e.playerCtl && !e.dead)
  let spot
  for (let y = 12; y < level.h - 13 && !spot; y++)
    for (let x = 21; x < level.w - 21 && !spot; x++)
      if (bare(x, y) && !props.some((e) => e.pos.x > x - 1 && e.pos.x < x + 7 && Math.abs(e.pos.y - y) < 2)) spot = { x: x + 0.5, y: y + 0.5 }
  if (!spot) throw new Error('no clear throw on this floor')
  for (const p of [window.me().pos, window.me().prevPos]) Object.assign(p, spot)
  const boxOf = (e) => {
    const r = e.getBoundingClientRect()
    return r.width && r.height && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none' ? { l: r.left, t: r.top, r: r.right, b: r.bottom } : null
  }
  const meets = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b
  const line = () => document.querySelector('[data-role="trick"]')
  window.said = () => {
    const el = line()
    return el && boxOf(el) ? el.innerText.replace(/\s+/g, ' ').trim() : null
  }
  /** What the line lies on. */
  window.lies = () => {
    const el = line()
    const box = el && boxOf(el)
    if (!box) return []
    const on = []
    if (box.l < 0 || box.t < 0 || box.r > innerWidth || box.b > innerHeight) on.push('the edge of the glass')
    for (const e of document.querySelectorAll('[data-hud-box]')) {
      const b = e !== el && !('glassEdge' in e.dataset) && boxOf(e)
      if (b && meets(box, b)) on.push(e.dataset.role || e.id || e.textContent.slice(0, 20) || e.tagName)
    }
    for (const e of world.entities.filter((e) => e.playerCtl)) {
      const at = window.__project(e.pos.x, e.pos.y)
      const tile = window.__project(e.pos.x + 1, e.pos.y).x - at.x
      if (meets(box, { l: at.x - tile / 3, t: at.y - tile * 1.3, r: at.x + tile / 3, b: at.y + tile / 8 })) on.push(`P${e.playerCtl.playerId + 1}`)
    }
    return on
  }
  /** Everything said so far, and everything it ever lay on. */
  window.told = []
  window.lay = new Set()
  const look = () => {
    const s = window.said()
    if (s && s !== window.told.at(-1)) window.told.push(s)
    for (const o of window.lies()) window.lay.add(o)
    requestAnimationFrame(look)
  }
  look()
  /** Three foes in a heap, `dx` tiles off, who stand where they are. */
  window.heap = (dx) => {
    const { x, y } = window.me().pos
    for (const [ox, oy] of [[dx, 0], [dx + 0.7, 0], [dx, 0.7]]) {
      sporefall.verb(`spawn npc mutant ${x + ox} ${y + oy}`)
      const e = world.entities.at(-1)
      e.ai = undefined
      e.vel = { x: 0, y: 0 }
    }
  }
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const WALKED = { v: 1, thumbs: { walk: true, shoot: true }, keys: { walk: true, shoot: true } }
/** `look`: how it is held. `before`: what this device already knows. */
const scene = async (name, { viewport, touch = false, pads = 0, before = {} }, play) => {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  played++
  console.log(name)
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 })
  await ctx.addInitScript(PADS)
  await ctx.addInitScript((known) => {
    for (const [k, v] of Object.entries(known)) if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v))
  }, { 'sporefall.firstSteps': WALKED, ...before })
  const page = await ctx.newPage()
  await page.emulateMedia({ reducedMotion: 'reduce' }) // no held frames: what is on the screen is what is
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  const open = async () => {
    await page.goto(`${BASE}/?mode=solo&debug&e2e=1&scenario=armed&floor=3&draft=off&seed=1`)
    await page.waitForFunction(() => window.world?.tick > 25, null, { timeout: 90000 })
    await page.evaluate(HELPERS)
    if (pads) {
      await page.evaluate((k) => window.plugIn(k), pads)
      for (let i = 0; i < pads; i++)
        for (const on of [true, false]) {
          await page.evaluate(([i, on]) => window.press(i, 0, on), [i, on])
          await page.waitForTimeout(300)
        }
    }
    await page.waitForTimeout(600)
  }
  const says = async (what, want, ms = 2500) => {
    await page.waitForFunction((w) => (w === null ? window.said() === null : window.said() === w), want, { timeout: ms }).catch(() => {})
    check(what, await page.evaluate(() => window.said()), want)
  }
  const ticks = async (n) => {
    const from = await page.evaluate(() => world.tick)
    await page.waitForFunction((t) => world.tick >= t, from + n, { timeout: 120000 })
  }
  /** The quiet after a line, walked past: this film is about the lines. */
  const peace = () => ticks(455)
  const shot = (n) => page.screenshot({ path: join(OUT, `${name.replace(/[^a-z0-9]+/gi, '-')}-${n}.png`) })
  await open()
  await play({ page, open, says, ticks, peace, shot, press: (b, on, i = 0) => page.evaluate(([i, b, on]) => window.press(i, b, on), [i, b, on]) })
  check('it never lay on anything', await page.evaluate(() => [...window.lay]), [])
  check('no page errors', errs, [])
  await ctx.close()
}

const hurt = (page) => page.evaluate(() => void (window.me().health.hp -= 12))
const TV = { width: 1280, height: 720 }

await scene('keys 1280x720', { viewport: TV }, async ({ page, open, says, ticks, peace, shot }) => {
  check('nothing the matter: not a word', await page.evaluate(() => window.told), [])
  await page.evaluate(() => window.heap(4))
  await says('three in a heap', 'SHIFT lob a grenade')
  await shot('1-grenade')
  await page.mouse.move(1100, 360)
  await page.keyboard.press('ShiftLeft')
  await says('lobbed: gone', null, 700)
  check('and it is on its way', await page.evaluate(() => window.me().playerCtl.abilityCooldown), (n) => n > 200)
  await peace()
  await page.evaluate(() => void world.entities.forEach((e) => e.archetype === 'mutant' && (e.dead = true)))
  await hurt(page)
  await says('a blow lands', 'F roll through it')
  await shot('2-roll')
  await page.keyboard.down('KeyD')
  await page.keyboard.press('KeyF')
  await says('rolled: gone', null, 700)
  await page.keyboard.up('KeyD')
  await peace()
  await page.evaluate(() => void window.me().loadout.inventory.push({ itemId: 'grenade', qty: 2 }))
  await says('two to throw', 'Q throw what you carry')
  await shot('3-throw')
  await page.keyboard.press('KeyQ')
  await says('thrown: gone', null, 700)
  check('one left', await page.evaluate(() => window.me().loadout.inventory.find((s) => s.itemId === 'grenade').qty), 1)
  await open()
  await hurt(page)
  await page.evaluate(() => (window.heap(4), void window.me().loadout.inventory.push({ itemId: 'grenade', qty: 2 })))
  await ticks(90)
  check('all three again after a reload: not a word', await page.evaluate(() => window.told), [])
})

await scene('controller 1280x720', { viewport: TV, pads: 1 }, async ({ page, says, peace, shot, press }) => {
  check('he holds it', await page.evaluate(() => world.entities.filter((e) => e.playerCtl).length), 1)
  await hurt(page)
  await says('a blow lands', 'LB roll through it')
  await shot('1-roll')
  await press(4, true)
  await says('rolled: gone', null, 700)
  await press(4, false)
  await peace()
  await page.evaluate(() => window.heap(4))
  await says('three in a heap', 'X lob a grenade')
  await shot('2-grenade')
})

// Everything where it was, but the roll is on R3 and nothing throws.
const MOVED = { v: 1, map: { attack: [0, 5, 6, 7], interact: [1], special: [2, 3], roll: [11], throw: [], hotbarPrev: [10], hotbarNext: [], pause: [9], zoomIn: [], zoomOut: [] } }
await scene('controller, its buttons moved', { viewport: TV, pads: 1, before: { 'sporefall.padmap': MOVED } }, async ({ page, says, ticks, peace, shot, press }) => {
  await hurt(page)
  await says('the button it is on now', 'R3 roll through it')
  await shot('1')
  await press(11, true)
  await says('which does roll', null, 700)
  await press(11, false)
  await peace()
  await page.evaluate(() => void window.me().loadout.inventory.push({ itemId: 'grenade', qty: 2 }))
  await ticks(60)
  check('no button throws: not a word about it', await page.evaluate(() => window.told), ['R3 roll through it'])
})

await scene('phone and controller 852x393', { viewport: { width: 852, height: 393 }, touch: true, pads: 1 }, async ({ page, says, peace, shot, press }) => {
  await hurt(page)
  await says('a blow lands', 'LB roll through it')
  await shot('1-roll')
  await press(4, true)
  await press(4, false)
  await peace()
  await page.evaluate(() => void window.me().loadout.inventory.push({ itemId: 'grenade', qty: 2 }))
  await says('something to throw', 'Back throw what you carry')
  await shot('2-throw')
})

await scene('thumbs 852x393', { viewport: { width: 852, height: 393 }, touch: true }, async ({ page, ticks }) => {
  await hurt(page)
  await page.evaluate(() => (window.heap(4), void window.me().loadout.inventory.push({ itemId: 'grenade', qty: 2 })))
  await ticks(90)
  check('they have a button for each: not a word', await page.evaluate(() => window.told), [])
})

await scene('still learning to walk', { viewport: TV, before: { 'sporefall.firstSteps': { v: 1 } } }, async ({ page, ticks }) => {
  await hurt(page)
  await ticks(60)
  check('one lesson at a time', await page.evaluate(() => window.told), [])
})

await scene('a friend is down at the foot', { viewport: TV, pads: 2 }, async ({ page, says, shot }) => {
  check('two of them', await page.evaluate(() => world.entities.filter((e) => e.playerCtl).length), 2)
  await page.evaluate(() => {
    const friend = world.entities.find((e) => e.playerCtl?.playerId === 1)
    friend.playerCtl.downed = { bleedTicks: 2000, reviveProgress: 0 }
    const at = window.me().pos
    friend.pos = { x: at.x, y: at.y }
    window.friend = friend
  })
  // Down where the line would be.
  await page.evaluate(() => {
    const { x, y } = window.me().pos
    let best = { d: 1e9 }
    for (let dy = 0; dy < 12; dy += 0.25) {
      const p = window.__project(x, y + dy)
      const d = Math.abs(p.y - (innerHeight - 40))
      if (d < best.d) best = { d, dy }
    }
    window.friend.pos = { x, y: y + best.dy }
  })
  await hurt(page)
  await says('told all the same', 'LB roll through it')
  await shot('1')
})

await browser.close()
if (!played) console.error('no scene has that name')
if (failures || !played) {
  console.error(`${failures} FAILED`)
  process.exit(1)
}
console.log('told once: all ok')
