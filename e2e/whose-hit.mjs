// "Was that me?" Nobody asks it any more.
//
// Scripted controllers with motors that write down what they are asked for, in the built
// game, two on one sofa:
//
//   • a monster bites one of them: that one hums, the other does not
//   • a real barrel goes off beside one: only that one; between them, both
//   • a shot of their own that lands is not felt
//   • the pause card stops what still hums, and nothing hums behind it
//   • one that never sat down is silent, and one with no motor breaks nothing
//   • the switch in the settings
//   • its strength, from the sofa: a controller walks to it, moves it and feels each step
//
//   E2E_CHROMIUM=... [BASE_URL=http://127.0.0.1:4173] node e2e/whose-hit.mjs
//
// What each hand was asked to feel, and when, is written to whose-hit.json.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(process.env.E2E_OUT ?? new URL('./output', import.meta.url).pathname, 'whose-hit')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}`)
  if (!ok) failures++
}
const [A, START, DOWN, LEFT, RIGHT] = [0, 9, 13, 14, 15]

const PADS = () => {
  const list = [null, null, null, null]
  window.felt = []
  const motor = (who) => ({
    playEffect: (kind, p) => {
      felt.push({ who, kind, at: Math.round(performance.now()), tick: window.world?.tick, ...p })
      return Promise.resolve('complete')
    },
    reset: () => {
      felt.push({ who, kind: 'stop', at: Math.round(performance.now()), tick: window.world?.tick })
      return Promise.resolve('complete')
    },
  })
  const make = (id, vibrationActuator) => ({ id: `${id} (STANDARD GAMEPAD Vendor: 045e Product: 0b13)`, held: new Set(), vibrationActuator })
  const made = {
    odile: make('Odile', motor('odile')),
    bram: make('Bram', motor('bram')),
    spare: make('Spare', motor('spare')),
    old: make('Old', undefined),
    sulky: make('Sulky', { playEffect: () => Promise.reject(new DOMException('no such effect', 'NotSupportedError')) }),
  }
  window.pads = {
    in: (who) => void (list[list.indexOf(null)] = made[who]),
    down: (who, b) => void made[who].held.add(b),
    up: (who, b) => void made[who].held.delete(b),
  }
  const shown = (f, index) =>
    f && {
      index,
      id: f.id,
      connected: true,
      mapping: 'standard',
      timestamp: performance.now(),
      axes: [0, 0, 0, 0],
      vibrationActuator: f.vibrationActuator,
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: f.held.has(i), touched: f.held.has(i), value: f.held.has(i) ? 1 : 0 })),
    }
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => list.map(shown) })
  window.body = (slot) => world.entities.find((e) => e.playerCtl?.playerId === slot)
  /** The two of them on open floor, `apart` tiles from each other, whole, and nobody else about. */
  window.stage = (apart, slots = [0, 1]) => {
    const { level } = world
    for (const e of world.entities) if (!e.playerCtl) e.dead = true
    const clear = (x, y) => {
      for (let i = -4; i <= apart + 4; i++) for (let j = -1; j <= 1; j++) if (level.solid[(y + j) * level.w + x + i] !== 0) return false
      return true
    }
    for (let y = 3; y < level.h - 3; y++)
      for (let x = 5; x < Math.min(level.w, 80) - apart - 5; x++)
        if (clear(x, y)) {
          slots.forEach((slot, i) => {
            for (const p of [body(slot).pos, body(slot).prevPos]) Object.assign(p, { x: x + 0.5 + i * apart, y: y + 0.5 })
            Object.assign(body(slot).health, { hp: 900, max: 900 })
          })
          felt.length = 0
          return (window.spot = { x: x + 0.5, y: y + 0.5 })
        }
    throw new Error(`no open floor for ${apart} tiles`)
  }
  window.put = (what, x, y, more) => Object.assign(world.byId.get(JSON.parse(__verb(`spawn ${what} ${x} ${y}`)).id), more)
  window.whole = (slot) => body(slot).health.hp === body(slot).health.max
  /** What we do has to fall inside a tick: whatever happened before it began is forgotten. */
  const due = []
  window.inATick = (act) => {
    if (!world.events.ours)
      world.events = new Proxy(Object.assign([...world.events], { ours: true }), {
        set: (all, k, v) => ((all[k] = v), k === 'length' && v === 0 && due.splice(0).forEach((f) => f()), true),
      })
    due.push(act)
  }
  const shot = (x, y, ownerId) => put('projectile bullet', x, y - 0.6, { vel: { x: 0, y: 1 }, projectile: { ownerId, damage: 40, ttl: 20 } })
  /** A barrel at so many tiles from the first of them, and a real bullet that finds it. */
  window.boom = (dx) => {
    put('interactable barrel', spot.x + dx, spot.y, { health: { hp: 15, max: 15, iframes: 0 }, flammable: true })
    inATick(() => shot(spot.x + dx, spot.y, 0))
  }
  /** Something that stands still and gets a bullet of the first of them. */
  window.target = (dx) => {
    window.stood = put('npc mutant', spot.x + dx, spot.y)
    delete stood.ai
    inATick(() => shot(spot.x + dx, spot.y, body(0).id))
  }
  window.who = () => Object.fromEntries(['odile', 'bram', 'spare'].map((w) => [w, felt.filter((f) => f.who === w && f.kind !== 'stop').length]))
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME, ...(/^https:/.test(BASE) && process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {}) })
const tap = async (page, who, b, hold = 120) => {
  await page.evaluate(([w, b]) => pads.down(w, b), [who, b])
  await page.waitForTimeout(hold)
  await page.evaluate(([w, b]) => pads.up(w, b), [who, b])
  await page.waitForTimeout(120)
}
const errorsOf = (page) => {
  page.errors = []
  page.on('pageerror', (e) => page.errors.push(String(e)))
}
const sofa = async (who, { width = 1280, height = 720, lying = [] } = {}) => {
  const page = await (await browser.newContext({ viewport: { width, height } })).newPage()
  errorsOf(page)
  await page.addInitScript(PADS)
  await page.goto(`${BASE}/?mode=solo&seed=7&scenario=armed&floor=3&draft=off&e2e=1`)
  await page.waitForFunction(() => window.world?.tick > 40, null, { timeout: 60000 })
  for (const w of [...lying, ...who]) await page.evaluate((w) => pads.in(w), w)
  for (const w of who) await tap(page, w, A)
  await page.waitForTimeout(300)
  return page
}
const who = (page) => page.evaluate(() => who())
const film = {}

