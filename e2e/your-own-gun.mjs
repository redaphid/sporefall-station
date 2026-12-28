// Four on one sofa, and the pause card is about all four of their guns.
//
// Scripted controllers in the built game:
//
//   • everybody has a card, in the colour of the ring at their feet, and whoever pressed
//     Start finds theirs at the top
//   • all of it is on the glass, whole, and across nothing: seven screens, two and four on
//     each, one of them flat on the floor and one with more mods than the gun has places
//   • two of them sort their own at once; what the cards showed is what the guns get
//   • no controller gets at anybody else's; a finger does
//   • "Run it back" forgets what was meant for the gun of the run before
//   • Start pressed over and over loses nobody's order, and a controller that goes dark with
//     a mod in its hand leaves it to a finger, not to the others
//   • a dark controller keeps its card, and with nobody beside them the card is the old one
//
//   E2E_CHROMIUM=... [BASE_URL=http://127.0.0.1:4173] [ONLY=screens|sort|breath|hand|finger|again|alone] node e2e/your-own-gun.mjs

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(process.env.E2E_OUT ?? new URL('./output', import.meta.url).pathname, 'your-own-gun')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
  if (!ok) failures++
}
const part = (name) => !process.env.ONLY || process.env.ONLY === name
const [A, START, UP, DOWN, LEFT, RIGHT] = [0, 9, 12, 13, 14, 15]
const CREW = ['odile', 'bram', 'cass', 'dov']
const GUNS = [
  ['coilRepeater', ['heavy', 'homing', 'lifesteal', 'pierce']],
  ['rivetDriver', ['split', 'rapid', 'shock']],
  ['scatterFunnel', ['velocity', 'incendiary']],
  ['cageRam', ['frost', 'heavy', 'overload', 'rapid', 'bulk', 'bounce', 'choke', 'explosive', 'pierce']],
]

