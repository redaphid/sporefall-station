// Two on one sofa, and the station has something to say.
//
// The camera looks between them, so neither stands in the middle of the picture, and the
// big news used to lie right across whoever was a little above it.
//
//   • wherever they stand, no announcement and no message hides one of them
//   • it does not lie on anybody's health, the mission or the other words instead
//   • with nobody in the way it stands where it always did, and so it does for one alone,
//     but for the edge of the deck, where the camera stops and they walk on
//   • it is all on the glass
//
//   E2E_CHROMIUM=... [BASE_URL=http://127.0.0.1:4173] [ONLY=television] node e2e/news-past-the-sofa.mjs

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(process.env.E2E_OUT ?? new URL('./output', import.meta.url).pathname, 'news-past-the-sofa')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
  if (!ok) failures++
}

const PAGE = () => {
  const pads = [null, null, null, null]
  const button = (on) => ({ pressed: on, touched: on, value: on ? 1 : 0 })
  navigator.getGamepads = () => pads
  window.pad = (i, b, on) => {
    pads[i] ??= { id: `odile and bram ${i}`, index: i, mapping: 'standard', connected: true, timestamp: 1, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => button(false)) }
    if (b !== undefined) pads[i].buttons[b] = button(on)
  }
  window.body = (slot) => world.entities.find((e) => e.playerCtl?.playerId === slot)
  window.quiet = () => {
    for (const e of world.entities) if (e.ai) e.dead = true
  }
  const next = []
  window.listen = () =>
    (world.events = new Proxy([...world.events], {
      set: (all, k, v) => ((all[k] = v), k === 'length' && v === 0 && next.splice(0).forEach((e) => all.push(e)), true),
    }))
  window.floorSays = (e) => next.push(e)
  /** Words where they are read, and bodies where they are seen: the picture's own sums. */
  window.where = () => {
    const box = (r) => ({ l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) })
    const inked = (role) => {
      const el = document.querySelector(`[data-role="${role}"]`)
      if (!el || el.style.opacity !== '1') return undefined
      const range = document.createRange()
      range.selectNodeContents(el)
      return { ...box(range.getBoundingClientRect()), says: el.textContent }
    }
    // The page draws a stage of 960 by 540 as large as the glass; the picture counts in stage px.
    const scale = parseFloat(getComputedStyle(document.querySelector('[data-role=banner]')).getPropertyValue('--sf-scale')) || 1
    const feet = [0, 1].flatMap((s) => {
      const p = body(s)
      if (!p || p.dead) return []
      const a = __renderedProject(p.pos.x, p.pos.y)
      const b = __renderedProject(p.pos.x + 1, p.pos.y)
      const tile = Math.hypot(b.x - a.x, b.y - a.y)
      return [{ l: (a.x - tile * 0.3) * scale, t: (a.y - tile * 1.2) * scale, r: (a.x + tile * 0.3) * scale, b: (a.y + tile * 0.3) * scale }]
    })
    const huds = [...document.querySelectorAll('[data-hud-box]')].filter((e) => !e.dataset.glassEdge && e.offsetParent !== null && getComputedStyle(e).opacity !== '0' && getComputedStyle(e).visibility !== 'hidden')
      .map((e) => ({ ...box(e.getBoundingClientRect()), who: e.dataset.role || e.id || e.dataset.hudBox || (e.textContent || '').trim().slice(0, 20) }))
      .filter((b) => b.r > b.l && b.b > b.t)
    return { news: inked('banner'), toast: inked('toast'), feet, huds }
  }
}
const meets = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b

const SCREENS = [
  ['television', { width: 1920, height: 1080 }],
  ['laptop', { width: 1280, height: 720 }],
  ['phone', { width: 852, height: 393, touch: true }],
  ['least phone', { width: 568, height: 320, touch: true }],
]
/** Where player two stands, seen from player one, in tiles. */
const ABOUT = [[0, 5], [4, 5], [-3, 7], [6, 0], [-8, -6], [1, -4], [10, 8], [0, 3]]
const NEWS = [
  { type: 'stationAlert', doorsOpened: 9, hunters: 3 },
  { type: 'lockdown' },
  { type: 'missionComplete' },
]
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME, ...(/^https:/.test(BASE) && process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {}) })

