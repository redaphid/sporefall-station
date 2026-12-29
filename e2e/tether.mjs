// A line between two: seen on every floor there is, across a crowd, on every glass.
//
//   play    the scenario's own diver ties a brute to a sporeling and shoots the soft one:
//           the brute has less left, and no round of his touched it
//   floors  a mark, a line, a line that carries something, a line about to snap, each
//           over a crowd on light and dark ground; every picture must hold enough violet
//   card    its words fit on the least glass
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] node e2e/tether.mjs

import { chromium } from 'playwright'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'tether')
mkdirSync(OUT, { recursive: true })
const fixture = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/game/__fixtures__/hurt-one.json'), 'utf8'))
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
  if (!ok) failures++
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const open = async (query, width, height) => {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: height < 600 ? 2 : 1 })
  page.errs = []
  page.on('pageerror', (e) => page.errs.push(String(e)))
  // The sim stands still where `window.__until(world)` says so.
  await page.addInitScript(() => {
    let session
    Object.defineProperty(window, '__sporefall', {
      configurable: true,
      get: () => session,
      set: (s) => {
        session = s
        const orig = s.tick.bind(s)
        s.tick = (...a) => (window.__held || (window.__held = !!window.__until?.(s.world)) ? undefined : orig(...a))
      },
    })
  })
  await page.goto(`${BASE}/?${query}`, { waitUntil: 'networkidle' })
  return page
}
/** How many pixels of a picture are the cord's violet, lit or not. */
const violet = (page, png) =>
  page.evaluate(async (b64) => {
    const img = new Image()
    img.src = `data:image/png;base64,${b64}`
    await img.decode()
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height })
    const g = c.getContext('2d')
    g.drawImage(img, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height).data
    let n = 0
    const is = (i, r, g) => Math.abs(d[i] - r) < 14 && Math.abs(d[i + 1] - g) < 14 && d[i + 2] > 235
    for (let i = 0; i < d.length; i += 4) if (is(i, 0x8a, 0x4d) || is(i, 0xdc, 0xc4)) n++
    return n
  }, png.toString('base64'))

for (const [width, height] of [[568, 320], [852, 393], [1280, 720]]) {
  console.log(`play ${width}x${height}`)
  const page = await open('play=hurt-one&demo&e2e=1', width, height)
  const tied = await page.waitForFunction(() => {
    const w = window.__world
    const t = w?.entities.find((e) => e.playerCtl)?.playerCtl.tether
    if (t?.b === undefined) return false
    window.__until = () => true
    const [a, b] = [t.a, t.b].map((id) => w.byId.get(id))
    return { a: a.archetype, b: b.archetype, hp: a.health.hp }
  }, null, { timeout: 90000, polling: 20 }).then((h) => h.jsonValue())
  await page.waitForTimeout(400)
  const png = await page.screenshot({ path: join(OUT, `play-${width}.png`) })
  check(tied.a === 'brute' && tied.b === 'sporeling', 'a brute and a sporeling are on one line', tied)
  const n = await violet(page, png)
  check(n > (height < 600 ? 60 : 20), `and it is there to be seen (${n} px)`, n)
  await page.evaluate(() => {
    const w = window.__world
    const t = w.entities.find((e) => e.playerCtl).playerCtl.tether
    window.__hits = []
    window.__until = (w) => {
      window.__hits.push(...w.events.filter((e) => e.type === 'hit').map((e) => ({ ...e, tick: w.tick })))
      return !w.byId.get(t.b) || w.byId.get(t.b).dead || w.tick > t.until
    }
    window.__held = false
  })
  await page.waitForFunction(() => window.__held, null, { timeout: 60000 })
  const felt = await page.evaluate(() => {
    const hits = window.__hits
    return hits.filter((h) => h.targetId !== 1).map((h) => [h.targetId, h.amount, h.tick])
  })
  const pairs = felt.filter(([id, n, t]) => felt.some(([other, m, u]) => other !== id && u === t && m > 0 && m <= Math.round(n / 2)))
  check(pairs.length > 0, 'one round, two hurt, the second by half of what the first had to lose', felt)
  check(page.errs.length === 0, 'no page errors', page.errs)
  await page.close()
}

