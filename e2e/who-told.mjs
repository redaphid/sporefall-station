// WHO TOLD: a settler, a warden at the end of the passage, and a shot. The lamp always
// lit. Now the station says who it had it from.
//
// The unit tests (game/systems/alarmBlame.test.ts, ui/alarmNews.test.ts) hold every word
// and both phones; here somebody really pulls the trigger:
//
//   • thumbs, keys and two on a sofa: one line for each lamp, and at the third the lock
//     with the reason under it
//   • every line on the glass, and none on another, on the HUD or on whoever fired
//   • a warden who looks on from too far off: no lamp, no word
//   • a grenade at a sealed hatch: the lamp, and the hatch
//
// Run: BASE_URL=http://127.0.0.1:PORT node e2e/who-told.mjs   ONLY=<part of a name>

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'
import { PADS } from './pads.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4992'
const OUT = join(FILMS, 'who-told')
mkdirSync(OUT, { recursive: true })
let failures = 0
let played = 0
const check = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}${ok ? '' : `, wanted ${JSON.stringify(want)}`}`)
  if (!ok) failures++
}

const HELPERS = () => {
  world.mode = 'normal'
  const seat = (n) => world.entities.find((e) => e.playerCtl?.playerId === n)
  for (const e of world.entities) if (e.ai) e.dead = true
  const { level } = world
  // Nine tiles long and three wide, and far enough from the deck's edge that whoever
  // fires stands in the middle of the picture.
  const bare = (x, y) => [-1, 0, 1].every((dy) => Array.from({ length: 9 }, (_, i) => i - 1).every((dx) => !level.solid[(y + dy) * level.w + x + dx]))
  const props = world.entities.filter((e) => !e.playerCtl && !e.dead)
  let spot
  for (let y = 7; y < level.h - 7 && !spot; y++)
    for (let x = 14; x < level.w - 14 && !spot; x++)
      if (bare(x, y) && !props.some((e) => e.pos.x > x - 1 && e.pos.x < x + 9 && Math.abs(e.pos.y - y) < 2)) spot = { x: x + 0.5, y: y + 0.5 }
  if (!spot) throw new Error('no such passage on this floor')
  window.rooted = []
  /** Nobody is pushed, nobody walks off: they stand where the picture wants them. */
  window.root = (e, dx, dy) => {
    const at = { x: spot.x + dx, y: spot.y + dy }
    window.rooted.push([e, at])
    for (const q of [e.pos, e.prevPos]) Object.assign(q, at)
    return e
  }
  window.put = (who, dx, dy = 0) => {
    sporefall.verb(`spawn npc ${who} ${spot.x + dx} ${spot.y + dy}`)
    const e = world.entities.at(-1)
    e.health.hp = e.health.max = 1e6
    e.status = { stun: 1e6, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
    return window.root(e, dx, dy)
  }
  for (const n of [0, 1]) {
    const p = seat(n)
    if (!p) continue
    p.health.hp = p.health.max = 1e6
    p.loadout.inventory = p.loadout.inventory.filter((s) => s.itemId !== 'grenade').map((s) => ({ ...s, mods: [] }))
    window.root(p, 0, n)
  }
  sporefall.verb('modifier none') // a floor with nothing else to say
  world.alarm = 0
  delete world.mission.lockdownTick
  const boxes = (el) => {
    const css = getComputedStyle(el)
    if (css.display === 'none' || +css.opacity < 0.9 || !el.textContent.trim()) return []
    const range = document.createRange()
    range.selectNodeContents(el)
    return [...range.getClientRects()].filter((r) => r.width > 2 && r.height > 2).map((r) => ({ l: r.left, t: r.top, r: r.right, b: r.bottom }))
  }
  // Letters may touch by a hair: a glyph's box is taller than its ink.
  const over = (a, b) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 2 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 3
  window.told = []
  window.lay = new Set()
  const game = window.__sporefall
  const tick = game.tick.bind(game)
  // One lamp at a time: whoever is shot at is out of it on the tick that lights it, and
  // not when this browser finds the time to let go of the trigger.
  window.until = 3
  game.tick = () => {
    const enough = world.alarm >= window.until
    for (const [e, at] of window.rooted) Object.assign(e.pos, enough && e.archetype === 'civilian' ? { x: at.x, y: at.y - 500 } : at)
    tick()
  }
  let was = [null, null]
  const look = () => {
    const [banner, toast] = ['banner', 'toast'].map((r) => document.querySelector(`[data-role="${r}"]`))
    const now = [banner, toast].map((el) => (+el.style.opacity ? el.textContent : null))
    // Only what is new: the two of a pair may leave a frame apart.
    if (now.some((s, i) => s && s !== was[i])) window.told.push(now)
    was = now
    const said = [...boxes(banner).map((b) => ['banner', b]), ...boxes(toast).map((b) => ['toast', b])]
    for (const [name, b] of said) {
      if (b.l < 0 || b.t < 0 || b.r > innerWidth + 0.5 || b.b > innerHeight + 0.5) window.lay.add(`${name}: over the edge of the glass`)
      for (const [other, o] of said) if (other > name && over(b, o)) window.lay.add(`${name} on ${other}`)
      for (const el of document.querySelectorAll('[data-hud-box]')) {
        const r = el.getBoundingClientRect()
        if (r.width && r.height && !('glassEdge' in el.dataset) && getComputedStyle(el).visibility !== 'hidden' && over(b, { l: r.left, t: r.top, r: r.right, b: r.bottom })) window.lay.add(`${name} on ${el.dataset.role || el.textContent.slice(0, 20)}`)
      }
    }
    requestAnimationFrame(look)
  }
  look()
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const KNOWN = {
  'sporefall.firstSteps': { v: 1, thumbs: { walk: true, shoot: true }, keys: { walk: true, shoot: true } },
  'sporefall.tricks': { v: 1, keys: { roll: 5, grenade: 5, throw: 5 }, pad: { roll: 5, grenade: 5, throw: 5 } },
}
const scene = async (name, { viewport, touch = false, pads = 0 }, play) => {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  played++
  console.log(name)
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1, reducedMotion: 'reduce' })
  await ctx.addInitScript(PADS)
  await ctx.addInitScript((known) => {
    for (const [k, v] of Object.entries(known)) localStorage.setItem(k, JSON.stringify(v))
  }, KNOWN)
  const page = await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?mode=solo&debug&e2e=1&scenario=armed&floor=3&draft=off&seed=1`)
  await page.waitForFunction(() => window.world?.tick > 25, null, { timeout: 90000 })
  if (pads) {
    await page.evaluate((n) => window.plugIn(n), pads)
    await page.waitForTimeout(1500)
    for (let i = 0; i < pads; i++) {
      await page.evaluate((n) => window.press(n, 0, true), i)
      await page.waitForTimeout(200)
      await page.evaluate((n) => window.press(n, 0, false), i)
      await page.waitForTimeout(300)
    }
  }
  await page.evaluate(HELPERS)
  await page.waitForTimeout(1500)
  /** Trigger down until `until` lamps are lit, or the time is up; to the right, always. */
  const shoot = async (until, ms = 6000) => {
    await page.evaluate((n) => { window.until = n }, until)
    let release
    if (touch) {
      const at = { x: viewport.width * 0.8, y: viewport.height * 0.72, id: 1 }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] })
      for (const d of [12, 28, 44]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...at, x: at.x + d }] })
      release = () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    } else {
      await page.evaluate(() => { world.entities.find((e) => e.playerCtl?.playerId === 0).facing = 0 })
      await page.keyboard.down('Space')
      release = () => page.keyboard.up('Space')
    }
    await page.waitForFunction((n) => world.alarm >= n, until, { timeout: ms, polling: 30 }).catch(() => {})
    await release()
  }
  /** The line has faded in, all the way. */
  const up = () => page.waitForFunction(() => +getComputedStyle(document.querySelector('[data-role="banner"]')).opacity > 0.95, null, { timeout: 4000, polling: 'raf' }).catch(() => {})
  await play({ page, shoot, up, told: () => page.evaluate(() => window.told), shot: (n) => page.screenshot({ path: join(OUT, `${name.replace(/\W+/g, '-')}-${n}.png`) }) })
  check('nothing it says lies on anything', await page.evaluate(() => [...window.lay]), [])
  check('no errors', errs, [])
  await ctx.close()
}