const PAGE = () => {
  const list = [null, null, null, null]
  const made = {}
  const pad = (who) => (made[who] ??= { id: `${who} (STANDARD GAMEPAD Vendor: 045e Product: 0b13)`, held: new Set() })
  window.pads = {
    in: (who) => void (list[list.indexOf(null)] = pad(who)),
    out: (who) => void (list[list.indexOf(pad(who))] = null),
    down: (who, b) => void pad(who).held.add(b),
    up: (who, b) => void pad(who).held.delete(b),
  }
  const shown = (f, index) =>
    f && {
      index, id: f.id, connected: true, mapping: 'standard', timestamp: performance.now(), axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: f.held.has(i), touched: f.held.has(i), value: f.held.has(i) ? 1 : 0 })),
    }
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => list.map(shown) })
  window.body = (slot) => world.entities.find((e) => e.playerCtl?.playerId === slot)
  window.gun = (slot) => body(slot).loadout.inventory.find((s) => s.itemId === body(slot).combat.weapon)
  window.equip = (guns) => {
    for (const [slot, [weapon, mods]] of guns.entries()) {
      const e = body(slot)
      if (!e) continue
      gun(slot).itemId = weapon
      e.combat.weapon = weapon
      gun(slot).mods = mods.map((id, i) => ({ id, stacks: 1 + (i % 2) }))
    }
  }
  const seen = (el) => !!el && el.offsetParent !== null && el.getBoundingClientRect().height > 0
  const box = (e) => e.getBoundingClientRect()
  const inside = (a, b) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5
  const touch = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
  const turned = () => getComputedStyle(document.documentElement).writingMode && innerHeight > innerWidth && innerWidth < 500
  /** The cards as they lie on the glass. */
  window.look = () => {
    const cards = [...document.querySelectorAll('.sf-crew__gun')].filter(seen)
    const others = [...document.querySelectorAll('[data-role="pause-title"], .sf-pause__btn, [data-mission-chip]')].filter(seen)
    const glass = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
    const along = (c) => (turned() ? -box(c).right : box(c).top) // a phone held upright has its picture turned
    return {
      up: seen(document.querySelector('.sf-pause__btn')),
      long: seen(document.querySelector('.sf-pause__card')),
      from: [...cards].sort((a, b) => along(a) - along(b)).map((c) => +c.dataset.seat),
      cards: cards.map((c) => ({
        seat: +c.dataset.seat,
        edge: getComputedStyle(c).borderTopColor,
        words: c.querySelector('.sf-crew__head').innerText.replace(/\s+/g, ' ').trim(),
        chips: [...c.querySelectorAll('button[data-i]')].map((b) => b.title.split(' (')[0]),
        size: Math.round(Math.min(...[...c.querySelectorAll('button[data-i]')].map((b) => Math.min(box(b).width, box(b).height)), 999)),
        rows: new Set([...c.querySelectorAll('button[data-i]')].map((b) => Math.round(turned() ? box(b).left : box(b).top))).size,
        ring: [...c.querySelectorAll('button[data-i]')].findIndex((b) => b.style.outlineStyle === 'solid'),
        px: Math.round((parseFloat(getComputedStyle(c).fontSize) * (turned() ? box(c).width : box(c).height)) / c.offsetHeight),
      })),
      wrong: [
        ...cards.filter((c) => !inside(box(c), glass)).map((c) => `P${+c.dataset.seat + 1} runs off the glass`),
        ...cards.flatMap((c) => [...c.querySelectorAll('button[data-i], .sf-crew__who, .sf-crew__key')].filter((e) => seen(e) && !inside(box(e), box(c))).map((e) => `P${+c.dataset.seat + 1}: ${e.title || e.innerText} hangs out`)),
        ...cards.flatMap((c, i) => cards.slice(i + 1).filter((d) => touch(box(c), box(d))).map(() => `card ${i} lies on another`)),
        ...cards.flatMap((c) => others.filter((o) => touch(box(c), box(o))).map((o) => `P${+c.dataset.seat + 1} lies on ${o.innerText}`)),
        ...others.filter((o) => !inside(box(o), glass)).map((o) => `${o.innerText} runs off the glass`),
      ],
    }
  }
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME, ...(/^https:/.test(BASE) && process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {}) })
/** A thumb is as slow as the picture: a press is held until two frames have seen it. */
const twoFrames = (page) => page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ok, 40)))))
const tap = async (page, who, ...buttons) => {
  for (const b of buttons) {
    await page.evaluate(([w, b]) => pads.down(w, b), [who, b])
    await twoFrames(page)
    await page.evaluate(([w, b]) => pads.up(w, b), [who, b])
    await twoFrames(page)
  }
}
const sofa = async (n, { width = 1280, height = 720, touch = false } = {}) => {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 })
  const page = await context.newPage()
  page.errors = []
  page.on('pageerror', (e) => page.errors.push(String(e)))
  await page.addInitScript(PAGE)
  await page.goto(`${BASE}/?mode=solo&seed=7&scenario=armed&floor=3&draft=off`)
  await page.waitForFunction(() => window.world?.tick > 40, null, { timeout: 90000 })
  for (const who of CREW.slice(0, n)) {
    await page.evaluate((w) => pads.in(w), who)
    await tap(page, who, A)
  }
  // Nobody comes in on them while they are at it.
  await page.evaluate(() => world.entities.forEach((e) => e.ai && (e.dead = true)))
  await page.evaluate((guns) => equip(guns), GUNS)
  return page
}
const shot = (page, name) => page.screenshot({ path: join(OUT, `${name}.png`) })
const has = (page, slot) => page.evaluate((s) => gun(s).mods.map((m) => m.id), slot)
const close = async (page) => {
  check(page.errors.length === 0, 'the page threw nothing', page.errors)
  await page.context().close()
}

