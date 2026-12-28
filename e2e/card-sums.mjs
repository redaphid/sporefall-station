// "Double damage — but you fire much slower to earn it." Is that a good trade? Nobody at
// this table has a pencil. The gun knows what it comes to, so the card says it.
//
//   • a card's numbers, before it is taken, are the pause card's numbers after it
//   • a second copy says what it adds to the first: "2 → 4 bounces"
//   • behind an element it says how often it rides, and what to change places with: done
//     in the pause card, it rides every shot
//   • guns that are not alike: a line for each player under the cards, in their colour,
//     for the card they are on; the cards stand still while they choose
//   • the longest lines any four guns and any card can make: on the glass, clear of the
//     cards, of each other and of the clock
//   • with a fight on, not a number
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=<scene>] node e2e/card-sums.mjs

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'
import { PADS } from './pads.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'card-sums')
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
  /** Everybody has this hand, for as long as this takes. */
  window.deal = (offer, cursors = [0]) =>
    cursors.forEach((cursor, n) => (window.slot(n).playerCtl.draft = { offer, cursor, until: world.tick + 590, held: 0 }))
  const box = (e) => e.getBoundingClientRect()
  const seen = (e) => box(e).height > 0 && getComputedStyle(e).visibility !== 'hidden'
  const words = (e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()
  const say = (root, q) => [...root.querySelectorAll(q)].filter(seen).map(words)
  const inside = (a, b) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5
  const apart = (a, b) => a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5
  window.hand = () => {
    const glass = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
    const cards = [...document.querySelectorAll('.draft-card')].filter(seen)
    const lines = [...document.querySelectorAll('.draft-theirs')].filter(seen)
    const clock = [...document.querySelectorAll('.draft-screen div')].find((d) => /auto-takes/.test(d.textContent) && !d.children.length)
    const things = [...cards, ...lines, clock]
    const wrong = []
    for (const e of things) if (!inside(box(e), glass)) wrong.push(`off the glass: ${words(e)}`)
    for (const c of cards) for (const e of [...c.children].slice(1)) if (seen(e) && !inside(box(e), box(c))) wrong.push(`out of its card: ${words(e)}`)
    for (const l of lines) for (const e of l.children) if (!inside(box(e), box(l))) wrong.push(`out of its line: ${words(e)}`)
    things.forEach((a, i) => things.slice(i + 1).forEach((b) => apart(box(a), box(b)) || wrong.push(`over each other: ${words(a)} / ${words(b)}`)))
    return {
      cards: cards.map((c) => ({ id: c.dataset.modId, sums: say(c, '.draft-sums > span'), notes: say(c, '.draft-verdict'), advice: say(c, '.draft-advice').join() })),
      lines: lines.map(words),
      at: cards.map((c) => [box(c).left, box(c).width, box(c).height].map(Math.round).join()),
      wrong,
    }
  }
  /** "Fire rate" and the rest of the pause card, and its headline number. */
  window.gun = () => {
    const card = [...document.querySelectorAll('.sf-pause__card')].find(seen)
    return card ? words(card) : ''
  }
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const scene = async (name, { crew = 1, width, height }, play) => {
  if (process.env.ONLY && process.env.ONLY !== name) return
  console.log(name)
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: height < 600 ? 2 : 1, hasTouch: height < 600 && crew === 1, isMobile: height < 600 && crew === 1 })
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
const hand = async (page) => {
  await page.locator('.draft-card').first().waitFor({ state: 'visible', timeout: 10000 })
  await page.waitForTimeout(350)
  return page.evaluate(() => window.hand())
}

const PHONES = [['least', 568, 320], ['small', 740, 360], ['phone', 852, 393]]
const SCREENS = [...PHONES, ['laptop', 1280, 720], ['tv', 1920, 1080]]

for (const [size, width, height] of SCREENS) {
  await scene(`alone-${size}`, { width, height }, async (page, shot) => {
    await page.evaluate(() => (window.arm(0, 'rivetDriver'), window.deal(['heavy', 'bulk', 'glassCannon'])))
    const plain = await hand(page)
    await shot('plain')
    check(JSON.stringify(plain.cards.map((c) => c.sums)) === '[["14 → 18 dmg ▲","1.7/s → 1.5/s ▼"],["14 → 3×11 dmg ▲"],["14 → 28 dmg ▲","1.7/s → 1.2/s ▼"]]', 'each says what it comes to', plain.cards)
    check(plain.cards.every((c) => !c.notes.length && !c.advice) && !plain.lines.length, 'and nothing else', plain)
    check(plain.wrong.length === 0, 'every word in its place', plain.wrong)
    // Take the glass cannon, and look at the pause card.
    await page.locator('.draft-card').nth(2).click()
    await page.waitForFunction(() => !window.slot(0).playerCtl.draft, null, { timeout: 5000 })
    await page.waitForTimeout(700)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => window.gun(), null, { timeout: 5000 })
    const gun = await page.evaluate(() => window.gun())
    await shot('taken')
    check(/28/.test(gun) && /1\.2\/s/.test(gun), 'taken, the pause card says the same', gun)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !window.gun(), null, { timeout: 5000 })

    // Ice on the gun. The busiest hand there is, on the smallest glass there is.
    await page.evaluate(() => (window.arm(0, 'rivetDriver', ['frost']), window.deal(['heavy', 'rapid', 'shock'])))
    const ice = await hand(page)
    await shot('ice')
    check(ice.cards.map((c) => c.notes.join()).join('|') === 'EVERY 2ND SHOT|ONLY ADDS A BARE SHOT|EVERY 2ND SHOT', 'behind the ice each says how often it rides', ice.cards)
    check(ice.cards.map((c) => !!c.advice).join() === 'true,true,false', 'and what to do, where something can be done', ice.cards)
    check(ice.cards.every((c) => c.sums.length > 0), 'with the sum', ice.cards)
    check(ice.wrong.length === 0, 'every word in its place', ice.wrong)

    // One of each already, behind the ice. No card has more to say than these.
    await page.evaluate(() => (window.arm(0, 'rivetDriver', ['frost', 'explosive', 'homing', 'detonator']), window.deal(['explosive', 'homing', 'detonator'])))
    const again = await hand(page)
    await shot('again')
    check(JSON.stringify(again.cards.map((c) => c.sums)) === '[["14 → 28 blast dmg ▲","1.6 → 3.2 tiles reach ▲"],["172 → 344°/s turn ▲"],["24 → 48 blast dmg ▲"]]', 'a second copy says what it adds', again.cards)
    check(again.wrong.length === 0, 'every word in its place', again.wrong)
  })
}

