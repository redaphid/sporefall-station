// Friday Bram got to floor three, or was it four. The lift has a mark in its wall now.
//
// A real page: the stairs are taken, cards are dealt, and the name of the floor is said
// when they are down and not under them. One floor past the mark it says so. The last
// screen and the start menu say what there is to beat. On every glass the words keep to
// one line and on the screen.
//
//   node e2e/deepest.mjs     (BASE_URL: a served dist/; E2E_CHROMIUM or PW_CHROME; E2E_OUT)

import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'

const BASE = (process.env.BASE_URL ?? 'http://localhost:4173').replace(/\/$/, '')
const OUT = process.env.E2E_OUT ?? join(dirname(fileURLToPath(import.meta.url)), 'output')
const SIZES = [[568, 320], [667, 375], [740, 360], [844, 390], [932, 430], [1280, 720]]
mkdirSync(OUT, { recursive: true })

let failed = 0
const check = (good, what, got = '') => {
  if (!good) failed++
  console.log(`  ${good ? 'ok  ' : 'FAIL'} ${what}${good ? '' : ` (${typeof got === 'string' ? got : JSON.stringify(got)})`}`)
}
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const phone = async (mark, [width, height] = [740, 360]) => {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: width < 1000, isMobile: width < 1000 })
  if (mark) await ctx.addInitScript((floor) => localStorage.getItem('sporefall.deepest') ?? localStorage.setItem('sporefall.deepest', JSON.stringify({ v: 1, floor })), mark)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => check(false, 'no page errors', String(e)))
  return page
}
const play = async (page, query = 'mode=solo&draft=off&e2e=1') => {
  await page.goto(`${BASE}/?${query}`)
  await page.waitForFunction(() => window.world?.tick > 30, null, { timeout: 60000 })
}
const kept = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('sporefall.deepest') ?? 'null')?.floor)
const sign = (page) => page.evaluate(() => { const b = document.querySelector('[data-role=banner]'); return b.style.opacity === '1' ? b.textContent : '' })
/** Up the stairs, with the floor behind them quiet. */
const stairs = async (page) => {
  const next = await page.evaluate(() => {
    const { mission, level, floor } = world
    mission.complete = mission.exitUnlocked = true
    const { pos, prevPos } = world.entities.find((e) => e.playerCtl)
    for (const p of [pos, prevPos]) Object.assign(p, { x: level.exit.x + 0.5, y: level.exit.y + 0.5 })
    return floor + 1
  })
  await page.waitForFunction((n) => world.floor === n && document.querySelector('.draft-card'), next, { timeout: 20000 })
  await page.evaluate(() => { for (const e of world.entities) if (e.ai) e.dead = true })
}
const choose = async (page) => {
  await page.locator('.draft-card').first().click()
  await page.waitForFunction(() => /^FLOOR/.test((document.querySelector('[data-role=banner]').style.opacity === '1' && document.querySelector('[data-role=banner]').textContent) || ''), null, { timeout: 6000 }).catch(() => {})
}
const die = async (page) => {
  await page.evaluate(() => {
    world.revivesLeft = 0
    for (const e of world.entities) if (e.playerCtl) { e.health.iframes = 0; e.dead = true }
  })
  await page.waitForFunction(() => document.querySelector('#headline').checkVisibility() && world.gameOver, null, { timeout: 15000 })
  await sleep(500)
}
/** The words' own boxes, line by line, and what they lie on. */
const lines = (page, selector) =>
  page.evaluate((selector) => {
    const el = document.querySelector(selector)
    const range = document.createRange()
    range.selectNodeContents(el)
    const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)))
    const r = range.getBoundingClientRect()
    return { lines: tops.size, onGlass: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, box: [r.left, r.top, r.right, r.bottom].map(Math.round) }
  }, selector)