if (part('screens'))
  for (const [name, screen, leastChip, leastPx] of [
    ['television', { width: 1920, height: 1080 }, 60, 24],
    ['laptop', { width: 1280, height: 720 }, 40, 16],
    ['half a desktop', { width: 900, height: 1000 }, 30, 13],
    ['phone', { width: 852, height: 393, touch: true }, 30, 13],
    ['small phone', { width: 667, height: 375, touch: true }, 25, 13] /* nine of them, whole, in one row */,
    ['least phone', { width: 568, height: 320, touch: true }, 20, 13],
    ['upright phone', { width: 360, height: 740, touch: true }, 26, 13],
  ])
    for (const n of [2, 4]) {
      console.log(`${name}, ${n} of them`)
      const page = await sofa(n, screen)
      if (n === 4) await page.evaluate(() => { body(2).playerCtl.downed = { bleedTicks: 900, reviveProgress: 0 }; body(2).health.hp = 0 })
      await tap(page, 'bram', START)
      await page.waitForTimeout(250)
      const c = await page.evaluate(() => look())
      check(c.up && c.cards.length === n && !c.long, 'a card for each', c)
      check(c.from[0] === 1, 'hers who pressed Start is at the top', c.from)
      check(new Set(c.cards.map((x) => x.edge)).size === n && c.cards.every((x) => x.words.startsWith(`P${x.seat + 1}`)), 'each by name and colour', c.cards.map((x) => [x.edge, x.words]))
      check(c.wrong.length === 0, 'whole, on the glass, across nothing', c.wrong)
      check(c.cards.every((x) => x.rows === 1 && x.size >= leastChip && x.px >= leastPx), 'one row of chips each, large enough for this glass', c.cards.map((x) => [x.seat, x.rows, x.size, x.px]))
      if (n === 4) check(/^P3 .*(down|dies)/.test(c.cards.find((x) => x.seat === 2).words), 'and it says who is down', c.cards.map((x) => x.words))
      await shot(page, `${name.replaceAll(' ', '-')}-${n}`)
      await tap(page, 'bram', UP, RIGHT, A)
      await tap(page, 'odile', UP)
      const on = await page.evaluate(() => look())
      check(on.wrong.length === 0 && on.from[0] === 1, 'nothing moves or grows when they stand on a chip', on.wrong)
      check(JSON.stringify(on.cards.slice(0, 2).map((x) => x.ring)) === '[0,1]', 'each on their own', on.cards.map((x) => x.ring))
      await shot(page, `${name.replaceAll(' ', '-')}-${n}-on`)
      await close(page)
    }

if (part('sort')) {
  console.log('two sort theirs at once, and what the cards showed is what the guns get')
  const page = await sofa(3)
  await tap(page, 'odile', START)
  const tick = await page.evaluate(() => world.tick)
  await tap(page, 'bram', UP, A)
  await tap(page, 'odile', DOWN, RIGHT, A)
  await tap(page, 'bram', RIGHT, RIGHT, A)
  await tap(page, 'odile', RIGHT, RIGHT, A, LEFT, A)
  await tap(page, 'bram', LEFT, A, LEFT, A)
  const c = await page.evaluate(() => look())
  const order = (seat) => c.cards.find((x) => x.seat === seat).chips
  check(JSON.stringify(order(1)) === '["Rapid Fire","Tesla Rounds","Splinter"]', 'the card has the new order at once', order(1))
  check((await page.evaluate(() => world.tick)) === tick && (await has(page, 1)).join() === 'split,rapid,shock', 'and the station has not moved', await has(page, 1))
  await shot(page, 'sorted')
  await tap(page, 'cass', A) // still on Resume, like everybody who has not gone anywhere
  await page.waitForFunction((t) => world.tick > t + 20, tick, { timeout: 5000 }).catch(() => {})
  check((await has(page, 1)).join() === 'rapid,shock,split', 'player two has it', await has(page, 1))
  await tap(page, 'cass', START)
  const after = await page.evaluate(() => look())
  check(JSON.stringify(after.cards.map((x) => x.chips)) === JSON.stringify(c.cards.map((x) => x.chips)) && after.from[0] === 2, 'and so has everybody, down to the last chip', after.cards.map((x) => x.chips))
  console.log('no controller gets at anybody else\'s')
  const before = [await has(page, 0), await has(page, 2)]
  for (const b of [UP, RIGHT, A, DOWN, UP, LEFT, A, RIGHT, A, UP, DOWN, RIGHT, RIGHT, A, LEFT, A]) await tap(page, 'bram', b)
  const mine = await page.evaluate(() => look())
  check(mine.cards.filter((x) => x.seat !== 1).every((x) => x.ring < 0) && mine.up, 'player two walks up, down, left and right and never leaves their own row', mine.cards.map((x) => x.ring))
  await tap(page, 'cass', START)
  await page.waitForTimeout(600)
  check(JSON.stringify([await has(page, 0), await has(page, 2)]) === JSON.stringify(before), 'and the others have what they had', before)
  await close(page)
}

