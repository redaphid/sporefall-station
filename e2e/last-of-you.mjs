// The run is over, and there were more of you than one.
//
// Scripted controllers in the built game. Everybody falls to somebody else, one of them
// early and for good, and then the last screen is looked at on every glass there is:
//
//   • a card for each, in the colour of the ring at their feet: the gun, and who did it
//   • all of it whole and on the glass, clear of the list on its left, the title and the
//     buttons, and nothing to scroll; on a short glass there is less on a card
//   • alone, the screen is the one it was
//
//   E2E_CHROMIUM=... [BASE_URL=http://127.0.0.1:4173] [ONLY="least phone"] [N=2,4] node e2e/last-of-you.mjs

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(process.env.E2E_OUT ?? new URL('./output', import.meta.url).pathname, 'last-of-you')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
  if (!ok) failures++
}
const A = 0
const CREW = ['odile', 'bram', 'cass', 'dov']
const GUNS = [
  ['coilRepeater', ['heavy', 'homing', 'lifesteal', 'pierce']],
  ['rivetDriver', ['split', 'rapid', 'shock']],
  ['scatterFunnel', ['velocity', 'incendiary']],
  ['cageRam', ['frost', 'heavy', 'overload', 'rapid', 'bulk', 'bounce', 'choke', 'explosive', 'pierce']],
]
/** Who did it to whom, by seat, and what each took of the last bar. */
const BLOWS = [
  [['gloamhound', 70], ['sporeling', 30], ['robot', 20]],
  [['sporeling', 90], ['brute', 30]],
  [['boss', 120]],
  [['burning', 60], ['gloamhound', 40], ['lurker', 20]],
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
  /** The next tick of the station has this in it, as if it had happened there. */
  const next = []
  const inTheTick = (f) => {
    if (!world.events.ours)
      world.events = new Proxy(Object.assign([...world.events], { ours: true }), {
        set: (all, k, v) => ((all[k] = v), k === 'length' && v === 0 && next.splice(0).forEach((g) => g()), true),
      })
    next.push(f)
  }
  window.fall = (slot, blows, gone) =>
    inTheTick(() => {
      const e = body(slot)
      const at = { x: e.pos.x, y: e.pos.y }
      for (const [by, amount] of blows) world.events.push({ type: 'hit', ...at, targetId: e.id, amount, by })
      world.events.push({ type: 'death', ...at, entityId: e.id })
      e.health.hp = 0
      if (gone) e.dead = true
      else e.playerCtl.downed = { bleedTicks: 900, reviveProgress: 0 }
    })
  const seen = (el) => !!el && el.offsetParent !== null && el.getBoundingClientRect().height > 0
  const box = (e) => e.getBoundingClientRect()
  const inside = (a, b) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5
  const touch = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
  window.look = () => {
    const cards = [...document.querySelectorAll('.sf-last__one')].filter(seen)
    const last = document.querySelector('[data-role="crew-last"]')
    const others = Object.entries({
      title: document.querySelector('#headline'), line: document.querySelector('#stats'), buttons: document.querySelector('#btnRow'),
      'went before you': document.querySelector('[data-role="went-before"]'), pause: document.querySelector('[data-role="pause-button"]'),
    }).filter(([, o]) => seen(o))
    const glass = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
    const parts = (c) => [...c.querySelectorAll('.sf-last__who, .sf-last__gun, .sf-last__key, .sf-last__mod, .sf-last__hp, .sf-last__face')]
    return {
      over: /ROLLED/.test(document.querySelector('#headline')?.textContent ?? '') && seen(document.querySelector('#headline')),
      lone: seen(document.querySelector('.sf-gun-brief')),
      went: others.some(([n]) => n === 'went before you'),
      cards: cards.map((c) => ({
        seat: +c.dataset.seat,
        edge: getComputedStyle(c).borderTopColor,
        gun: c.querySelector('.sf-last__gun').textContent,
        mods: c.querySelectorAll('.sf-last__mod').length,
        who: [...c.querySelectorAll('[data-culprit]')].map((r) => `${r.querySelector('.sf-last__name').textContent} ${r.querySelector('.sf-last__hp').textContent}`),
        faces: [...c.querySelectorAll('img')].every((i) => i.naturalWidth > 0),
        short: [...c.querySelectorAll('.sf-last__name')].filter((n) => n.scrollWidth > n.clientWidth).map((n) => n.textContent),
      })),
      wrong: [
        ...(last.scrollHeight > last.clientHeight + 1 ? [`it would have to be scrolled, by ${last.scrollHeight - last.clientHeight}`] : []),
        ...cards.filter((c) => !inside(box(c), glass)).map((c) => `P${+c.dataset.seat + 1} runs off the glass`),
        ...cards.flatMap((c) => parts(c).filter((p) => !inside(box(p), box(c))).map((p) => `P${+c.dataset.seat + 1}: ${p.textContent || 'a face'} hangs out`)),
        ...cards.flatMap((c, i) => cards.slice(i + 1).filter((d) => touch(box(c), box(d))).map(() => `card ${i} lies on another`)),
        ...cards.flatMap((c) => others.filter(([, o]) => touch(box(c), box(o))).map(([n]) => `P${+c.dataset.seat + 1} lies on the ${n}`)),
        ...others.filter(([, o]) => !inside(box(o), glass)).map(([n]) => `the ${n} runs off the glass`),
      ],
    }
  }
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME, ...(/^https:/.test(BASE) && process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {}) })
const SCREENS = [
  ['television', { width: 1920, height: 1080 }],
  ['laptop', { width: 1280, height: 720 }],
  ['half a desktop', { width: 900, height: 1000 }],
  ['phone', { width: 852, height: 393, touch: true }],
  ['long phone', { width: 740, height: 360, touch: true }],
  ['small phone', { width: 667, height: 375, touch: true }],
  ['least phone', { width: 568, height: 320, touch: true }],
  ['upright phone', { width: 360, height: 740, touch: true }],
]
const COUNTS = (process.env.N ?? '1,2,3,4').split(',').map(Number)
const twoFrames = (page) => page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ok, 40)))))