const LOCK = 'LOCKDOWN — THE LAUNCH BAY IS SEALED'
const lamps = async ({ page, shoot, up, told, shot }) => {
  await page.evaluate(() => (put('civilian', 3), put('warden', 7, -1)))
  for (const n of [1, 2]) {
    await shoot(n)
    await up()
    await shot(`lamp-${n}`)
    await page.waitForTimeout(2600)
  }
  await shoot(3)
  await up()
  await shot('lamp-3')
  await page.waitForTimeout(2600)
  check('a line for each lamp, and the lock with its reason', await told(), [
    ['ALARM 1/3 — A WARDEN SAW WHAT YOU DID', null],
    ['ALARM 2/3 — A WARDEN SAW WHAT YOU DID', null],
    [LOCK, 'ALARM 3/3 — A WARDEN SAW WHAT YOU DID'],
  ])
}
for (const [w, h] of [[852, 393], [740, 360], [568, 320]]) await scene(`thumbs ${w}x${h}`, { viewport: { width: w, height: h }, touch: true }, lamps)
await scene('keys 1280x720', { viewport: { width: 1280, height: 720 } }, lamps)

await scene('too far off', { viewport: { width: 1280, height: 720 } }, async ({ page, shoot, told }) => {
  await page.evaluate(() => (put('civilian', 3), put('warden', -8, 0)))
  await shoot(1, 2500)
  check('eleven tiles between them: no lamp, and no word', [await page.evaluate(() => world.alarm), await told()], [0, []])
})

