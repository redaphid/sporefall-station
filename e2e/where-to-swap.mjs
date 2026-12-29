// Four places on a gun, and a fifth find: "stowed: swap it in". Bram asks where.
//
//   • alone on a phone and two on a sofa: the find says to pause for it, on the glass and
//     clear of the thumbs, until somebody has moved one
//   • they pause, tap (or press) two icons, go on: the next find is told in the short words
//   • with friends over the net, where nothing pauses: the icons under your life do it
//
//   E2E_CHROMIUM=... [BASE_URL=https://.../betas/<name>] node e2e/where-to-swap.mjs

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const BASE = process.env.BASE_URL ?? 'http://localhost:4992'
const OUT = join(process.env.E2E_OUT ?? 'e2e/output', 'where-to-swap')
mkdirSync(OUT, { recursive: true })
let failed = 0
const check = (ok, what, got) => {
  if (!ok) failed++
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${got === undefined ? '' : `: ${JSON.stringify(got)}`}`)
}

const HELPERS = () => {
  window.body = (slot) => world.entities.find((e) => e.playerCtl?.playerId === slot)
  window.gun = (slot) => body(slot).loadout.inventory[body(slot).loadout.activeSlot]
  window.still = () => {
    for (const e of world.entities) if (e.ai) e.dead = true
    for (const slot of [0, 1]) if (body(slot)) gun(slot).mods = ['heavy', 'rapid', 'velocity', 'pierce'].map((id) => ({ id, stacks: 1 }))
  }
  /** One that lay somewhere on the floor lies under them now. */
  window.lay = (slot, id) => {
    const e = world.entities.find((e) => e.pickup && e.archetype.startsWith('mod.') && !e.dead)
    Object.assign(e, { archetype: `mod.${id}` })
    e.pickup = { itemId: id, qty: 1 }
    for (const q of [e.pos, e.prevPos]) if (q) Object.assign(q, body(slot).pos)
  }
}
/** The words, and the box they stand in, less than a second after the find. */
const told = async (page, slot, id) => {
  const sel = slot ? `[data-role=plate][data-slot="${slot}"]` : '[data-role=toast]'
  // The word of the find before this one may still be up.
  const old = await page.evaluate((sel) => document.querySelector(sel)?.textContent.match(/Got .*/)?.[0], sel)
  await page.evaluate(([slot, id]) => lay(slot, id), [slot, id])
  await page.waitForFunction(([sel, old]) => (document.querySelector(sel)?.textContent.match(/Got .*/)?.[0] ?? old) !== old, [sel, old], { timeout: 8000 })
  await page.waitForTimeout(250)
  return page.evaluate((sel) => {
    const el = document.querySelector(sel)
    const r = el.getBoundingClientRect()
    const over = [...document.querySelectorAll('[data-role=touch-items], [data-role=plate], [data-role=mod-sequence]')].filter((o) => {
      if (o === el || el.contains(o) || !o.getClientRects().length) return false
      const q = o.getBoundingClientRect()
      return q.width > 0 && q.left < r.right && q.right > r.left && q.top < r.bottom && q.bottom > r.top
    })
    return { words: el.textContent.replace(/[\u00a0\u2003]/g, ' ').match(/stowed[^·]*?(?=heavy|$)/i)?.[0].slice(0, 32) ?? el.textContent, out: r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight, over: over.map((o) => o.dataset.role) }
  }, sel)
}
const fits = (t) => !t.out && t.over.length === 0

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME })
const phone = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
const enter = async (page, query) => {
  page.errors = []
  page.on('pageerror', (e) => page.errors.push(e.message))
  await page.goto(`${BASE}/?${query}`)
}
const up = async (page) => {
  await page.waitForFunction(() => window.world?.tick > 20, null, { timeout: 90000 })
  await page.evaluate(HELPERS)
}

for (const [width, height] of [[852, 393], [568, 320]]) {
  console.log(`alone, ${width}x${height}`)
  const page = await (await browser.newContext({ viewport: { width, height }, ...phone })).newPage()
  await enter(page, 'mode=solo&seed=7&draft=off&debug&e2e=1')
  await up(page)
  await page.touchscreen.tap(width * 0.4, height * 0.5)
  await page.evaluate(() => still())
  const first = await told(page, 0, 'frost')
  await page.screenshot({ path: join(OUT, `phone-${width}-first.png`) })
  check(first.words === 'stowed: pause to swap it in' && fits(first), 'the fifth find says where it is swapped in', first)
  await page.locator('[data-role=pause-button]').tap()
  const icon = (n) => page.locator('.sf-pause__strip button[data-i]').nth(n)
  const strip = () => page.locator('.sf-pause__strip').textContent()
  const before = await strip()
  await page.screenshot({ path: join(OUT, `phone-${width}-told.png`) })
  await icon(0).tap()
  await icon(4).tap()
  await page.waitForTimeout(200)
  const after = await strip()
  check(before.includes('tap two to swap them') && after.includes('next: '), 'and there the row of icons says how, until it is done', [before, after])
  await page.screenshot({ path: join(OUT, `phone-${width}-paused.png`) })
  await page.getByRole('button', { name: /^resume/i }).first().tap()
  await page.waitForFunction(() => gun(0).mods[0].id === 'frost', null, { timeout: 5000 })
  await page.evaluate(() => still()) // full again
  const next = await told(page, 0, 'homing')
  check(next.words === 'stowed: swap it in' && fits(next), 'they did as it said, it is in, and the next find is told in the short words', next)
  await page.reload()
  await up(page)
  await page.evaluate(() => still())
  const again = await told(page, 0, 'frost')
  check(again.words === 'stowed: swap it in', 'and in the next run too', again)
  check(page.errors.length === 0, 'no page errors', page.errors)
  await page.context().close()
}

{
  console.log('two on a sofa, 1280x720')
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage()
  await page.addInitScript(() => {
    window.held = [new Set(), new Set()]
    const pad = (i) => ({ id: `Couch pad ${i} (STANDARD GAMEPAD)`, index: i, connected: true, mapping: 'standard', timestamp: performance.now(), axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, b) => ({ pressed: held[i].has(b), touched: held[i].has(b), value: held[i].has(b) ? 1 : 0 })) })
    navigator.getGamepads = () => [pad(0), pad(1), null, null]
  })
  await enter(page, 'mode=solo&seed=7&draft=off&debug&e2e=1')
  await up(page)
  for (const i of [0, 1]) {
    await page.evaluate((i) => held[i].add(0), i)
    await page.waitForTimeout(250)
    await page.evaluate((i) => held[i].clear(), i)
    await page.waitForTimeout(400)
  }
  await page.waitForFunction(() => body(1), null, { timeout: 8000 })
  await page.evaluate(() => still())
  const two = await told(page, 1, 'frost')
  await page.screenshot({ path: join(OUT, 'sofa-two.png') })
  check(two.words.startsWith('stowed: pause to swap it in') && !two.out, 'player two reads it on their own plate', two)
  const one = await told(page, 0, 'shock')
  await page.screenshot({ path: join(OUT, 'sofa-one.png') })
  check(one.words === 'stowed: pause to swap it in' && fits(one), 'player one in the middle', one)
  check(page.errors.length === 0, 'no page errors', page.errors)
  await page.context().close()
}

{
  console.log('with a friend, over the net, 852x393')
  const context = await browser.newContext({ viewport: { width: 852, height: 393 }, ...phone })
  const [host, pal] = [await context.newPage(), await context.newPage()]
  await enter(host, 'transport=tabs&room=drawer&mode=host&name=Odile&debug&e2e=1&draft=off')
  await enter(pal, 'transport=tabs&room=drawer&mode=join&name=Bram&debug&e2e=1&draft=off')
  await host.waitForFunction(() => document.querySelectorAll('#players > div').length >= 2, null, { timeout: 60000 })
  await host.getByRole('button', { name: /start game/i }).tap()
  await up(host)
  await host.touchscreen.tap(340, 200)
  await host.evaluate(() => still())
  const first = await told(host, 0, 'frost')
  await host.screenshot({ path: join(OUT, 'net-host.png') })
  check(first.words === 'stowed: tap two icons to swap' && fits(first), 'nothing pauses here: it says to tap two icons', first)
  const icon = (n) => host.locator('[data-role=mod-sequence] button[data-i]').nth(n)
  await icon(0).tap()
  await icon(4).tap()
  await host.waitForFunction(() => gun(0).mods[0].id === 'frost', null, { timeout: 5000 })
  await host.evaluate(() => still())
  const next = await told(host, 0, 'homing')
  check(next.words === 'stowed: swap it in', 'two taps, and it is in', next)
  check(host.errors.length + pal.errors.length === 0, 'no page errors', [...host.errors, ...pal.errors])
  await context.close()
}

await browser.close()
console.log(failed ? `\n${failed} FAILED` : '\nall pass')
process.exit(failed ? 1 : 0)
