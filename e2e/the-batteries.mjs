// Two on the sofa, one of them on one per cent.
//
// Scripted controllers in the built game, that go dark, blink, and come back at whatever
// place in the browser's list is open:
//
//   • one that somebody plays with goes dark: the run is paused and the card says whose
//   • the button that wakes it gives them their seat, and does not press Resume as well
//   • a blink stops nobody; one lying on the table says nothing
//   • whoever goes on without it is not asked again
//   • both at once: both are named, and each gets their own seat back
//   • with the cards up, on the ride to the next floor, and while they lie there and a
//     friend is getting them up: nothing is lost by it
//   • a debugger, a scenario link and a game friends share are left alone
//   • and the line stands clear of everything on the card, large enough for its glass
//
//   E2E_CHROMIUM=... [BASE_URL=http://127.0.0.1:4173] [ONLY=middle] node e2e/the-batteries.mjs

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(process.env.E2E_OUT ?? new URL('./output', import.meta.url).pathname, 'the-batteries')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}`)
  if (!ok) failures++
}
const part = (name) => !process.env.ONLY || process.env.ONLY === name
const [A, START] = [0, 9]
const SOLO = 'mode=solo&seed=7&scenario=armed&floor=3&draft=off'

const PADS = () => {
  const list = [null, null, null, null]
  const made = {
    odile: { id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', held: new Set(), x: 0 },
    bram: { id: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', held: new Set(), x: 0 },
  }
  window.pads = {
    in: (who) => void (list[list.indexOf(null)] = made[who]),
    out: (who) => void (list[list.indexOf(made[who])] = null),
    down: (who, b) => void made[who].held.add(b),
    up: (who, b) => void made[who].held.delete(b),
    lean: (who, x) => void (made[who].x = x),
  }
  const shown = (f, index) =>
    f && {
      index,
      id: f.id,
      connected: true,
      mapping: 'standard',
      timestamp: performance.now(),
      axes: [f.x, 0, 0, 0],
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: f.held.has(i), touched: f.held.has(i), value: f.held.has(i) ? 1 : 0 })),
    }
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => list.map(shown) })
  const seen = (el) => !!el && el.offsetParent !== null && getComputedStyle(el).display !== 'none'
  window.card = () => seen(document.querySelector('[data-role="pause-menu"]')?.firstElementChild)
  window.line = () => {
    const el = document.querySelector('[data-role="pause-pads"]')
    return seen(el) ? el.innerText.replace(/\s+/g, ' ').trim() : ''
  }
  window.body = (slot) => world.entities.find((e) => e.playerCtl?.playerId === slot)
  /** The line, how large it is on the glass, and what it lies on or falls off. */
  window.place = () => {
    const el = document.querySelector('[data-role="pause-pads"]')
    if (!seen(el)) return 'no line at all'
    const box = (e) => e.getBoundingClientRect()
    const r = box(el)
    const hits = (b) => b.left < r.right - 1 && b.right > r.left + 1 && b.top < r.bottom - 1 && b.bottom > r.top + 1
    const others = [...document.querySelectorAll('[data-role="pause-title"], [data-role="pause-menu"] button, [data-ui-chrome] button')].filter((e) => seen(e) && !el.contains(e))
    return {
      px: Math.round((parseFloat(getComputedStyle(el).fontSize) * r.height) / Math.max(1, el.offsetHeight)),
      off: r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight,
      on: others.filter((e) => hits(box(e))).map((e) => e.textContent),
      cut: [...document.querySelectorAll('[data-role="pause-menu"] .sf-pause__btn')].filter((b) => seen(b) && box(b).bottom > innerHeight).length,
    }
  }
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME, ...(/^https:/.test(BASE) && process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {}) })
/** A page with these at the table, each of them in a seat unless `lying`. */
const sofa = async (query, who, { width = 1920, height = 1080, touch = false, lying = false } = {}) => {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
  const page = await context.newPage()
  page.errors = []
  page.on('pageerror', (e) => page.errors.push(String(e)))
  await page.addInitScript(PADS)
  await page.goto(`${BASE}/?${query}`)
  await page.waitForFunction(() => window.world?.tick > 40, null, { timeout: 60000 })
  for (const w of who) {
    await page.evaluate((w) => pads.in(w), w)
    if (!lying) await tap(page, w, A)
  }
  await page.waitForTimeout(300)
  return page
}
const tap = async (page, who, b, hold = 120) => {
  await page.evaluate(([w, b]) => pads.down(w, b), [who, b])
  await page.waitForTimeout(hold)
  await page.evaluate(([w, b]) => pads.up(w, b), [who, b])
  await page.waitForTimeout(120)
}
const go = (page, how, who) => page.evaluate(([how, who]) => pads[how](who), [how, who])
const look = (page) => page.evaluate(() => ({ card: card(), line: line(), tick: world.tick, top: document.querySelector('.sf-pause__btn').getBoundingClientRect().top }))
/** Does their body walk when they lean on the stick? */
const walks = async (page, who, slot) => {
  const x = await page.evaluate((s) => body(s).pos.x, slot)
  for (const lean of [1, -1]) {
    await page.evaluate(([w, l]) => pads.lean(w, l), [who, lean])
    await page.waitForTimeout(350)
    const now = await page.evaluate((s) => body(s).pos.x, slot)
    await go(page, 'lean', who)
    await page.evaluate((w) => pads.lean(w, 0), who)
    if (Math.abs(now - x) > 0.2) return true
  }
  return false
}

const SCREENS = [
  ['television', { width: 1920, height: 1080 }, 34],
  ['laptop', { width: 1280, height: 720 }, 20],
  ['phone', { width: 852, height: 393, touch: true }, 17],
  ['small phone', { width: 568, height: 320, touch: true }, 17],
]
for (const [name, screen, large] of SCREENS) {
  if (!part(name)) continue
  console.log(name)
  const page = await sofa(SOLO, ['odile', 'bram'], screen)
  await go(page, 'out', 'bram')
  await page.waitForFunction(() => card(), null, { timeout: 4000 }).catch(() => {})
  const gone = await look(page)
  check(gone.card && gone.line === 'P2: controller off Press any button on it', 'player two goes dark: the run waits, and says so', gone.line)
  await page.waitForTimeout(1500)
  check((await look(page)).tick === gone.tick, 'and goes on waiting', (await look(page)).tick - gone.tick)
  const at = await page.evaluate(() => place())
  check(at.px >= large && !at.off && !at.on.length && !at.cut, 'large enough, on the glass, clear of everything', at)
  await page.screenshot({ path: join(OUT, `${name.replace(' ', '-')}.png`) })
  await go(page, 'in', 'bram')
  await tap(page, 'bram', A, 400)
  const back = await look(page)
  check(back.card && back.line === 'P2: controller back Ready when you are' && back.top === gone.top, 'any button wakes it, does not press Resume as well, and moves no button', back)
  await page.screenshot({ path: join(OUT, `${name.replace(' ', '-')}-back.png`) })
  await page.waitForTimeout(750)
  await tap(page, 'bram', A)
  check(!(await look(page)).card && (await walks(page, 'bram', 1)), 'the next one does, and player two walks', !(await look(page)).card)
  check(page.errors.length === 0, 'no errors', page.errors)
  await page.context().close()
}

if (part('blink')) {
  console.log('a blink, and one on the table')
  const page = await sofa(SOLO, ['odile', 'bram'])
  await go(page, 'out', 'bram')
  await page.waitForTimeout(250)
  await go(page, 'in', 'bram')
  await page.waitForTimeout(1200)
  check(!(await look(page)).card && (await walks(page, 'bram', 1)), 'off for a quarter of a second: nobody noticed', (await look(page)).card)
  await page.context().close()
  const lying = await sofa(SOLO, ['bram'], { lying: true })
  await go(lying, 'out', 'bram')
  await lying.waitForTimeout(1500)
  check(!(await look(lying)).card, 'it never sat down: nobody asks', (await look(lying)).card)
  await lying.context().close()
}

if (part('without')) {
  console.log('without it')
  const page = await sofa(SOLO, ['odile', 'bram'])
  await go(page, 'out', 'bram')
  await page.waitForFunction(() => card(), null, { timeout: 4000 }).catch(() => {})
  await page.getByRole('button', { name: 'Resume' }).click({ timeout: 3000 }).catch(() => {})
  await page.waitForTimeout(3000)
  check(!(await look(page)).card, 'Resume goes on without them, and asks no more', (await look(page)).card)
  await go(page, 'in', 'bram')
  await tap(page, 'bram', A)
  check(await walks(page, 'bram', 1), 'and they can come back into it at any time', true)
  await page.context().close()
}

if (part('both')) {
  console.log('both, and somebody by themselves')
  const page = await sofa(SOLO, ['odile', 'bram'])
  for (const w of ['odile', 'bram']) await go(page, 'out', w)
  await page.waitForFunction(() => card(), null, { timeout: 4000 }).catch(() => {})
  check((await look(page)).line === 'P1 and P2: controllers off Press any button on them', 'both are named', (await look(page)).line)
  await page.screenshot({ path: join(OUT, 'both.png') })
  await go(page, 'in', 'bram') // at the place that was Odile's
  await tap(page, 'bram', A)
  check((await look(page)).line === 'P1: controller off Press any button on it', 'player two is back first, and is still player two', (await look(page)).line)
  await go(page, 'in', 'odile')
  await tap(page, 'odile', A)
  await page.waitForTimeout(750)
  await tap(page, 'odile', START)
  await page.waitForTimeout(300)
  const each = [await walks(page, 'odile', 0), await walks(page, 'bram', 1)]
  check(each.every(Boolean), 'each walks their own', each)
  await page.context().close()
  const one = await sofa(SOLO, ['odile'], { width: 852, height: 393, touch: true })
  await go(one, 'out', 'odile')
  await one.waitForFunction(() => card(), null, { timeout: 4000 }).catch(() => {})
  check((await look(one)).line === 'Controller off Press any button on it', 'with nobody beside them it has no number', (await look(one)).line)
  await one.screenshot({ path: join(OUT, 'alone.png') })
  await one.context().close()
}

if (part('middle')) {
  console.log('in the middle of something')
  const hands = (page) => page.evaluate(() => [0, 1].map((s) => JSON.stringify(body(s)?.playerCtl?.draft?.offer ?? null)))
  /** Off, a while, on again, and on with it; what it was like when it went and after. */
  const outAndBack = async (page, ask) => {
    await go(page, 'out', 'bram')
    await page.waitForFunction(() => card(), null, { timeout: 4000 }).catch(() => {})
    const [{ line }, before] = [await look(page), await ask()]
    await page.waitForTimeout(1500)
    const during = await ask()
    await go(page, 'in', 'bram')
    await tap(page, 'bram', A)
    await page.waitForTimeout(750)
    await tap(page, 'bram', A)
    await page.waitForFunction(() => !card(), null, { timeout: 2000 }).catch(() => {})
    return { asked: line.startsWith('P2: controller off'), before, during, after: await ask(), on: !(await look(page)).card }
  }
  const same = ({ before, during, after }) => new Set([before, during, after].map((x) => JSON.stringify(x))).size === 1

  const cards = await sofa('mode=solo&seed=7', ['odile', 'bram'], { width: 1280, height: 720 })
  await cards.waitForFunction(() => [0, 1].every((s) => body(s)?.playerCtl?.draft), null, { timeout: 8000 }).catch(() => {})
  const hand = await outAndBack(cards, () => hands(cards))
  check(hand.asked && hand.on && same(hand) && !hand.after.includes('null'), 'with the cards up: both hands are as they were, and nobody has picked', hand)
  await cards.screenshot({ path: join(OUT, 'cards.png') })
  await cards.waitForTimeout(900)
  await tap(cards, 'bram', A)
  await cards.waitForTimeout(300)
  const [hers, his] = await hands(cards)
  check(hers === hand.after[0] && his === 'null', 'and then he picks his, and hers is still up', { hers, his })
  await cards.context().close()

  const ride = await sofa('mode=solo&seed=7&scenario=armed&floor=3', ['odile', 'bram'], { width: 1280, height: 720 })
  await ride.evaluate(() => {
    for (const e of world.entities) if (e.ai) e.dead = true
    for (const s of [0, 1]) delete body(s).playerCtl.draft
    Object.assign(world.mission, { complete: true, exitUnlocked: true, lockdownTick: world.tick - 99999 })
    const { x, y } = world.level.exit
    for (const at of [body(0).pos, body(0).prevPos]) if (at) Object.assign(at, { x: x + 0.5, y: y + 0.5 })
  })
  await ride.waitForFunction(() => world.floor === 4, null, { timeout: 8000 }).catch(() => {})
  const way = await outAndBack(ride, async () => [await ride.evaluate(() => world.floor), ...(await hands(ride))])
  await ride.screenshot({ path: join(OUT, 'ride.png') })
  check(way.asked && way.on && same(way) && way.after[0] === 4 && !way.after.includes('null'), 'on the ride to the next floor: both are on it, with their cards', way)
  await ride.context().close()

  const lying = await sofa(SOLO, ['odile', 'bram'], { width: 1280, height: 720 })
  await lying.evaluate(() => {
    for (const e of world.entities) if (e.ai) e.dead = true
    const [her, his] = [body(0), body(1)]
    his.health.hp = 0
    his.playerCtl.downed = { bleedTicks: 900, reviveProgress: 0 }
    for (const at of [her.pos, her.prevPos]) if (at) Object.assign(at, { x: his.pos.x, y: his.pos.y })
  })
  await lying.waitForFunction(() => body(1).playerCtl.downed?.reviveProgress > 5, null, { timeout: 5000 }).catch(() => {})
  const wait = await outAndBack(lying, () => lying.evaluate(() => body(1).playerCtl.downed ?? null))
  const kept = JSON.stringify(wait.before) === JSON.stringify(wait.during) && (wait.after === null || wait.after.reviveProgress >= wait.before.reviveProgress)
  check(wait.asked && wait.on && wait.before?.reviveProgress > 5 && kept, 'half way up again: the clock stands, and she goes on where she was', wait)
  await lying.waitForFunction(() => !body(1).playerCtl.downed, null, { timeout: 9000 }).catch(() => {})
  check(await lying.evaluate(() => !body(1).playerCtl.downed && body(1).health.hp > 0), 'and he is up', wait.after)
  check([cards, ride, lying].every((p) => !p.errors.length), 'no errors', [cards, ride, lying].flatMap((p) => p.errors))
  await lying.context().close()
}

if (part('others')) console.log('not theirs to stop')
for (const [what, query] of part('others') ? [['a debugger', `${SOLO}&debug`], ['a scenario link', 'play=quickdraw']] : []) {
  const page = await sofa(query, ['odile'])
  await go(page, 'out', 'odile')
  await page.waitForTimeout(1500)
  check(!(await look(page)).card, `${what}: left alone`, (await look(page)).card)
  await page.context().close()
}
if (part('others')) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  const [host, friend] = [await context.newPage(), await context.newPage()]
  await host.addInitScript(PADS)
  await host.goto(`${BASE}/?transport=tabs&mode=host&name=Odile`)
  await host.getByRole('button', { name: 'Start game' }).waitFor()
  await friend.goto(`${BASE}/?transport=tabs&mode=join&name=Bram`)
  await host.waitForFunction(() => document.querySelectorAll('#players > *').length === 2, null, { timeout: 30000 })
  await host.getByRole('button', { name: 'Start game' }).click()
  await host.waitForFunction(() => window.world?.tick > 30, null, { timeout: 60000 })
  await host.bringToFront() // a page behind another one is given hardly any turns
  await go(host, 'in', 'odile')
  await tap(host, 'odile', A)
  await go(host, 'out', 'odile')
  await host.waitForTimeout(1500)
  const { card, tick } = await look(host)
  await host.waitForTimeout(1500)
  check(!card && (await look(host)).tick > tick, 'a game they share runs on, with no card over it', card)
  await context.close()
}

await browser.close()
console.log(failures ? `${failures} FAILED` : 'all good')
process.exit(failures ? 1 : 0)