console.log('a monster')
const page = await sofa(['odile', 'bram'], { lying: ['spare'] })
await page.evaluate(() => stage(6))
await page.evaluate(() => put('npc mutant', spot.x + 7.2, spot.y))
await page.waitForFunction(() => !whole(1), null, { timeout: 30000 })
await page.waitForTimeout(2500)
film.monster = await page.evaluate(() => ({ felt, odile: whole(0), bram: whole(1) }))
await page.screenshot({ path: join(OUT, 'monster.png') })
check(film.monster.odile && !film.monster.bram, 'it bit player two and nobody else', [film.monster.odile, film.monster.bram])
{
  const { odile, bram, spare } = await who(page)
  check(bram > 0 && odile === 0, 'player two’s hands know it, player one’s do not', { odile, bram })
  check(spare === 0, 'the one on the table that never sat down is silent', spare)
}

console.log('barrels')
for (const [what, apart, at, want] of [
  ['beside player one', 14, -2.5, [1, 0]],
  ['beside player two', 14, 16.5, [0, 1]],
  ['between them', 6, 3, [1, 1]],
]) {
  await page.evaluate((apart) => stage(apart), apart)
  await page.waitForTimeout(700)
  await page.evaluate((dx) => ((felt.length = 0), boom(dx)), at)
  await page.waitForFunction(() => felt.length > 0, null, { timeout: 10000 }).catch(() => {})
  await page.waitForTimeout(500)
  film[what] = await page.evaluate(() => ({ felt }))
  const { odile, bram } = await who(page)
  check([odile, bram].every((n, i) => n > 0 === want[i] > 0), what, { odile, bram })
}

