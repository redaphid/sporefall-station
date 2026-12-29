// The kettle is on. Somebody lands, puts the phone down, and the cards take themselves
// after twenty seconds: what is on the gun when they come back is a thing that works.
// And two at one television hold two guns, over one row of cards.
//
//   • the hand opens on the first card that does something for that player
//   • left alone, that card is on the gun
//   • a card that is a dud for one of them says for whom, and is not grey for the other
//   • behind an element a card starts a shot of its own: one that does nothing on this gun
//     is a loss there, and says so in red instead of standing by in grey
//   • four guns, the smallest phone: every word is inside its card, every card on the glass
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=<scene>] node e2e/first-good-card.mjs

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'
import { PADS } from './pads.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'first-good-card')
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
  window.stairs = () => {
    world.mission.exitUnlocked = true
    const me = window.slot(0)
    for (const at of [me.pos, me.prevPos]) [at.x, at.y] = [world.level.exit.x + 0.5, world.level.exit.y + 0.5]
  }
  /** The row of cards as it is painted: what each says, and what sticks out of where. */
  window.cards = () => {
    const box = (e) => e.getBoundingClientRect()
    const inside = (a, b) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5
    const glass = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
    return [...document.querySelectorAll('.draft-card')].map((c) => ({
      id: c.dataset.modId,
      notes: [...c.querySelectorAll('.draft-verdict')].filter((n) => box(n).height).map((n) => n.textContent),
      grey: !!c.dataset.inert,
      lit: getComputedStyle(c).outlineStyle === 'solid',
      by: [...c.children[0].children].map((s) => s.textContent),
      out: [...(inside(box(c), glass) ? [] : ['the card, of the glass']), // The names of who is on it ride its rim on the smallest phone. They are to be on the glass.
        ...[...c.children].filter((e, i) => box(e).height && !inside(box(e), i ? box(c) : glass)).map((e) => e.textContent)],
    }))
  }
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const scene = async (name, { crew = 1, query = '', ...viewport }, play) => {
  if (process.env.ONLY && process.env.ONLY !== name) return
  console.log(name)
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, hasTouch: crew === 1, isMobile: crew === 1 })
  await ctx.addInitScript(PADS)
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?mode=solo&debug&e2e=1&${query}`)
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
const mods = (page, n = 0) => page.evaluate((n) => window.slot(n).loadout.inventory.flatMap((i) => (i.mods ?? []).map((m) => m.id)), n)
const cards = async (page) => {
  await page.locator('.draft-card').first().waitFor({ state: 'visible', timeout: 10000 })
  await page.waitForTimeout(400)
  return page.evaluate(() => window.cards())
}

// Seed 1523 lands on choke, bounce, rapid. A choke does nothing for the gun everybody lands with.
await scene('kettle', { width: 740, height: 360, query: 'seed=1523' }, async (page, shot) => {
  const row = await cards(page)
  check(row[0].id === 'choke' && row[0].grey, 'the first card is a dud', row)
  check(row[1].id === 'bounce' && row[1].lit && row.filter((c) => c.lit).length === 1 && !row[1].grey, 'the highlight is on the next, which works', row)
  await shot('landing')
  await page.waitForFunction(() => !window.slot(0).playerCtl.draft, null, { timeout: 60000 })
  check((await mods(page)).join() === row[1].id, 'and twenty seconds later that is on the gun', await mods(page))
  await page.waitForTimeout(500)
  await shot('back')
})

// The same hand, for somebody with ice on the gun: whatever is taken now, every other
// shot goes without the ice.
for (const [size, width, height] of [['least', 568, 320], ['small', 740, 360], ['laptop', 1280, 720]]) {
  await scene(`ice-${size}`, { width, height, query: 'seed=1523' }, async (page, shot) => {
    await cards(page)
    await page.evaluate(() => window.arm(0, 'rivetDriver', ['frost']))
    const row = await cards(page)
    await shot('all')
    const said = row.map((c) => [c.id, c.notes.join(), c.grey].join(':'))
    check(said[0] === 'choke:ONLY ADDS A BARE SHOT:false' && said[2] === 'rapid:ONLY ADDS A BARE SHOT:false', 'the two that would only be a bare shot say so, and not in grey', said)
    check(said[1] === 'bounce:EVERY 2ND SHOT:false', 'the one that does something says how often', said)
    check(row.every((c) => c.out.length === 0), 'every word is in its card, every card on the glass', row.map((c) => c.out))
  })
}

// Seed 12: pierce, explosive, overload. The ram can use only the last.
const sofa = (guns, want) => async (page, shot) => {
  await page.evaluate((guns) => guns.forEach(([id, m], i) => window.arm(i, id, m)), guns)
  await page.evaluate(() => window.stairs())
  const row = await cards(page)
  await shot('all')
  want(row)
  check(row.every((c) => c.out.length === 0), 'every word is in its card, every card on the glass', row.map((c) => c.out))
  const hint = await page.evaluate(() => [...document.querySelectorAll('.draft-screen div')].filter((d) => /auto-takes/.test(d.textContent) && !d.children.length).map((d) => d.getBoundingClientRect().bottom <= innerHeight)[0])
  check(hint === true, 'and so is the clock', hint)
  // Whoever has chosen is not spoken of any more.
  await page.evaluate(() => window.press(0, 0, true))
  await page.waitForFunction(() => !window.slot(0).playerCtl.draft, null, { timeout: 10000 })
  await page.evaluate(() => window.press(0, 0, false))
  await page.waitForTimeout(500)
  const left = await page.evaluate(() => window.cards())
  check(left.every((c) => !c.notes.join().includes('P1')), 'player one has chosen, and the cards are silent about them', left)
  if (guns.length > 2) check(left.every((c) => !/ FOR /.test(c.notes.join())), 'nobody is named over a fight', left)
  check(left.every((c) => c.out.length === 0), 'in the strip as well: every word in its card', left.map((c) => c.out))
  await shot('strip')
}
const two = [['rivetDriver'], ['cageRam']]
const four = [...two, ['rivetDriver', ['bounce', 'split', 'frost', 'homing']], ['scatterFunnel', ['choke']]]
for (const [size, width, height] of [['small', 740, 360], ['tv', 1280, 720]]) {
  await scene(`two-${size}`, { crew: 2, width, height, query: 'seed=12&draft=off' }, sofa(two, (row) => {
    check(row[0].by.join() === 'P1' && row[2].by.join() === 'P2', 'each lies on their own first good card', row)
    check(JSON.stringify(row.map((c) => c.notes)) === '[["NO EFFECT FOR P2"],["NO EFFECT FOR P2"],[]]', 'the two that are nothing to the ram say so', row)
    check(row.every((c) => !c.grey), 'and none is grey, for player one can use them all', row)
  }))
}
for (const [size, width, height] of [['least', 568, 320], ['small', 740, 360], ['tv', 1280, 720]]) {
  await scene(`four-${size}`, { crew: 4, width, height, query: 'seed=12&draft=off' }, sofa(four, (row) => {
    check(row[2].by.includes('P2'), 'the ram lies on the last card', row)
    check(row.some((c) => c.notes.length > 1), 'a card says two things to two people', row)
  }))
}

await browser.close()
console.log(failures ? `${failures} failed` : 'all pass')
process.exit(failures ? 1 : 0)
