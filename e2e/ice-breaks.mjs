// Three stand frozen to the deck, and somebody rolls a grenade between them. What is left
// is ice, and by the time the smoke is off it nobody could say who had been whom.
//
// A real throw at real ice, on our own clock from the blast on, tick by tick:
//
//   • all three go to pieces, and it is ice that flies: none of them falls over in one piece
//   • a second later the pieces lie there, and the medkit and the card that lay among them
//     are as plain to see as before
//   • two seconds after the blow there is none left
//   • with "Steady picture" on they lie there at once, and nothing flies
//   • and a big one, shot in the ice, stands there still: only the ice comes off it, in chips
//
//   E2E_CHROMIUM=... [BASE_URL=https://.../betas/<name>] node e2e/ice-breaks.mjs

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4992'
const OUT = join(FILMS, 'ice-breaks')
mkdirSync(OUT, { recursive: true })
let failed = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}`)
  if (!ok) failed++
}
const proxy = /^https/.test(BASE) && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME, proxy })

const CROWD = [['civilian', -0.2, -0.9], ['brute', 1.1, 0.1], ['warden', 0, 1.1]]
for (const [name, steady, size] of [
  ['a phone', false, { width: 852, height: 393 }],
  ['steady, a small phone', true, { width: 568, height: 320 }],
]) {
  console.log(name)
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: 2 })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`${BASE}/?mode=solo&seed=7&draft=off&debug&e2e=1`)
  await page.waitForFunction(() => window.world?.tick > 30, null, { timeout: 90000 })
  if (steady) {
    await page.locator('button[aria-label="Settings"]').click()
    await page.locator('#steady').click()
    await page.locator('button[aria-label="Settings"]').click()
  }
  const at = await page.evaluate((crowd) => {
    delete world.calm
    const me = world.entities.find((e) => e.playerCtl)
    const { level } = world
    for (const e of world.entities) if (e.ai || e.kind === 'object') e.dead = true
    const bare = (x, y) => [...Array(70)].every((_, i) => !level.solid[(y + Math.floor(i / 10) - 3) * level.w + x + (i % 10) - 4])
    let at
    for (let y = 6; y < level.h - 6 && !at; y++) for (let x = 8; x < level.w - 8 && !at; x++) if (bare(x, y)) at = [x + 0.5, y + 0.5]
    sporefall.verb(`teleport ${me.id} ${at[0] - 3.5} ${at[1]}`)
    me.loadout.inventory.push({ itemId: 'grenade', qty: 2, mods: [] })
    // The clock stops on the tick it happens, and from then on goes when it is told.
    const game = window.__sporefall
    const tick = game.tick.bind(game)
    window.steps = Infinity
    game.tick = () => {
      if (window.steps <= 0) return
      window.steps--
      tick()
      if (!window.broke && world.events.some((e) => e.type === 'shatter')) {
        window.broke = world.events.filter((e) => e.type === 'shatter').length
        window.steps = 0
      }
    }
    for (const [who, dx, dy] of crowd) {
      sporefall.verb(`spawn npc ${who} ${at[0] + dx} ${at[1] + dy}`)
      const e = world.entities.at(-1)
      Object.assign(e, { speed: 0, fx: { frozen: { until: world.tick + 3000 } } })
      e.health.hp = e.health.max = 40
    }
    // What they had been guarding.
    for (const [what, archetype, dx] of [['medkit', 'pickup.medkit', 0.3], ['frost', 'mod.frost', 1.6]]) {
      sporefall.verb(`spawn pickup grenade ${at[0] + dx} ${at[1] + 1.7}`)
      Object.assign(world.entities.at(-1), { archetype, pickup: { itemId: what, qty: 1 } })
    }
    return at
  }, CROWD)
  await page.waitForTimeout(900)

  /** One picture, and in it: how much ice, and how much of the medkit and of the card. */
  const look = async (tag) => {
    const shot = (await page.screenshot({ path: join(OUT, `${name.replace(/\W+/g, '-')}-${tag}.png`) })).toString('base64')
    return page.evaluate(async ({ shot, x, y }) => {
      const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${shot}`)).blob())
      const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d')
      c.drawImage(img, 0, 0)
      const k = img.width / innerWidth
      const count = (x, y, w, h, ...colours) => {
        const [a, b] = [window.__project(x, y), window.__project(x + w, y + h)]
        const d = c.getImageData(Math.round(a.x * k), Math.round(a.y * k), Math.round((b.x - a.x) * k), Math.round((b.y - a.y) * k)).data
        let n = 0
        for (let i = 0; i < d.length; i += 4) if (colours.some((hex) => [16, 8, 0].every((s, j) => Math.abs(d[i + j] - ((hex >> s) & 255)) <= 18))) n++
        return n
      }
      // Two shades that ice has and nothing else on this deck: a wet coat has neither.
      return { ice: count(x - 2.5, y - 3, 6, 6, 0x4d8db3, 0x7dbbd8), medkit: count(x - 0.2, y + 1.2, 1, 1, 0xe8e8e8), card: count(x + 1.1, y + 1.2, 1, 1, 0x45d8ff) }
    }, { shot, x: at[0], y: at[1] })
  }
  const go = async (n) => {
    await page.evaluate((n) => (window.steps = n), n)
    await page.waitForFunction(() => window.steps === 0)
    await page.waitForTimeout(200)
  }
  await page.mouse.move(size.width / 2 + 90, size.height / 2)
  await page.keyboard.press('KeyG')
  await page.waitForFunction(() => window.broke, null, { timeout: 20000 })
  await page.mouse.move(size.width / 2 + 90, 6)
  const broke = await page.evaluate(() => window.broke)
  check(broke === CROWD.length, 'the blast broke all three', broke)
  await go(1)
  // At first the fire hides a steady one; there they lie, once it is out.
  const flying = await look('01')
  if (!steady) check(flying.ice > 300, 'it is ice that flies', flying.ice)
  await go(13)
  const landing = await look('14')
  check(landing.ice > 200, 'and out of the smoke come pieces', landing.ice)
  await go(20)
  const lying = await look('34')
  check(lying.ice > 200, 'a second after the blow they lie there', lying.ice)
  if (steady) check(Math.abs(lying.ice - landing.ice) < 0.6 * lying.ice, 'where they lay before: nothing flew', [landing.ice, lying.ice])
  await go(40)
  const gone = await look('74')
  check(gone.ice < 40, 'another one, and there is none left', gone.ice)
  for (const what of ['medkit', 'card']) check(gone[what] > 40 && lying[what] > 0.85 * gone[what], `the ${what} was as plain to see among them as it is without`, [lying[what], gone[what]])
  check(errors.length === 0, 'no page errors', errors)
  await page.close()
}

