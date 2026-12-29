// The frog with the till, on every glass there is: three duds, sixty scrip, three others.
//
//   • the button says the price and the purse; grey and dead when the purse is too light
//   • a finger, SHIFT and the grenade button on a controller each buy one deal, and a
//     press that was still going when the cards came up buys none
//   • two and four at one screen: a hand each, on the glass, nothing over anything
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=<scene>] node e2e/new-deal.mjs

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'
import { PADS } from './pads.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'new-deal')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
  if (!ok) failures++
}

const HELPERS = () => {
  window.slot = (n) => world.entities.find((e) => e.playerCtl?.playerId === n)
  window.arm = (n, itemId, ids = []) => {
    const p = window.slot(n)
    p.loadout = { inventory: [{ itemId, qty: 1, mods: ids.map((id) => ({ id, stacks: 1 })) }], activeSlot: 0 }
    p.combat.weapon = itemId
  }
  window.deal = (offers, purses) =>
    offers.forEach((offer, n) => {
      const ctl = window.slot(n).playerCtl
      ctl.cash = purses[n]
      ctl.draft = { offer, cursor: n % 3, until: world.tick + 590, held: 7 }
    })
  const box = (e) => e.getBoundingClientRect()
  const seen = (e) => box(e).height > 0 && getComputedStyle(e).visibility !== 'hidden'
  const words = (e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()
  const apart = (a, b) => a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5
  window.till = () => {
    const cards = [...document.querySelectorAll('.draft-card')].filter(seen)
    const buttons = [...document.querySelectorAll('.draft-deal')].filter(seen)
    const clocks = [...document.querySelectorAll('.draft-screen div, .draft-table div')].filter((d) => /auto-takes/.test(d.textContent) && !d.children.length && seen(d))
    const corner = [...document.querySelectorAll('[data-role="pause-btn"], [data-role="settings-gear"]')].filter(seen)
    const things = [...cards, ...buttons, ...clocks, ...corner]
    const wrong = []
    for (const e of things) {
      const b = box(e)
      if (b.left < -0.5 || b.top < -0.5 || b.right > innerWidth + 0.5 || b.bottom > innerHeight + 0.5) wrong.push(`off the glass: ${words(e)}`)
      if (e.scrollWidth > e.clientWidth + 1) wrong.push(`too wide for itself: ${words(e)}`)
    }
    things.forEach((a, i) => things.slice(i + 1).forEach((b) => apart(box(a), box(b)) || wrong.push(`over each other: ${words(a)} / ${words(b)}`)))
    return { cards: cards.map((c) => c.dataset.modId), buttons: buttons.map((b) => ({ says: words(b), dead: b.disabled, h: Math.round(box(b).height) })), clocks: clocks.length, wrong }
  }
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const scene = async (name, { crew = 1, width, height, touch = false }, play) => {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  console.log(name)
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: height < 600 ? 2 : 1, hasTouch: touch, isMobile: touch })
  await ctx.addInitScript(PADS)
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?mode=solo&debug&e2e=1&seed=22&draft=off`)
  await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 90000 })
  await page.evaluate(HELPERS)
  if (crew > 1) await page.evaluate((k) => window.plugIn(k), crew)
  for (let i = 0; i < crew && crew > 1; i++) {
    await page.evaluate((i) => window.press(i, 0, true), i)
    await page.waitForFunction((i) => window.slot(i) && window.__pads[i].buttons[0].pressed, i)
    await page.waitForTimeout(250)
    await page.evaluate((i) => window.press(i, 0, false), i)
    await page.waitForTimeout(250)
  }
  await play(page, (label) => page.screenshot({ path: join(OUT, `${name}-${label}.png`) }))
  check(errs.length === 0, 'no page errors', errs)
  await ctx.close()
}
const cash = (page, n = 0) => page.evaluate((n) => window.slot(n).playerCtl.cash, n)
const rest = (page) => page.waitForTimeout(1100)
const DUDS = ['bounce', 'pierce', 'homing']
const OTHERS = ['frost', 'explosive', 'detonator']

for (const [size, width, height] of [['least', 568, 320], ['small', 740, 360], ['phone', 852, 393], ['laptop', 1280, 720]]) {
  const touch = height < 600
  await scene(`alone-${size}`, { width, height, touch }, async (page, shot) => {
    await page.evaluate((d) => (window.arm(0, 'cageRam'), window.deal([d], [218])), DUDS)
    await page.locator('.draft-deal').waitFor({ state: 'visible', timeout: 10000 })
    await rest(page)
    const first = await page.evaluate(() => window.till())
    await shot('duds')
    check(/New deal for 60 scrip \(you have 218\)$/.test(first.buttons[0]?.says) && !first.buttons[0].dead, 'the price and the purse', first.buttons)
    check(/^\[SHIFT\]/.test(first.buttons[0]?.says) === !touch, 'the key is named to whoever has keys', first.buttons)
    check(first.wrong.length === 0, 'every thing in its place', first.wrong)
    if (touch) await page.locator('.draft-deal').tap()
    else await page.keyboard.press('ShiftLeft', { delay: 120 })
    await page.waitForFunction(() => window.slot(0).playerCtl.draft?.deals === 1, null, { timeout: 5000 })
    await page.waitForTimeout(150)
    const second = await page.evaluate(() => window.till())
    check((await cash(page)) === 158, 'sixty paid', await cash(page))
    check(second.cards.length === 3 && !second.cards.some((id) => DUDS.includes(id)), 'three others', second.cards)
    if (touch) check(second.buttons[0].dead, 'and the button rests a moment', second.buttons)
    await rest(page)
    await shot('dealt')
    check(/120 scrip \(you have 158\)/.test((await page.evaluate(() => window.till())).buttons[0].says), 'the next costs twice', 0)
    // By mouse or finger, and the next Space is for a card, not for the till.
    await page.locator('.draft-deal').click()
    await page.waitForFunction(() => window.slot(0).playerCtl.draft?.deals === 2, null, { timeout: 5000 })
    await rest(page)
    const poor = await page.evaluate(() => window.till())
    await shot('poor')
    check((await cash(page)) === 38 && poor.buttons[0].dead && /240 scrip \(you have 38\)/.test(poor.buttons[0].says), 'grey when the purse is too light', poor.buttons)
    if (!touch) {
      await page.keyboard.press('Space', { delay: 120 })
      await page.waitForFunction(() => !window.slot(0).playerCtl.draft, null, { timeout: 5000 })
      check((await cash(page)) === 38, 'Space takes a card', await cash(page))
    }
    // The longest hand there is, with the longest price.
    await page.evaluate(() => (window.arm(0, 'rivetDriver', ['frost', 'explosive', 'homing', 'detonator']), window.deal([['explosive', 'homing', 'detonator']], [12879]), (window.slot(0).playerCtl.draft.deals = 7)))
    await rest(page)
    const long = await page.evaluate(() => window.till())
    await shot('long')
    check(long.wrong.length === 0, 'the longest words fit', long.wrong)
  })
}

await scene('keys-held', { width: 1280, height: 720 }, async (page) => {
  await page.keyboard.down('ShiftLeft')
  await page.waitForTimeout(200)
  await page.evaluate((d) => window.deal([d], [500]), DUDS)
  await page.waitForTimeout(2500)
  check((await cash(page)) === 500, 'a key held since before the cards buys nothing', await cash(page))
  await page.keyboard.up('ShiftLeft')
})

for (const [size, width, height] of [['least', 568, 320], ['phone', 852, 393], ['laptop', 1280, 720], ['tv', 1920, 1080]]) {
  for (const crew of [2, 4]) {
    await scene(`${crew === 2 ? 'two' : 'four'}-${size}`, { crew, width, height }, async (page, shot) => {
      await page.evaluate(([d, n]) => (window.arm(1, 'cageRam'), window.deal(Array(n).fill(d), [218, 75, 12, 1200])), [DUDS, crew])
      await page.locator('.draft-deal').first().waitFor({ state: 'visible', timeout: 10000 })
      await rest(page)
      const same = await page.evaluate(() => window.till())
      await shot('same')
      check(same.cards.length === 3 && same.buttons.length === crew, 'one row, a button each', same)
      check(same.wrong.length === 0, 'every thing in its place', same.wrong)
      // Player two, on their own controller.
      await page.evaluate(() => window.press(1, 2, true))
      await page.waitForFunction(() => window.slot(1).playerCtl.draft?.deals === 1, null, { timeout: 5000 })
      await page.evaluate(() => window.press(1, 2, false))
      await rest(page)
      const two = await page.evaluate(() => window.till())
      await shot('apart')
      check((await cash(page, 0)) === 218 && (await cash(page, 1)) === 15, 'out of their own purse', [await cash(page, 0), await cash(page, 1)])
      check(two.cards.length === 6 && two.clocks === 1, 'two hands, one clock', two)
      check(two.wrong.length === 0, 'every thing in its place', two.wrong)
      if (crew === 4) {
        await page.evaluate(([a, b]) => ((window.slot(2).playerCtl.draft.offer = a), (window.slot(3).playerCtl.draft.offer = b)), [OTHERS, ['heavy', 'bulk', 'glassCannon']])
        await page.waitForTimeout(300)
        const all = await page.evaluate(() => window.till())
        await shot('four-hands')
        check(all.cards.length === 12, 'four hands', all.cards)
        check(all.wrong.length === 0, 'every thing in its place', all.wrong)
      }
      await page.evaluate(() => delete window.slot(0).playerCtl.draft)
      await page.waitForTimeout(300)
      const strip = await page.evaluate(() => window.till())
      await shot('strip')
      check(strip.wrong.length === 0, 'with a fight on, every thing in its place', strip.wrong)
    })
  }
}

await browser.close()
console.log(failures ? `${failures} failed` : 'all pass')
process.exit(failures ? 1 : 0)