const cases = {
  'the first run of all': async () => {
    const page = await phone()
    await play(page)
    check((await kept(page)) === 1, 'the first floor is a floor', await kept(page))
    await stairs(page)
    const under = []
    for (let i = 0; i < 25; i++) under.push(await sign(page)), await sleep(100)
    check(under.every((s) => !/FLOOR/.test(s)), 'cards up: the floor is not named under them', [...new Set(under)])
    await page.screenshot({ path: join(OUT, 'deepest-cards.png') })
    await choose(page)
    check((await sign(page)) === 'FLOOR 2', 'cards down: it is, and no more than that', await sign(page))
    await page.screenshot({ path: join(OUT, 'deepest-first.png') })
    check((await kept(page)) === 2, 'the mark is made on arrival', await kept(page))
    await page.goto(`${BASE}/`)
    await page.locator('[data-role="deepest"]').waitFor({ timeout: 20000 })
    check((await page.locator('[data-role="deepest"]').textContent()) === 'Your deepest: floor 2', 'the page closed there: the menu has it')
    await page.screenshot({ path: join(OUT, 'deepest-menu.png') })
  },
  'nobody has been anywhere': async () => {
    const page = await phone()
    await page.goto(`${BASE}/`)
    await page.locator('.sf-start__ver').waitFor({ timeout: 20000 })
    check((await page.locator('[data-role="deepest"]').count()) === 0, 'the menu says nothing')
  },
  'one past the mark, on every glass': async () => {
    for (const size of SIZES) {
      const at = size.join('x')
      const page = await phone(11, size)
      await play(page)
      await page.evaluate(() => void (world.floor = 11))
      await stairs(page)
      await sleep(600)
      await choose(page)
      check((await sign(page)) === 'FLOOR 12 — DEEPEST YET', `${at}: it says so`, await sign(page))
      await sleep(450)
      const banner = await lines(page, '[data-role=banner]')
      check(banner.lines === 1 && banner.onGlass, `${at}: in one line, on the glass`, banner)
      await page.screenshot({ path: join(OUT, `deepest-sign-${at}.png`) })
      await die(page)
      const words = await page.evaluate(() => document.querySelector('#stats').textContent)
      check(/^Made it to floor 12 · \d+ scrip collected · your deepest yet$/.test(words), `${at}: and on the last screen`, words)
      const stats = await lines(page, '#stats')
      check(stats.lines === 1 && stats.onGlass, `${at}: in one line, on the glass`, stats)
      await page.screenshot({ path: join(OUT, `deepest-last-${at}.png`) })
      await page.context().close()
    }
  },
  'a bad night': async () => {
    for (const size of SIZES) {
      const at = size.join('x')
      const page = await phone(16, size)
      await play(page)
      await page.evaluate(() => { world.floor = 12; world.entities.find((e) => e.playerCtl).playerCtl.cash = 12345 })
      await die(page)
      const words = await page.evaluate(() => document.querySelector('#stats').textContent)
      check(words === 'Made it to floor 12 · 12345 scrip collected · your deepest is floor 16', `${at}: what there is to beat`, words)
      const stats = await lines(page, '#stats')
      check(stats.onGlass, `${at}: on the glass, in ${stats.lines} line${stats.lines > 1 ? 's' : ''}`, stats)
      await page.screenshot({ path: join(OUT, `deepest-night-${at}.png`) })
      await page.context().close()
    }
  },
  'a run that somebody made up': async () => {
    for (const query of ['mode=solo&seed=7&scenario=armed&floor=5&draft=off&e2e=1', 'mode=solo&draft=off&e2e=1&debug']) {
      const page = await phone(2)
      await play(page, query)
      await stairs(page)
      await choose(page)
      check(/^FLOOR \d+$/.test(await sign(page)), `${query.slice(10, 30)}…: the name and nothing else`, await sign(page))
      check((await kept(page)) === 2, 'and no mark', await kept(page))
      await page.context().close()
    }
  },
}
for (const [name, play] of Object.entries(cases)) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) continue
  console.log(name)
  await play().catch((e) => check(false, name, String(e).split('\n')[0]))
}
await browser.close()
console.log(failed ? `${failed} failed` : 'all pass')
process.exit(failed ? 1 : 0)