for (const [name, { width, height, touch = false }] of SCREENS) {
  if (process.env.ONLY && process.env.ONLY !== name) continue
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.addInitScript(PAGE)
  for (const n of COUNTS) {
    console.log(`${name}, ${n} of them`)
    await page.goto(`${BASE}/?mode=solo&seed=7&scenario=armed&floor=3&draft=off`)
    await page.waitForFunction(() => window.world?.tick > 30, null, { timeout: 90000 })
    for (const who of CREW.slice(0, n)) {
      await page.evaluate((w) => (pads.in(w), pads.down(w, 0)), who)
      await twoFrames(page)
      await page.evaluate((w) => pads.up(w, 0), who)
      await twoFrames(page)
    }
    await page.evaluate((went) => {
      for (const e of world.entities) if (e.ai) e.dead = true
      Object.assign(world, { revivesLeft: 0, ...(world.went && { went }) })
    }, { sporeling: 143, gloamhound: 31, robot: 9, brute: 4, shopkeeper: 1 })
    await page.evaluate((guns) => equip(guns), GUNS)
    await twoFrames(page)
    // The last to sit down is the first to go, for good, and is long gone by the end.
    for (const slot of [...CREW.keys()].slice(0, n).reverse()) {
      await page.evaluate(([s, b, gone]) => fall(s, b, gone), [slot, BLOWS[slot], n < 3 || slot === n - 1])
      await twoFrames(page)
      if (slot === n - 1 && n > 1) await page.waitForFunction((s) => !body(s), slot, { timeout: 5000 }).catch(() => {})
    }
    await page.waitForFunction(() => look().over, null, { timeout: 10000 }).catch(() => {})
    await page.waitForTimeout(400)
    const c = await page.evaluate(() => look())
    await page.screenshot({ path: join(OUT, `${name.replaceAll(' ', '-')}-${n}.png`) })
    if (n === 1) {
      check(c.over && c.lone && c.cards.length === 0, 'alone: the gun has the middle, as it had', c)
      continue
    }
    check(c.over && !c.lone && c.cards.map((x) => x.seat).join() === [...CREW.keys()].slice(0, n).join(), 'a card for each, in the order they sit', c)
    check(c.wrong.length === 0, 'whole, on the glass, across nothing, nothing to scroll', c.wrong)
    check(c.cards.every((x) => x.who.length >= 1 && x.faces) && new Set(c.cards.map((x) => x.edge)).size === n, 'each with their colour, and a face for whoever it was', c.cards)
    check(c.cards.map((x) => x.gun).join() === ['Coil Repeater', 'Rivet Driver', 'Scatter Funnel', 'Cage Ram'].slice(0, n).join(), 'and the gun they fell with', c.cards.map((x) => x.gun))
    check(c.cards.every((x) => x.short.length === 0), 'every name in full', c.cards.map((x) => x.short))
    check(c.went, 'with who went before them, once', c.went)
    console.log(`       ${c.cards.map((x) => `P${x.seat + 1} ${x.mods} mods, ${x.who.join(', ')}`).join(' | ')}`)
  }
  check(errors.length === 0, 'the page threw nothing', errors)
  await context.close()
}
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all passed')
process.exit(failures ? 1 : 0)