console.log('a shot of their own')
await page.evaluate(() => stage(6))
await page.waitForTimeout(700)
await page.evaluate(() => ((felt.length = 0), target(-3)))
await page.waitForTimeout(900)
{
  const { odile, bram } = await who(page)
  const landed = await page.evaluate(() => stood.health.hp < stood.health.max)
  check(landed && odile + bram === 0, 'lands, and is not felt', { landed, odile, bram })
}

console.log('the pause card')
let hums, during
// On a slow machine the hum can be over before the press is heard: then once more.
for (let go = 0; go < 6 && !during; go++) {
  await page.evaluate(() => stage(6))
  await page.waitForTimeout(700)
  await page.evaluate(() => {
    felt.length = 0
    window.cardAt = 0
    const card = () => document.querySelector('[data-role="pause-menu"]')?.firstElementChild?.offsetParent
    boom(3)
    // Start, the moment the first hum begins.
    const wait = () => (felt.length ? pads.down('odile', 9) : requestAnimationFrame(wait))
    const watch = () => (card() ? (cardAt = performance.now()) : requestAnimationFrame(watch))
    wait()
    watch()
  })
  await page.waitForFunction(() => cardAt, null, { timeout: 10000 })
  await page.waitForTimeout(200)
  await page.evaluate(() => pads.up('odile', 9))
  hums = await page.evaluate(() => felt.map((f) => [f.who, f.kind, f.at]))
  during = await page.evaluate(() => felt[0].at + felt[0].duration > cardAt)
  const before = hums.length
  await page.waitForTimeout(800)
  if (during) check((await page.evaluate(() => felt.length)) === before, 'behind it nothing hums', before)
  await page.waitForTimeout(700)
  await tap(page, 'odile', START)
  await page.waitForTimeout(300)
}
check(during && ['odile', 'bram'].every((w) => hums.some(([who, kind]) => who === w && kind === 'stop')), 'it stops what still hums, in both', hums)

console.log('the switch')
await page.locator('button[aria-label="Settings"]').click()
await page.waitForTimeout(200)
await page.screenshot({ path: join(OUT, 'settings.png') })
check(await page.locator('#hen').isVisible(), 'is there without a phone, and so is the strength', await page.locator('#hin').isVisible())
await page.locator('#hen').uncheck()
await page.locator('button[aria-label="Settings"]').click()
await page.evaluate(() => stage(6))
await page.waitForTimeout(500)
await page.evaluate(() => ((felt.length = 0), boom(3)))
await page.waitForTimeout(900)
check((await page.evaluate(() => felt.length)) === 0, 'off is off', await who(page))
check(page.errors.length === 0, 'no errors', page.errors)
await page.context().close()