for (const [name, { width, height, touch = false }] of SCREENS) {
  if (process.env.ONLY && process.env.ONLY !== name) continue
  console.log(name)
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.addInitScript(PAGE)
  await page.goto(`${BASE}/?mode=solo&seed=7&scenario=armed&floor=3&draft=off&e2e=1`)
  await page.waitForFunction(() => window.world?.tick > 40 && window.__renderedProject, null, { timeout: 90000 })
  await page.evaluate(() => (quiet(), listen()))
  const frames = (n = 4) => page.evaluate((k) => new Promise((ok) => { const f = () => (k-- ? requestAnimationFrame(f) : ok()); requestAnimationFrame(f) }), n)
  const say = async (e) => {
    await page.evaluate((ev) => floorSays(ev), e)
    await page.waitForFunction(() => where().news, null, { timeout: 8000 })
    return page.evaluate(() => where())
  }
  const hush = () => page.waitForFunction(() => !where().news && !where().toast, null, { timeout: 15000 })

  // One alone: where it always was.
  const alone = await say(NEWS[0])
  check(!alone.feet.some((f) => meets(f, alone.news)), 'one alone reads it over their own head', alone)
  await hush()
  /** What it lies on where it went; its old place is words-apart.mjs's business. */
  const onto = (s) => (Math.abs(s.news.b - alone.news.b) <= 1 ? [] : s.huds.filter((b) => meets(b, s.news)))
  const edge = await page.evaluate(() => {
    const p = body(0)
    window.home = { x: p.pos.x, y: p.pos.y }
    const walk = () => (Object.assign(p.pos, { x: home.x, y: window.walkTo }), Object.assign(p.prevPos ?? {}, p.pos), (window.holding = requestAnimationFrame(walk)))
    window.walkTo = 0.5
    walk()
    return world.level.h
  })
  const lost = []
  for (const y of [0.5, 2, 3.5, 5, edge - 0.5, edge - 3]) {
    await page.evaluate((to) => (window.walkTo = to), y)
    await page.waitForTimeout(500)
    const s = await say(NEWS[1])
    if (y === 2) await page.screenshot({ path: join(OUT, `${name.replaceAll(' ', '-')}-edge.png`) })
    if (s.feet.some((f) => meets(f, s.news)) || onto(s).length) lost.push([y, s.news, s.feet, onto(s)])
    await hush()
  }
  check(lost.length === 0, 'nor at the edges of the deck, where the camera stops', lost)
  await page.evaluate(() => (cancelAnimationFrame(window.holding), (window.walkTo = undefined), Object.assign(body(0).pos, home)))

  for (const i of [0, 1]) {
    await page.evaluate((k) => pad(k, 0, true), i)
    await frames()
    await page.evaluate((k) => pad(k, 0, false), i)
    await frames()
  }
  await page.waitForFunction(() => body(1), null, { timeout: 10000 })
  await page.evaluate(() => quiet())
  const bad = { hidden: [], onto: [], off: [] }
  let [moved, stayed] = [0, 0]
  for (const [i, [dx, dy]] of ABOUT.entries()) {
    await page.evaluate(([x, y]) => {
      const [a, b] = [body(0), body(1)]
      window.at ??= { x: a.pos.x - 9, y: a.pos.y }
      // Only a picture: they stand where they are put, wall or no wall.
      window.hold = () => {
        Object.assign(a.pos, at), Object.assign(a.prevPos ?? {}, at)
        Object.assign(b.pos, { x: at.x + x, y: at.y + y }), Object.assign(b.prevPos ?? {}, b.pos)
        a.health.hp = a.health.max
        b.health.hp = b.health.max
        window.holding = requestAnimationFrame(hold)
      }
      cancelAnimationFrame(window.holding)
      hold()
    }, [dx, dy])
    await page.waitForTimeout(1200)
    const s = await say(NEWS[i % NEWS.length])
    if (i < 3) await page.screenshot({ path: join(OUT, `${name.replaceAll(' ', '-')}-${i}.png`) })
    if (s.feet.some((f) => meets(f, s.news))) bad.hidden.push([dx, dy, s.news, s.feet])
    const on = onto(s)
    if (on.length) bad.onto.push([dx, dy, s.news, on])
    if (s.news.l < 0 || s.news.t < 0 || s.news.r > width || s.news.b > height) bad.off.push([dx, dy, s.news])
    if (i % NEWS.length === 0 && Math.abs(s.news.b - alone.news.b) <= 1) stayed++
    else if (i % NEWS.length === 0) moved++
    await page.evaluate(() => floorSays({ type: 'modPickup', byId: body(0).id, modId: 'frost', stacks: 5, maxed: true }))
    await page.waitForFunction(() => where().toast, null, { timeout: 8000 })
    const t = await page.evaluate(() => where())
    if (t.feet.some((f) => meets(f, t.toast))) bad.hidden.push(['toast', dx, dy, t.toast, t.feet])
    if (t.news && meets(t.news, t.toast)) bad.onto.push(['toast on news', dx, dy, t.toast, t.news])
    await hush()
  }
  check(bad.hidden.length === 0, `eight ways to stand, and nobody is behind the words (${moved} moved, ${stayed} stayed)`, bad.hidden)
  check(bad.onto.length === 0, 'nor do they lie on a readout, or on each other', bad.onto)
  check(bad.off.length === 0, 'and they are on the glass', bad.off)
  check(errors.length === 0, 'no errors', errors)
  await context.close()
}
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all good')
process.exit(failures ? 1 : 0)
