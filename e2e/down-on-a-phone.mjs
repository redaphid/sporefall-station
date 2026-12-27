// Face up on the deck, half a minute to go, and one question: is this gun worth lying
// here for? The card has to answer it on the glass that is there, for whoever is
// looking, with a finger or with a controller, which cannot scroll.
//
//   • on every phone, and on a television, all of the card is inside its box
//   • every mod in the gun is there, by name if there is any room for names,
//     and on a television there is
//   • what lies in the bag is there too, as a picture
//   • the title, the clock's line, the card and the buttons keep off each other
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=<scene>] node e2e/down-on-a-phone.mjs

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'down-on-a-phone')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
  if (!ok) failures++
}

/** What people really carry: nothing, a good hand, a long run, and everything there is. */
const GUNS = {
  plain: ['rivetDriver', []],
  hand: ['scatterFunnel', ['heavy', 'choke', 'pierce', 'rapid']],
  bag: ['rivetDriver', ['overload', 'rapid', 'heavy', 'frost', 'shock', 'bounce', 'homing', 'split', 'choke']],
  ram: ['cageRam', ['heavy', 'rapid', 'frost', 'incendiary', 'shock', 'lifesteal', 'detonator', 'glassCannon', 'bulk', 'pierce', 'choke']],
}
/** A gun that does a lot says a lot: one more line than the card had on a television, and
 * a controller cannot get to it. A phone leaves that list out, so these are for there. */
const TALKERS = {
  elements: ['scatterFunnel', ['heavy', 'frost', 'homing', 'shock']],
  glass: ['scatterFunnel', ['homing', 'glassCannon', 'pierce', 'lifesteal']],
  coil: ['coilRepeater', ['homing', 'rapid', 'bulk', 'overload', 'pierce', 'shock']],
}
const MANY = ['ram'] // eight places on it: their names may go

const HELPERS = () => {
  window.me = () => world.entities.find((e) => e.playerCtl)
  window.fall = ([itemId, ids]) => {
    const p = window.me()
    p.loadout = { inventory: [{ itemId, qty: 9, mods: ids.map((id, i) => ({ id, stacks: i % 3 === 1 ? 2 : 1 })) }], activeSlot: 0 }
    p.combat.weapon = itemId
    p.health.hp = 0
    p.playerCtl.downed = { bleedTicks: 900, reviveProgress: 0 }
  }
  window.rise = () => {
    window.me().health.hp = window.me().health.max
    window.me().playerCtl.downed = undefined
  }
  /** Boxes as the player sees them, in a page that may lie on its side. */
  window.card = () => {
    const box = (e) => e.getBoundingClientRect()
    const el = document.querySelector('#loadoutHost > .sf-gun-brief')
    const inside = (a, b) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5
    const glass = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
    const parts = ['#headline', '#stats', null, '#btnRow'].map((id) => box(id ? document.querySelector(id) : el))
    const touch = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
    const shown = (e) => box(e).width > 0 && box(e).height > 0
    const mods = [...el.querySelectorAll('[data-mod-id]')]
    return {
      scrolls: el.scrollHeight - el.clientHeight,
      cut: [...el.querySelectorAll('*')].filter((e) => shown(e) && !inside(box(e), box(el))).map((e) => e.textContent.trim().slice(0, 30) || e.className),
      off: parts.map((b) => inside(b, glass)),
      clash: parts.flatMap((a, i) => parts.slice(i + 1).filter((b) => touch(a, b)).map((_, j) => [i, i + 1 + j])),
      mods: mods.filter(shown).map((e) => e.dataset.modId),
      live: mods.filter((e) => e.dataset.verdict !== 'inert').length,
      named: mods.filter((e) => shown(e) && /[a-z]{3}/i.test(e.innerText)).length,
      gun: el.innerText.split('\n')[0],
      numbers: [...el.querySelectorAll('.sf-gun-key')].filter(shown).map((e) => e.innerText.trim())[0] ?? (/Damage/.test(el.innerText) ? 'list' : undefined),
    }
  }
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const scene = async (name, width, height, touch = true) => {
  if (process.env.ONLY && process.env.ONLY !== name) return
  console.log(`${name} ${width}x${height}`)
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: touch, isMobile: touch })
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?mode=solo&debug&e2e=1&draft=off&seed=3`)
  await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 90000 })
  await page.evaluate(HELPERS)
  for (const [gun, build] of Object.entries(touch ? GUNS : { ...GUNS, ...TALKERS })) {
    await page.evaluate((b) => window.fall(b), build)
    await page.waitForFunction(() => document.querySelector('#headline')?.offsetParent, null, { timeout: 20000 })
    await page.waitForTimeout(400)
    const c = await page.evaluate(() => window.card())
    await page.screenshot({ path: join(OUT, `${name}-${gun}.png`) })
    check(c.scrolls <= 1 && c.cut.length === 0, `${gun}: all of the card is in its box`, { by: c.scrolls, cut: c.cut.slice(0, 5) })
    check(c.mods.length === build[1].length, `${gun}: every mod is on it, ${build[1].length}`, c.mods)
    check(MANY.includes(gun) ? c.named === 0 || c.named === c.live : c.named >= c.live, `${gun}: what fires has its name`, [c.named, c.live])
    check(!!c.numbers, `${gun}: its damage and its rate can be read`, c.numbers)
    check(c.off.every(Boolean) && c.clash.length === 0, `${gun}: title, line, card and buttons are on the glass and apart`, [c.off, c.clash])
    await page.evaluate(() => window.rise())
    await page.waitForFunction(() => !document.querySelector('#headline')?.offsetParent, null, { timeout: 20000 })
  }
  check(errs.length === 0, 'the page threw nothing', errs)
  await ctx.close()
}

await scene('least', 568, 320)
await scene('small', 667, 375)
await scene('phone', 740, 360)
await scene('long', 844, 390)
await scene('large', 932, 430)
await scene('upright', 360, 740)
await scene('tablet', 1024, 768)
await scene('tv', 1280, 720, false)
await scene('wide', 1920, 1080, false)
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all passed')
process.exit(failures ? 1 : 0)