console.log('the strength, from the sofa')
{
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage()
  errorsOf(page)
  await page.addInitScript(PADS)
  await page.goto(`${BASE}/?e2e=1`)
  await page.waitForSelector('[data-role=start-menu]', { timeout: 60000 })
  await page.evaluate(() => (pads.in('odile'), pads.in('bram')))
  await page.waitForTimeout(1500) // a menu nobody asked for hears hands that have been still (restedHands.ts)
  const ring = () => page.evaluate(() => [...document.querySelectorAll('button, select, input')].find((e) => e.style.boxShadow.includes('255, 215, 106') || e.style.boxShadow.includes('#ffd76a')))
  const walk = async (what) => {
    for (let i = 0; i < 30; i++) {
      if (await page.evaluate((what) => [...document.querySelectorAll('button, select, input')].some((e) => /255, 215, 106|#ffd76a/.test(e.style.boxShadow) && (e.id === what || e.textContent.includes(what))), what)) return true
      await tap(page, 'bram', DOWN, 90)
    }
    return false
  }
  check((await walk('Settings')) && (await tap(page, 'bram', A), await page.locator('#hin').isVisible()), 'player two opens the settings', await ring())
  check(await walk('hin'), 'and gets to the strength', await ring())
  await page.evaluate(() => (felt.length = 0))
  const steps = []
  for (const way of [LEFT, LEFT, LEFT, RIGHT]) {
    await tap(page, 'bram', way)
    steps.push(await page.evaluate(() => Number(document.querySelector('#hin').value)))
  }
  check(JSON.stringify(steps) === '[0.6,0.5,0.4,0.5]', 'left is less, right is more', steps)
  film.strength = await page.evaluate(() => felt)
  const strong = film.strength.filter((f) => f.who === 'bram' && f.kind !== 'stop').map((f) => Math.round(f.strongMagnitude * 100) / 100)
  check(JSON.stringify(strong) === '[0.54,0.45,0.36,0.45]', 'and each step is felt, as strong as chosen', strong)
  check((await who(page)).odile === 0, 'in the hands that choose it, and no others', await who(page))
  await page.screenshot({ path: join(OUT, 'strength.png') })
  await page.reload()
  await page.waitForSelector('[data-role=start-menu]', { timeout: 60000 })
  check((await page.evaluate(() => Number(document.querySelector('#hin').value))) === 0.5, 'it is kept', await page.evaluate(() => document.querySelector('#hin').value))
  check(page.errors.length === 0, 'no errors', page.errors)
  await page.context().close()
}

console.log('no motor, and one that will not')
{
  const page = await sofa(['old', 'sulky'])
  await page.evaluate(() => stage(6))
  await page.evaluate(() => (boom(3), put('npc mutant', spot.x + 7.2, spot.y)))
  await page.waitForFunction(() => !whole(1), null, { timeout: 30000 })
  const tick = await page.evaluate(() => world.tick)
  await page.waitForTimeout(500)
  check((await page.evaluate(() => world.tick)) > tick && page.errors.length === 0, 'the game goes on, without a word', page.errors)
  await page.context().close()
}

console.log('a friend on another phone')
{
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  const [host, friend] = [await context.newPage(), await context.newPage()]
  for (const p of [host, friend]) {
    errorsOf(p)
    await p.addInitScript(PADS)
  }
  await host.goto(`${BASE}/?transport=tabs&mode=host&name=Odile&e2e=1`)
  await host.getByRole('button', { name: 'Start game' }).waitFor()
  await friend.goto(`${BASE}/?transport=tabs&mode=join&name=Bram&e2e=1`)
  await host.waitForFunction(() => document.querySelectorAll('#players > *').length === 2, null, { timeout: 30000 })
  await host.getByRole('button', { name: 'Start game' }).click()
  await host.waitForFunction(() => window.world?.tick > 30, null, { timeout: 60000 })
  await friend.waitForTimeout(6000)
  await host.evaluate(() => pads.in('odile'))
  await friend.evaluate(() => pads.in('bram'))
  await tap(host, 'odile', A)
  await tap(friend, 'bram', A)
  await host.evaluate(() => stage(6))
  await friend.waitForTimeout(700)
  await friend.evaluate(() => (felt.length = 0))
  await host.evaluate(() => {
    felt.length = 0
    // Nothing can be set down in a shared game, so the bite comes without the teeth.
    inATick(() => {
      const e = body(1)
      e.health.hp -= 12
      world.events.push({ type: 'hit', x: e.pos.x, y: e.pos.y, targetId: e.id, amount: 12 })
    })
  })
  await host.waitForFunction(() => !whole(1), null, { timeout: 30000 })
  await friend.waitForTimeout(1500)
  const [here, there] = [await who(host), await who(friend)]
  check(there.bram > 0 && here.odile === 0, 'their bite is felt over there, and not here', { there: there.bram, here: here.odile })
  check(host.errors.length + friend.errors.length === 0, 'no errors', [...host.errors, ...friend.errors])
  await context.close()
}

writeFileSync(join(OUT, 'whose-hit.json'), JSON.stringify(film, null, 1))
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all good')
process.exit(failures ? 1 : 0)