if (part('breath')) {
  console.log('Start, and Start again before the last of it is through')
  for (const who of ['odile', 'bram']) {
    const page = await sofa(2)
    await tap(page, 'odile', START)
    // Fifteen moves each: more than go through between one Start and the next.
    const showed = await page.evaluate(async () => {
      for (let k = 0; k < 15; k++)
        for (const seat of [0, 1])
          for (const i of [k % 2, (k % 2) + 1]) document.querySelector(`.sf-crew__gun[data-seat="${seat}"] button[data-i="${i}"]`).click(), await new Promise(requestAnimationFrame)
      return look().cards.map((x) => [x.seat, x.chips])
    })
    await page.evaluate(async ([who, start]) => {
      for (let k = 0; k < 14; k++) pads[k % 2 ? 'up' : 'down'](who, start), await new Promise(requestAnimationFrame)
    }, [who, START])
    await page.waitForTimeout(900)
    if (!(await page.evaluate(() => look().up))) await tap(page, who, START)
    else await tap(page, who, START), await page.waitForTimeout(900), await tap(page, who, START)
    await page.waitForTimeout(200)
    const now = await page.evaluate(() => look().cards.map((x) => [x.seat, x.chips]))
    const bySeat = (c) => JSON.stringify([...c].sort((a, b) => a[0] - b[0]))
    check(now.length === 2 && bySeat(now) === bySeat(showed), `${who} cannot keep their thumb off it, and nobody's order is lost`, [showed, now])
    await close(page)
  }
}

if (part('hand')) {
  console.log('dark, with a mod in the hand')
  const page = await sofa(3)
  await tap(page, 'odile', START)
  await tap(page, 'bram', UP, A, RIGHT)
  await page.evaluate(() => pads.out('bram'))
  await page.waitForTimeout(900)
  for (const f of ['odile', 'cass']) await tap(page, f, UP, A, RIGHT, RIGHT, A, A, DOWN)
  const order = async () => (await page.evaluate(() => look())).cards.find((x) => x.seat === 1).chips
  check(JSON.stringify(await order()) === '["Splinter","Rapid Fire","Tesla Rounds"]', 'nobody else sets it down for them', await order())
  await page.locator('.sf-crew__gun[data-seat="1"] button[data-i="2"]').click()
  await page.waitForTimeout(150)
  check(JSON.stringify(await order()) === '["Tesla Rounds","Rapid Fire","Splinter"]', 'a finger can', await order())
  await shot(page, 'hand')
  await close(page)
}

if (part('finger')) {
  console.log('a finger reaches them all, a dark controller\'s too')
  const page = await sofa(2, { width: 852, height: 393, touch: true })
  await page.evaluate(() => pads.out('bram'))
  await page.waitForFunction(() => look().up, null, { timeout: 5000 }).catch(() => {})
  const c = await page.evaluate(() => look())
  check(c.up && c.cards.length === 2, 'the controller that went dark keeps its card', c)
  await shot(page, 'dark')
  for (const [seat, i] of [[1, 0], [1, 2], [0, 3], [0, 0]]) await page.locator(`.sf-crew__gun[data-seat="${seat}"] button[data-i="${i}"]`).tap()
  await page.getByRole('button', { name: 'Resume' }).tap()
  await page.waitForTimeout(600)
  check((await has(page, 1)).join() === 'shock,rapid,split' && (await has(page, 0)).join() === 'pierce,homing,lifesteal,heavy', 'both guns are as the finger had them', [await has(page, 0), await has(page, 1)])
  await close(page)
}

if (part('again')) {
  console.log('Run it back forgets what was meant for the old gun')
  const page = await sofa(2)
  await tap(page, 'bram', START, UP, A, RIGHT, A, RIGHT, A, LEFT, LEFT, A)
  await page.getByRole('button', { name: 'Run it back' }).click()
  await page.getByRole('button', { name: /Press again/ }).click()
  await page.waitForFunction(() => world.tick < 40 && !look().up && body(1), null, { timeout: 8000 }).catch(() => {})
  await page.evaluate((guns) => equip(guns), GUNS)
  await page.waitForTimeout(700)
  check((await has(page, 1)).join() === 'split,rapid,shock', 'the new gun is left as it came', await has(page, 1))
  await tap(page, 'odile', START)
  const c = await page.evaluate(() => look())
  check(c.cards.every((x) => x.ring < 0) && c.cards.length === 2 && c.from[0] === 0, 'and the card starts afresh', c)
  await close(page)
}

if (part('alone')) {
  console.log('by themselves')
  for (const n of [0, 1]) {
    const page = await sofa(n)
    if (n) await tap(page, 'odile', START)
    else await page.keyboard.press('Escape')
    await page.waitForTimeout(250)
    const c = await page.evaluate(() => look())
    check(c.up && c.long && c.cards.length === 0, n ? 'with a controller: the long card' : 'with the keys: the long card', c)
    await shot(page, `alone-${n}`)
    await close(page)
  }
}

await browser.close()
console.log(failures ? `${failures} FAILED` : 'all passed')
process.exit(failures ? 1 : 0)