console.log('card')
{
  const page = await open('mode=solo&e2e=1&debug&seed=22&draft=off', 568, 320)
  await page.waitForFunction(() => window.__world?.tick > 5, null, { timeout: 90000 })
  await page.evaluate(() => {
    const me = window.__world.entities.find((e) => e.playerCtl)
    me.playerCtl.draft = { offer: ['shock', 'heavy', 'tether'], cursor: 2, until: window.__world.tick + 590, held: 7 }
  })
  const card = page.locator('.draft-card[data-mod-id="tether"]')
  await card.waitFor()
  await page.waitForTimeout(500)
  await page.screenshot({ path: join(OUT, 'card-568.png') })
  const cut = await card.evaluate((e) => [e, ...e.querySelectorAll('*')].some((k) => k.scrollWidth > k.clientWidth + 1 && getComputedStyle(k).display !== 'inline'))
  check(!cut, 'the card has room for its words on the least glass', cut)
  check(/Hurt one, hurt both/.test(await card.textContent()), 'and says what it does', await card.textContent())
  await page.close()
}

const FLOORS = { boards: '-', floor: '.', plating: '%', grass: ',', tiles: '+', grate: 'x', bog: '~', hall: '=' }
const page = await open('mode=solo&e2e=1&debug&world=@inline', 1280, 720)
await page.addStyleTag({ content: '#ui, #ui * { visibility: hidden !important }' })
for (const [name, tile] of Object.entries(FLOORS)) {
  console.log(`floor: ${name}`)
  const w = structuredClone(fixture)
  w.level.rows = w.level.rows.map((r) => r.replace(/\./g, tile))
  await page.evaluate(() => { window.__until = undefined; window.__held = false })
  await page.waitForFunction(() => typeof window.__loadWorld === 'function')
  await page.evaluate((j) => window.__loadWorld(j), w)
  await page.waitForFunction(() => window.__world?.entities.some((e) => e.archetype === 'brute'))
  await page.evaluate(() => {
    const w = window.__world
    const me = w.entities.find((e) => e.playerCtl)
    const proto = w.entities.filter((e) => e.kind === 'npc')
    const put = (e, x, y) => { delete e.ai; e.pos = { x, y }; e.prevPos = { x, y }; e.vel = { x: 0, y: 0 } }
    put(proto[0], 7.5, 6.5)
    put(proto[1], 13.1, 6.7)
    put(proto[2], 10.5, 6.6)
    put(proto[3], 9, 5.6)
    put(proto[4], 11.8, 7.4)
    me.pos = { x: 10, y: 9.4 }
    me.prevPos = { ...me.pos }
    window.__cast = proto.map((e) => e.id)
    window.__zoom?.(2.2, true)
    window.__until = () => true
  })
  await page.waitForTimeout(900)
  for (const [what, a, b, hurt] of [['mark', 0], ['near', 0, 2], ['carries', 0, 2, true], ['far', 0, 1]]) {
    await page.evaluate(([a, b, hurt]) => {
      const w = window.__world
      const id = window.__cast
      for (const e of w.entities) if (e.status) e.status.hitFlashUntil = 0
      if (hurt) w.byId.get(id[b]).status.hitFlashUntil = w.tick + 60
      w.entities.find((e) => e.playerCtl).playerCtl.tether = { a: id[a], ...(b !== undefined && { b: id[b] }), until: w.tick + 100 }
    }, [a, b, hurt])
    await page.waitForTimeout(250)
    const png = await page.screenshot({ path: join(OUT, `floor-${name}-${what}.png`) })
    const n = await violet(page, png)
    check(n > 100, `${what} (${n} px)`, n)
  }
}
check(page.errs.length === 0, 'no page errors', page.errs)
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all good')
process.exit(failures ? 1 : 0)
