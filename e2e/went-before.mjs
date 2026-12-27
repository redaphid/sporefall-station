// The lift is not coming. On the left of the gun stand the ones who went first: a
// great many of the small ones, some hounds, and somebody with a ladle.
//
//   • when a run is over, who fell in it can be read on every phone, two on one screen
//     and on a television, beside the gun and what got you, and lies across neither
//   • whatever the glass leaves room for, the rows and the last line make up the whole
//   • with nobody on the list, or in a run that nobody counted, there is no panel
//   • the numbers are those of the run: they fall in the world, and stand on the screen
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=<scene>] node e2e/went-before.mjs

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'went-before')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
  if (!ok) failures++
}

const LISTS = {
  few: { sporeling: 14, gloamhound: 6, shopkeeper: 1 },
  long: { sporeling: 143, warden: 5, gloamhound: 61, robot: 4, scientist: 2, lockkeeper: 1, bellwether: 9, boss: 1 },
  one: { shopkeeper: 1 },
  nobody: {},
  unknown: undefined,
}
const sum = (went) => Object.values(went ?? {}).reduce((a, b) => a + b, 0)

const HELPERS = () => {
  window.me = () => world.entities.find((e) => e.playerCtl)
  // What is put here goes out with the next tick, as if the station had said it.
  const next = []
  world.events = new Proxy(world.events, {
    set: (all, k, v) => ((all[k] = v), k === 'length' && v === 0 && next.splice(0).forEach((e) => all.push(e)), true),
  })
  /** The end of the last life, with a gun worth looking at and three to blame for it. */
  window.lose = ([went, bare]) => {
    const p = window.me()
    if (went === null) delete world.went
    else if (went) world.went = went
    const mods = bare ? [] : ['heavy', 'rapid', 'frost', 'choke', 'pierce']
    p.loadout = { inventory: [{ itemId: 'scatterFunnel', qty: 9, mods: mods.map((id) => ({ id, stacks: 1 })) }], activeSlot: 0 }
    p.combat.weapon = 'scatterFunnel'
    for (const [by, took] of [['warden', 20], ['gloamhound', 55], ['sporeling', 25]]) next.push({ type: 'hit', x: p.pos.x, y: p.pos.y, targetId: p.id, amount: took, took, by })
    next.push({ type: 'death', x: p.pos.x, y: p.pos.y, entityId: p.id })
    setTimeout(() => {
      world.revivesLeft = 0
      for (const e of world.entities) if (e.playerCtl) ((e.health.hp = 0), (e.dead = true))
      world.gameOver = true
    }, 200)
  }
  window.look = () => {
    const box = (e) => e.getBoundingClientRect()
    const el = document.querySelector('[data-role="went-before"]')
    if (!el?.offsetParent) return undefined
    const inside = (a, b) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5
    const touch = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
    const others = {
      title: document.querySelector('#headline'),
      line: document.querySelector('#stats'),
      gun: document.querySelector('#loadoutHost > :nth-child(3)'),
      'what got you': document.querySelector('[data-role="what-got-you"]'),
      buttons: document.querySelector('#btnRow'),
      pause: document.querySelector('[data-role="pause-button"]'),
    }
    const rows = [...el.querySelectorAll('[data-fallen]')]
    return {
      across: Object.entries(others).filter(([, o]) => o?.offsetParent && touch(box(o), box(el))).map(([name]) => name),
      cut: [...el.children].filter((e) => !inside(box(e), box(el))).map((e) => e.textContent.trim().slice(0, 30)),
      gotYou: others['what got you']?.offsetParent ? others['what got you'].querySelectorAll('[data-culprit]').length : 0,
      off: !inside(box(el), { left: 0, top: 0, right: innerWidth, bottom: innerHeight }),
      rows: rows.map((r) => r.innerText.replace(/\s+/g, ' ').trim()),
      faces: rows.filter((r) => r.querySelector('img')?.naturalWidth > 0).length,
      named: rows.filter((r) => { const n = r.children[1].children[0]; return n.scrollWidth <= n.clientWidth }).length,
      sum: rows.reduce((n, r) => n + +r.innerText.match(/×(\d+)/)[1], 0) + +(el.querySelector('[data-more]')?.textContent.match(/\d+/)?.[0] ?? 0),
    }
  }
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const over = (page) => page.waitForFunction(() => /ROLLED/.test(document.querySelector('#headline')?.offsetParent ? document.querySelector('#headline').textContent : ''), null, { timeout: 20000 })
const open = async (width, height, touch, query = '&seed=3') => {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: touch, isMobile: touch })
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?mode=solo&debug&e2e=1&draft=off${query}`)
  await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 90000 })
  await page.evaluate(HELPERS)
  return { ctx, page, errs }
}

const scene = async (name, width, height, { touch = true, least = 3 } = {}) => {
  if (process.env.ONLY && process.env.ONLY !== name) return
  console.log(`${name} ${width}x${height}`)
  const { ctx, page, errs } = await open(width, height, touch)
  for (const [list, went] of Object.entries(LISTS)) {
    await page.evaluate((a) => window.lose(a), [went ?? null, list === 'one'])
    await over(page)
    await page.waitForTimeout(400)
    const c = await page.evaluate(() => window.look())
    await page.screenshot({ path: join(OUT, `${name}-${list}.png`) })
    if (!sum(went)) check(c === undefined, `${list}: no panel`, c)
    else {
      const kinds = Object.keys(went).length
      check(!!c && c.rows.length === Math.min(least, kinds) && c.sum === sum(went), `${list}: ${c?.rows.join(', ') ?? 'nobody'}; ${sum(went)} in all`, c)
      check(!!c && c.across.length === 0 && c.cut.length === 0 && !c.off, `${list}: whole, on the glass, and across nothing`, c)
      check(c?.gotYou >= 2, `${list}: what got you is still there, across the gun`, c?.gotYou)
      check(!!c && c.faces === c.rows.length && c.named === c.rows.length, `${list}: each with a face and a whole name`, c)
    }
    await page.getByRole('button', { name: 'Run it back' }).click()
    await page.waitForFunction(() => !document.querySelector('#headline')?.offsetParent && window.world.tick > 5, null, { timeout: 20000 })
    check(await page.evaluate(() => JSON.stringify(world.went) === '{}' && !window.look()), `${list}: "Run it back" starts from nobody`)
    await page.evaluate(HELPERS)
  }
  check(errs.length === 0, 'the page threw nothing', errs)
  await ctx.close()
}

/** Not written down for them: they fall in the world one after the other, the page is
 * loaded again in the middle of it, and the last screen has them all. */
const run = async () => {
  if (process.env.ONLY && process.env.ONLY !== 'run') return
  console.log('a run taken up from a save, 844x390')
  const { ctx, page, errs } = await open(844, 390, true, '')
  const fall = (kinds) =>
    page.evaluate((kinds) => {
      const { x, y } = window.me().pos
      for (const [i, kind] of kinds.entries()) {
        const { id } = JSON.parse(window.__verb(`spawn npc ${kind} ${x + 1 + (i % 3)} ${y + 1}`))
        window.__verb(`kill ${id}`)
      }
      return { went: world.went, seed: world.seed }
    }, kinds)
  const before = await fall(['sporeling', 'sporeling', 'gloamhound', 'shopkeeper'])
  await page.reload()
  await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 90000 })
  await page.evaluate(HELPERS)
  const after = await page.evaluate(() => ({ went: world.went, seed: world.seed }))
  check(JSON.stringify(after) === JSON.stringify(before), 'the page is loaded again: the same run, the same list', [before, after])
  await fall(['sporeling', 'gloamhound'])
  await page.evaluate(() => window.lose([undefined, true]))
  await over(page)
  await page.waitForTimeout(400)
  const c = await page.evaluate(() => window.look())
  await page.screenshot({ path: join(OUT, 'run.png') })
  check(c?.sum === 6 && c.rows.join() === 'Spore Mite ×3,Gloam Hound ×2,Barter Frog ×1', 'and the last screen has those before it and those after', c)
  check(errs.length === 0, 'the page threw nothing', errs)
  await ctx.close()
}

await scene('least', 568, 320, { least: 2 })
await scene('small', 667, 375)
await scene('phone', 740, 360)
await scene('long', 844, 390)
await scene('large', 932, 430)
await scene('upright', 360, 740)
await scene('tablet', 1024, 768)
await scene('tv', 1280, 720, { touch: false })
await scene('wide', 1920, 1080, { touch: false })
await run()
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all passed')
process.exit(failures ? 1 : 0)
