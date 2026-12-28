// Nineteen rivets for one of them, and nothing used to say why. A shot at a hide that
// turns it skids off in streaks, and after a few of those it is said, once: what skids,
// and what does not.
//
// The unit tests (render/plates.test.ts, ui/platesModel.test.ts) hold the rule and both
// phones; here somebody really holds the trigger:
//
//   • thumbs, keys and a controller: after four skids the words stand there, clear of
//     the HUD, of him and of the cards, and go by themselves
//   • told once: not after a reload either
//   • at a mutant: never a word; and not while the boss has the word
//   • twelve of them struck on every tick, on a processor four times slower: what a
//     frame costs, beside the same with round sparks
//
// Run: BASE_URL=http://127.0.0.1:PORT node e2e/skid-off.mjs   ONLY=<part of a name>

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'
import { PADS } from './pads.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4992'
const OUT = join(FILMS, 'skid-off')
mkdirSync(OUT, { recursive: true })
let failures = 0
let played = 0
const check = (what, got, want) => {
  const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want)
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}${ok || typeof want === 'function' ? '' : `, wanted ${JSON.stringify(want)}`}`)
  if (!ok) failures++
}
const WORDS = 'Bullets skid off its plates. Fire bites'

/** How long each frame's work took. Runs before the game does. */
const CLOCK = () => {
  window.took = []
  const real = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = (f) => real((t) => {
    const at = performance.now()
    f(t)
    const ms = performance.now() - at
    // Several things ask for the same frame: it cost what they cost together.
    const last = window.took.at(-1)
    if (last?.t === t) last.ms += ms
    else window.took.push({ t, ms })
  })
}

const HELPERS = () => {
  world.mode = 'normal'
  window.me = () => world.entities.find((e) => e.playerCtl?.playerId === 0)
  for (const e of world.entities) if (e.ai) e.dead = true
  const p = window.me()
  p.health.hp = p.health.max = 1e6
  p.loadout.inventory = p.loadout.inventory.filter((s) => s.itemId !== 'grenade')
  Object.assign(p.loadout.inventory.find((i) => i.itemId === p.combat.weapon), { mods: [] })
  const { level } = world
  const bare = (x, y) => [-1, 0, 1].every((dy) => [-1, 0, 1, 2, 3, 4, 5, 6].every((dx) => !level.solid[(y + dy) * level.w + x + dx]))
  const props = world.entities.filter((e) => !e.playerCtl && !e.dead)
  let spot
  for (let y = 12; y < level.h - 13 && !spot; y++)
    for (let x = 21; x < level.w - 21 && !spot; x++)
      if (bare(x, y) && !props.some((e) => e.pos.x > x - 1 && e.pos.x < x + 7 && Math.abs(e.pos.y - y) < 2)) spot = { x: x + 0.5, y: y + 0.5 }
  if (!spot) throw new Error('no clear shot on this floor')
  for (const q of [p.pos, p.prevPos]) Object.assign(q, spot)
  window.rooted = []
  window.ring = []
  /** One of them, `dx` tiles to the right, who stands there and takes it. */
  window.stand = (who, dx, dy = 0) => {
    const { x, y } = window.me().pos
    sporefall.verb(`spawn npc ${who} ${x + dx} ${y + dy}`)
    const e = world.entities.at(-1)
    e.ai = undefined
    e.health.hp = e.health.max = 1e6
    window.rooted.push([e, { x: x + dx, y: y + dy }])
    for (const q of [e.pos, e.prevPos]) Object.assign(q, { x: x + dx, y: y + dy })
    return e.id
  }
  const boxOf = (e) => {
    const r = e.getBoundingClientRect()
    return r.width && r.height && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none' ? { l: r.left, t: r.top, r: r.right, b: r.bottom } : null
  }
  const meets = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b
  window.said = () => {
    const el = document.querySelector('[data-role="trick"]')
    return el && boxOf(el) ? el.innerText.replace(/\s+/g, ' ').trim() : null
  }
  // Counted as the sim goes, and not as this browser finds the time to draw.
  window.hits = 0
  const game = window.__sporefall
  const tick = game.tick.bind(game)
  game.tick = () => {
    for (const [e, at] of window.rooted) Object.assign(e.pos, at) // no blow pushes it out of the line of fire
    tick()
    world.events.push(...window.ring.splice(0))
    window.hits += world.events.filter((e) => e.type === 'hit').length
  }
  window.told = []
  window.lay = new Set()
  const look = () => {
    const s = window.said()
    if (s && s !== window.told.at(-1)) window.told.push(s)
    const el = document.querySelector('[data-role="trick"]')
    const box = s && boxOf(el)
    if (box) {
      if (box.l < 0 || box.t < 0 || box.r > innerWidth || box.b > innerHeight) window.lay.add('the edge of the glass')
      for (const e of document.querySelectorAll('[data-hud-box]')) {
        const b = e !== el && !('glassEdge' in e.dataset) && boxOf(e)
        if (b && meets(box, b)) window.lay.add(e.dataset.role || e.id || e.textContent.slice(0, 20) || e.tagName)
      }
    }
    requestAnimationFrame(look)
  }
  look()
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const KNOWN = {
  'sporefall.firstSteps': { v: 1, thumbs: { walk: true, shoot: true }, keys: { walk: true, shoot: true } },
  // The other lines have a film of their own (told-once.mjs).
  'sporefall.tricks': { v: 1, keys: { roll: 5, grenade: 5, throw: 5 }, pad: { roll: 5, grenade: 5, throw: 5 } },
}
const scene = async (name, { viewport, touch = false, pads = 0 }, play) => {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  played++
  console.log(name)
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 })
  await ctx.addInitScript(PADS)
  await ctx.addInitScript(CLOCK)
  await ctx.addInitScript((known) => {
    for (const [k, v] of Object.entries(known)) if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v))
  }, KNOWN)
  const page = await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  const open = async () => {
    await page.goto(`${BASE}/?mode=solo&debug&e2e=1&scenario=armed&floor=3&draft=off&seed=1`)
    await page.waitForFunction(() => window.world?.tick > 25, null, { timeout: 90000 })
    await page.evaluate(HELPERS)
    if (pads) {
      await page.evaluate((k) => window.plugIn(k), pads)
      for (const on of [true, false]) {
        await page.evaluate((on) => window.press(0, 0, on), on)
        await page.waitForTimeout(300)
      }
    }
    await page.waitForTimeout(1500) // the camera gets there first
  }
  const touches = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts })
  /** Aim to the right and hold, with whatever is in these hands. */
  const fire = async (on) => {
    const { width: W, height: H } = viewport
    if (touch && !pads) {
      if (!on) return touches('touchEnd', [])
      const at = { x: W * 0.8, y: H * 0.72, id: 1 }
      await touches('touchStart', [at])
      for (const d of [12, 28, 44]) await touches('touchMove', [{ ...at, x: at.x + d }])
    } else if (pads) {
      await page.evaluate((on) => {
        window.__pads[0].axes[2] = on ? 1 : 0
        window.press(0, 7, on)
      }, on)
    } else if (on) {
      const p = await page.evaluate(() => window.__project(window.me().pos.x + 4, window.me().pos.y - 0.4))
      await page.mouse.move(p.x, p.y)
      await page.mouse.down()
    } else await page.mouse.up()
  }
  const shot = (n) => page.screenshot({ path: join(OUT, `${name.replace(/[^a-z0-9]+/gi, '-')}-${n}.png`) })
  const says = (ms) => page.waitForFunction(() => window.said() !== null, null, { timeout: ms }).then(() => true, () => false)
  await open()
  await play({ page, open, fire, shot, says, cdp })
  check('it never lay on anything', await page.evaluate(() => [...window.lay]), [])
  check('no page errors', errs, [])
  await ctx.close()
}

const told = async ({ page, open, fire, shot, says }) => {
  await page.evaluate(() => void window.stand('brute', 4))
  check('nobody has fired: not a word', await page.evaluate(() => window.told), [])
  await fire(true)
  check('after a few of them it is said', await says(20000), true)
  check('not at the first', await page.evaluate(() => window.hits), (n) => n >= 4)
  check('the words', await page.evaluate(() => window.said()), WORDS)
  await page.waitForTimeout(500)
  await shot('said')
  await page.waitForFunction(() => window.said() === null, null, { timeout: 30000 }).catch(() => {})
  check('and it goes, with the trigger still held', await page.evaluate(() => window.said()), null)
  check('told', await page.evaluate(() => localStorage.getItem('sporefall.plates')), '1')
  await fire(false)
  await open()
  await page.evaluate(() => void window.stand('brute', 4))
  await fire(true)
  await page.waitForFunction(() => window.hits >= 9, null, { timeout: 60000 })
  check('after a reload, nine more: not a word', await page.evaluate(() => window.told), [])
  await fire(false)
}

const phone = { touch: true }
await scene('thumbs 852x393', { viewport: { width: 852, height: 393 }, ...phone }, told)
await scene('thumbs 568x320', { viewport: { width: 568, height: 320 }, ...phone }, told)
await scene('keys 1280x720', { viewport: { width: 1280, height: 720 } }, told)
await scene('controller 1280x720', { viewport: { width: 1280, height: 720 }, pads: 1 }, told)

await scene('the boss has the word 852x393', { viewport: { width: 852, height: 393 }, ...phone }, async ({ page, fire, says, shot }) => {
  await page.evaluate(() => {
    window.stand('brute', 4)
    const id = window.stand('boss', 5, 3)
    const card = document.querySelector('[data-role="boss-card"]')
    window.card = { up: 0, both: 0 }
    const see = () => {
      if (card.style.opacity === '1') {
        window.card.up++
        if (window.said()) window.card.both++
      }
      requestAnimationFrame(see)
    }
    see()
    const boss = world.entities.find((e) => e.id === id)
    window.ring.push({ type: 'bossReveal', entityId: id, x: boss.pos.x, y: boss.pos.y, maxHp: 1000 })
  })
  await fire(true)
  await page.waitForFunction(() => window.card.up > 0 && window.hits >= 6 && document.querySelector('[data-role="boss-card"]').style.opacity === '1', null, { timeout: 30000 })
  await shot('his-name')
  check('when his name is off the screen, it is said', await says(20000), true)
  await fire(false)
  const { up, both } = await page.evaluate(() => window.card)
  check('his name was up', up, (n) => n > 10)
  check('and not once beside it', both, 0)
})

await scene('a mutant 852x393', { viewport: { width: 852, height: 393 }, ...phone }, async ({ page, fire, shot }) => {
  await page.evaluate(() => void window.stand('mutant', 4))
  await fire(true)
  await page.waitForFunction(() => window.hits >= 10, null, { timeout: 60000 })
  await shot('no-word')
  check('ten hits and not a word', await page.evaluate(() => window.told), [])
  check('nor is it kept as told', await page.evaluate(() => localStorage.getItem('sporefall.plates')), null)
  await fire(false)
})

await scene('twelve at once 852x393', { viewport: { width: 852, height: 393 }, ...phone }, async ({ page, shot, cdp }) => {
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  const cost = async (who) => {
    await page.evaluate((who) => {
      for (const e of world.entities) if (e.kind === 'npc') e.dead = true
      window.all = Array.from({ length: 12 }, (_, i) => window.stand(who, 1.5 + (i % 4), Math.floor(i / 4) - 1))
      if (!window.hooked) {
        window.hooked = true
        const s = window.__sporefall
        const t = s.tick
        s.tick = () => {
          t()
          // As the sim leaves it when a blow has landed on each of them.
          for (const id of window.all) {
            const e = world.entities.find((q) => q.id === id)
            if (!e) continue
            e.status ??= { stun: 0, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
            e.status.hitFlashUntil = world.tick - 1 + 3
            world.events.push({ type: 'hit', x: e.pos.x, y: e.pos.y, targetId: e.id, amount: 5 })
          }
        }
      }
    }, who)
    await page.waitForTimeout(1500)
    await page.evaluate(() => void (window.took.length = 0))
    await page.waitForTimeout(5000)
    const took = (await page.evaluate(() => window.took.map((f) => f.ms))).sort((a, b) => a - b)
    return +took[Math.floor(took.length / 2)].toFixed(1)
  }
  const sparks = await cost('mutant')
  const skids = await cost('brute')
  await shot('at-once')
  console.log(`       a frame's work, half of them take less: ${sparks} ms with round sparks, ${skids} ms with skids`)
  check('skids cost no more than sparks and a little', skids, (n) => n <= sparks * 1.25 + 2)
})

await browser.close()
if (!played) {
  console.error('[skid-off] nothing played')
  process.exit(1)
}
if (failures) {
  console.error(`[skid-off] FAIL (${failures})`)
  process.exit(1)
}
console.log('[skid-off] seen to skid, said once')