for (const [size, width, height] of SCREENS) {
  await scene(`four-${size}`, { crew: 4, width, height }, async (page, shot) => {
    const guns = [['rivetDriver', []], ['rivetDriver', ['frost']], ['scatterFunnel', ['bulk']], ['cageRam', []]]
    await page.evaluate((guns) => (guns.forEach(([id, m], i) => window.arm(i, id, m)), window.deal(['heavy', 'glassCannon', 'bulk'], [0, 1, 0, 2])), guns)
    const all = await hand(page)
    await shot('all')
    check(all.cards.every((c) => c.sums.length === 0), 'the cards hold no four sums', all.cards)
    check(all.lines.map((l) => l.slice(0, 2)).join() === 'P1,P2,P3,P4', 'each has a line', all.lines)
    check(all.wrong.length === 0, 'every word in its place', all.wrong)
    // One moves. Theirs changes, nobody else's, and no card stirs.
    await page.evaluate(() => (window.slot(3).playerCtl.draft.cursor = 0))
    await page.waitForTimeout(250)
    const moved = await page.evaluate(() => window.hand())
    check(moved.lines[3] !== all.lines[3] && moved.lines.slice(0, 3).join() === all.lines.slice(0, 3).join(), 'player four moves, and player four\'s line with them', [all.lines, moved.lines])
    check(moved.at.join('|') === all.at.join('|'), 'the cards stand still', [all.at, moved.at])
    // Every card there is, all four on it: the longest line of them all has to fit.
    const ids = await page.evaluate(() => sporefall.data?.mods ?? null)
    const every = ids ?? ['heavy', 'rapid', 'velocity', 'choke', 'overload', 'bulk', 'frost', 'shock', 'incendiary', 'bounce', 'pierce', 'homing', 'explosive', 'split', 'lifesteal', 'detonator', 'glassCannon', 'splinterShot']
    let longest = 0
    const wrong = []
    for (const id of every) {
      await page.evaluate((id) => window.deal([id, 'heavy', 'overload'], [0, 0, 0, 0]), id)
      await page.waitForFunction((id) => document.querySelector('.draft-card')?.dataset.modId === id, id, { timeout: 5000 })
      await page.waitForTimeout(80)
      const now = await page.evaluate(() => window.hand())
      if (now.wrong.length) wrong.push([id, ...now.wrong])
      const long = Math.max(0, ...now.lines.map((l) => l.length))
      if (long > longest) (longest = long), await shot('longest')
    }
    for (const id of ['bounce', 'pierce', 'homing', 'explosive', 'split', 'lifesteal', 'detonator', 'splinterShot']) {
      await page.evaluate((id) => ([0, 1, 2, 3].forEach((n) => window.arm(n, n === 2 ? 'scatterFunnel' : 'rivetDriver', n === 1 ? ['frost', id] : [id])), window.deal([id, 'heavy', 'overload'], [0, 0, 0, 0])), id)
      await page.waitForFunction((id) => document.querySelector('.draft-card')?.dataset.modId === id, id, { timeout: 5000 })
      await page.waitForTimeout(150)
      const now = await page.evaluate(() => window.hand())
      if (now.wrong.length) wrong.push([`${id} again`, ...now.wrong])
      if (id === 'explosive') await shot('again')
    }
    check(longest > 40, `the longest line has ${longest} letters`, longest)
    check(wrong.length === 0, 'whatever is dealt, every word in its place', wrong)
    // Player one has chosen, and there is a fight on.
    await page.evaluate(() => (window.deal(['heavy', 'glassCannon', 'bulk'], [0, 1, 0, 2]), delete window.slot(0).playerCtl.draft))
    await page.waitForTimeout(500)
    const strip = await page.evaluate(() => window.hand())
    await shot('strip')
    check(!strip.lines.length && strip.cards.every((c) => !c.sums.length && !c.advice), 'in the strip not a number', strip)
  })
}

await browser.close()
console.log(failures ? `${failures} failed` : 'all pass')
process.exit(failures ? 1 : 0)