await scene('on the sofa', { viewport: { width: 1920, height: 1080 }, pads: 2 }, async ({ page, up, told, shot }) => {
  check('two of them', await page.evaluate(() => world.entities.filter((e) => e.playerCtl).length), 2)
  await page.evaluate(() => (put('civilian', 3, 1), put('warden', 7)))
  await page.evaluate(() => {
    const p = world.entities.find((e) => e.playerCtl?.playerId === 1)
    p.facing = 0
    window.press(1, 0, true)
  })
  await page.waitForFunction(() => world.alarm >= 1, null, { timeout: 6000 }).catch(() => {})
  await page.evaluate(() => window.press(1, 0, false))
  await up()
  await shot('friend')
  check('it calls them by name', (await told())[0], ['ALARM 1/3 — A WARDEN SAW WHAT P2 DID', null])
})

await scene('a hatch', { viewport: { width: 1280, height: 720 } }, async ({ page, up, told, shot }) => {
  await page.evaluate(() => {
    const at = root(world.entities.find((e) => e.playerCtl), 0, 0).pos
    sporefall.verb(`spawn door door ${at.x + 4} ${at.y}`)
    const d = world.entities.at(-1)
    d.door = { open: false, locked: true, lockLevel: 1, sealKind: 'keycard' }
    world.entities.find((e) => e.playerCtl).facing = 0
  })
  await page.keyboard.press('ShiftLeft', { delay: 120 })
  await page.waitForFunction(() => world.alarm >= 1, null, { timeout: 6000 }).catch(() => {})
  await up()
  await shot('forced')
  check('the hatch, and who', (await told())[0], ['ALARM 1/3 — YOU FORCED A HATCH', null])
})

await browser.close()
if (!played) throw new Error(`no scene is called "${process.env.ONLY}"`)
console.log(failures ? `[who-told] ${failures} failed` : '[who-told] every lamp has its word')
process.exit(failures ? 1 : 0)
