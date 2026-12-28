// "It was the hound," says Bram. It was not the hound. The hound was only the worst of it.
//
//   • on every screen, down and out, WHAT GOT YOU names whoever landed the last blow,
//     next to whoever did the most, however few lines there is room for
//   • no line is cut in half, and none lies outside the panel
//   • turned upright and back, the same
//   • a friend who shot you is P2, also when they were gone for good before you
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=<scene>] node e2e/last-blow.mjs

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'last-blow')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
  if (!ok) failures++
}

const HELPERS = () => {
  window.me = () => world.entities.find((e) => e.playerCtl?.playerId === 0)
  // What is put here goes out with the next tick, as if the station had said it.
  const next = []
  world.events = new Proxy(world.events, {
    set: (all, k, v) => ((all[k] = v), k === 'length' && v === 0 && next.splice(0).forEach((e) => all.push(e)), true),
  })
  /** `blows`: who, and what it took. The last of them is the last. */
  window.fall = (blows, over, gun) => {
    const p = window.me()
    if (gun) {
      p.loadout = { inventory: [{ itemId: 'scatterFunnel', qty: 9, mods: gun.map((id) => ({ id, stacks: 1 })) }], activeSlot: 0 }
      p.combat.weapon = 'scatterFunnel'
    }
    for (const [by, took, byPlayer] of blows) next.push({ type: 'hit', x: p.pos.x, y: p.pos.y, targetId: p.id, amount: took, took, by, byPlayer })
    next.push({ type: 'death', x: p.pos.x, y: p.pos.y, entityId: p.id })
    setTimeout(() => {
      p.health.hp = 0
      if (over === 'gone') {
        // For good, and a friend plays on.
        world.revivesLeft = 0
        p.dead = true
      } else if (over) {
        world.revivesLeft = 0
        for (const e of world.entities) if (e.playerCtl) ((e.health.hp = 0), (e.dead = true))
        world.gameOver = true
      } else p.playerCtl.downed = { bleedTicks: 900, reviveProgress: 0 }
    }, 100)
  }
  window.withMate = () => {
    const mate = structuredClone(window.me())
    Object.assign(mate, { id: 99001 })
    mate.playerCtl.playerId = 1
    world.entities.push(mate)
    world.byId.set(mate.id, mate)
  }
  window.look = () => {
    const el = document.querySelector('[data-role="what-got-you"]')
    if (!el?.offsetParent) return undefined
    const box = el.getBoundingClientRect()
    const rows = [...el.querySelectorAll('[data-culprit]')].map((r) => {
      const b = r.getBoundingClientRect()
      const across = Math.min(b.right, box.right) - Math.max(b.left, box.left)
      const down = Math.min(b.bottom, box.bottom) - Math.max(b.top, box.top)
      return { name: r.children[1].children[0].textContent.trim(), last: /last blow/.test(r.textContent), part: across > 1 && down > 1 ? (down * across) / (b.width * b.height) : 0 }
    })
    return { room: document.querySelector('#loadoutHost').clientHeight, seen: rows.filter((r) => r.part > 0), rows: rows.length }
  }
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const open = async ([width, height, touch = true]) => {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: touch, isMobile: touch })
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?mode=solo&debug&e2e=1&draft=off&seed=3`)
  await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 90000 })
  await page.evaluate(HELPERS)
  return { ctx, page, errs }
}
const shown = async (page, what, worst, last) => {
  await page.waitForFunction(() => window.look(), null, { timeout: 20000 })
  await page.waitForTimeout(500)
  await page.screenshot({ path: join(OUT, `${what.replace(/[^a-z0-9]+/gi, '-')}.png`) })
  const is = await page.evaluate(() => window.look())
  const names = is.seen.map((r) => r.name)
  check(is.seen.some((r) => r.last && r.name === last) && names[0] === worst, `${what}: ${names.join(', ')} (${is.room} px)`, is)
  check(is.seen.every((r) => r.part > 0.97), `${what}: every line whole`, is)
}

const THREE = [['gloamhound', 55], ['warden', 40], ['sporeling', 3]]
/** Its strip of mods lies above, and takes a line from what is below it. */
const LONG = ['heavy', 'rapid', 'frost', 'choke', 'pierce', 'homing', 'bounce', 'velocity', 'explosive', 'split']
const SCREENS = { small: [568, 320], '360': [740, 360], '375': [667, 375], phone: [852, 393], tall: [932, 430], upright: [390, 844], laptop: [1280, 720, false] }
const SCENES = {
  ...Object.fromEntries(
    Object.entries(SCREENS).map(([name, size]) => [
      name,
      async () => {
        for (const [what, over, gun] of [['down', false], ['out', true], ['down with a long gun', false, LONG], ['out with a long gun', true, LONG]]) {
          const { ctx, page, errs } = await open(size)
          await page.evaluate((a) => window.fall(...a), [THREE, over, gun])
          await shown(page, `${size[0]}x${size[1]} ${what}`, 'Gloam Hound', 'Spore Mite')
          check(errs.length === 0, 'the page threw nothing', errs)
          await ctx.close()
        }
      },
    ]),
  ),
  turned: async () => {
    const { ctx, page } = await open([740, 360])
    await page.evaluate(([a, b]) => window.fall(a, b), [THREE, true])
    await shown(page, 'held one way', 'Gloam Hound', 'Spore Mite')
    await page.setViewportSize({ width: 430, height: 932 })
    await shown(page, 'turned to a tall one', 'Gloam Hound', 'Spore Mite')
    await page.setViewportSize({ width: 740, height: 360 })
    await shown(page, 'and back', 'Gloam Hound', 'Spore Mite')
    await ctx.close()
  },
  'plays on': async () => {
    // As the Night Quartermaster met it: a line of news above, a friend still up.
    for (const size of [[740, 360], [667, 375], [568, 320]]) {
      const { ctx, page } = await open(size)
      await page.evaluate(() => (window.withMate(), window.__verb('modifier hunted')))
      await page.waitForTimeout(500)
      await page.evaluate((a) => window.fall(...a), [THREE, 'gone', LONG])
      await shown(page, `${size.join('x')} for good, and a friend plays on`, 'Gloam Hound', 'Spore Mite')
      await ctx.close()
    }
  },
  friend: async () => {
    const { ctx, page } = await open([852, 393])
    await page.evaluate(() => window.withMate())
    await page.waitForTimeout(500)
    // They go first, and for good.
    await page.evaluate(() => {
      const mate = world.byId.get(99001)
      world.entities.splice(world.entities.indexOf(mate), 1)
      world.byId.delete(99001)
    })
    await page.waitForTimeout(500)
    await page.evaluate(([a, b]) => window.fall(a, b), [[['gloamhound', 55], ['player', 30, 99001]], true])
    await shown(page, 'shot by a friend who went first', 'Gloam Hound', 'P2')
    await ctx.close()
  },
}
for (const [name, scene] of Object.entries(SCENES)) {
  if (process.env.ONLY && process.env.ONLY !== name) continue
  await scene().catch((e) => check(false, `${name}: ${e}`))
}
await browser.close()
console.log(failures ? `${failures} failed` : 'the last blow has a name')
process.exit(failures ? 1 : 0)