{
  console.log('one too tough to break')
  const page = await browser.newPage({ viewport: { width: 852, height: 393 }, deviceScaleFactor: 2 })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`${BASE}/?mode=solo&seed=7&draft=off&debug&e2e=1`)
  await page.waitForFunction(() => window.world?.tick > 30, null, { timeout: 90000 })
  const at = await page.evaluate(() => {
    delete world.calm
    const me = world.entities.find((e) => e.playerCtl)
    const { level } = world
    for (const e of world.entities) if (e.ai || e.kind === 'object') e.dead = true
    const bare = (x, y) => [...Array(70)].every((_, i) => !level.solid[(y + Math.floor(i / 10) - 3) * level.w + x + (i % 10) - 4])
    let at
    for (let y = 6; y < level.h - 6 && !at; y++) for (let x = 8; x < level.w - 8 && !at; x++) if (bare(x, y)) at = [x + 0.5, y + 0.5]
    sporefall.verb(`teleport ${me.id} ${at[0] - 3.5} ${at[1]}`)
    sporefall.verb(`spawn npc brute ${at[0]} ${at[1]}`)
    const big = world.entities.at(-1)
    Object.assign(big, { speed: 0, fx: { frozen: { until: world.tick + 3000 } } })
    big.health.hp = big.health.max = 900
    const game = window.__sporefall
    const tick = game.tick.bind(game)
    window.steps = Infinity
    game.tick = () => {
      if (window.steps <= 0) return
      window.steps--
      tick()
      if (!window.shot && world.events.some((e) => e.type === 'hit' && e.targetId === big.id)) {
        window.shot = true
        window.steps = 0
      }
    }
    window.big = big.id
    return at
  })
  await page.waitForTimeout(900)
  const look = async (tag) => {
    const shot = (await page.screenshot({ path: join(OUT, `tough-${tag}.png`) })).toString('base64')
    return page.evaluate(async ({ shot, x, y }) => {
      const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${shot}`)).blob())
      const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d')
      c.drawImage(img, 0, 0)
      const k = img.width / innerWidth
      const [a, b] = [window.__project(x - 2.5, y - 3), window.__project(x + 3.5, y + 3)]
      const d = c.getImageData(Math.round(a.x * k), Math.round(a.y * k), Math.round((b.x - a.x) * k), Math.round((b.y - a.y) * k)).data
      const of = (...colours) => {
        let n = 0
        for (let i = 0; i < d.length; i += 4) if (colours.some((hex) => [16, 8, 0].every((s, j) => Math.abs(d[i + j] - ((hex >> s) & 255)) <= 18))) n++
        return n
      }
      return { ice: of(0x4d8db3, 0x7dbbd8), hide: of(0xb08d50, 0xcbb277), there: world.byId.has(window.big) }
    }, { shot, x: at[0], y: at[1] })
  }
  const go = async (n) => {
    await page.evaluate((n) => (window.steps = n), n)
    await page.waitForFunction(() => window.steps === 0)
    await page.waitForTimeout(200)
  }
  const p = await page.evaluate(([x, y]) => window.__project(x, y), at)
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.waitForFunction(() => window.shot, null, { timeout: 20000 })
  await page.mouse.up()
  await go(6)
  const flying = await look('06')
  check(flying.ice > 100, 'its ice flies off in chips', flying.ice)
  await go(24)
  const lying = await look('30')
  check(lying.there && lying.hide > 100, 'and it stands there, in one piece', lying)
  await go(44)
  const gone = await look('74')
  check(gone.ice < 40 && gone.there, 'after two seconds the floor is clean and it still stands', gone)
  check(errors.length === 0, 'no page errors', errors)
  await page.close()
}
await browser.close()
console.log(failed ? `\n${failed} FAILED` : '\nall pass')
process.exit(failed ? 1 : 0)
