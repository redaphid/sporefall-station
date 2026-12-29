// He comes round the corner, the station says his name, and he is behind it.
//
// "Mireclaw Alpha" in letters taller than you, for the two and a half seconds in which
// you would like to know what that is and which way it walks.
//
//   • his name lies neither on him nor on anybody of you, wherever you all stand
//   • nor on his bar, the mission or your health, and it is on the glass
//   • a message said meanwhile goes round it, and a hint about a button makes room for that
//   • with nobody there it stands where it always did
//   • and once for real: you walk into his room and he sees you
//
//   E2E_CHROMIUM=... [BASE_URL=http://127.0.0.1:4173] [ONLY=television] node e2e/his-own-title.mjs

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(process.env.E2E_OUT ?? new URL('./output', import.meta.url).pathname, 'his-own-title')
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
    const him = world.entities.find((e) => e.id === window.boss)
    if (him) {
      // As tall as he is drawn (render/art.ts), from the feet up.
      const a = __renderedProject(him.pos.x, him.pos.y)
      const b = __renderedProject(him.pos.x + 1, him.pos.y)
      const tile = Math.hypot(b.x - a.x, b.y - a.y)
      feet.push({ l: (a.x - tile * 0.5) * scale, t: (a.y - tile * 1.9) * scale, r: (a.x + tile * 0.5) * scale, b: (a.y + tile * 0.25) * scale, boss: true })
    }
    return { name: inked('boss-card'), toast: inked('toast'), feet, huds }
  }
}
/** The one long hint, the way it stands with a controller's "Back" on it. */
const hinted = () => {
  const el = document.querySelector('[data-role=trick]')
  return !!el && el.style.display === 'flex' && getComputedStyle(el).visibility !== 'hidden' && /throw/.test(el.textContent)
}
const meets = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b

const SCREENS = [
  ['television', { width: 1920, height: 1080 }],
  ['laptop', { width: 1280, height: 720 }],
  ['phone', { width: 852, height: 393, touch: true }],
  ['least phone', { width: 568, height: 320, touch: true }],
]
/** Him, and player two, in tiles from player one. */
const ROOM = [[[1, -5], [4, 2]], [[3, -4], [-3, 1]], [[-2, -3], [2, -2]], [[0, -7], [3, 3]], [[5, -2], [0, -4]], [[-6, 3], [1, 5]], [[9, 0], [-9, 0]]]
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME, ...(/^https:/.test(BASE) && process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {}) })
const open = async ({ width, height, touch = false }, query) => {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.addInitScript(PAGE)
  // They know how to roll and what a grenade is for: only the long hint is left to say.
  await page.addInitScript(() => localStorage.setItem('sporefall.tricks', JSON.stringify({ v: 1, pad: { roll: 5, grenade: 5 } })))
  await page.goto(`${BASE}/?mode=solo&draft=off&e2e=1&${query}`)
  await page.waitForFunction(() => window.world?.tick > 40 && window.__renderedProject, null, { timeout: 90000 })
  return { context, page, errors }
}

for (const [name, size] of SCREENS) {
  if (process.env.ONLY && process.env.ONLY !== name) continue
  console.log(name)
  const { width, height } = size
  const { context, page, errors } = await open(size, 'seed=7&scenario=armed&floor=3')
  const file = name.replaceAll(' ', '-')
  const shot = (p, what) => p.screenshot({ path: join(OUT, `${file}-${what}.png`) })
  await page.evaluate(() => {
    const him = world.entities.find((x) => x.ai)
    window.boss = him.id
    Object.assign(him, { archetype: 'boss', ai: undefined, health: { hp: 900, max: 900, iframes: 0 } })
    quiet()
    listen()
  })
  for (const i of [0, 1]) for (const on of [true, false]) {
    await page.evaluate(([i, on]) => pad(i, 0, on), [i, on])
    await page.waitForTimeout(150)
  }
  await page.waitForFunction(() => body(1), null, { timeout: 10000 })
  await page.evaluate(() => {
    quiet()
    const [me, him] = [body(0), world.entities.find((e) => e.id === boss)]
    window.at = { x: me.pos.x - 9, y: me.pos.y }
    window.spots = [[0, 0], [30, 0], [2, 0]]
    // Only a picture: they stand where they are put, wall or no wall.
    const hold = () => {
      for (const [k, e] of [me, him, body(1)].entries()) {
        Object.assign(e.pos, { x: at.x + spots[k][0], y: at.y + spots[k][1] })
        Object.assign(e.prevPos ?? {}, e.pos)
        e.health.hp = e.health.max
      }
      requestAnimationFrame(hold)
    }
    hold()
  })
  const enter = async (more = []) => {
    await page.evaluate((more) => [{ type: 'bossReveal', entityId: boss, x: 1, y: 1, maxHp: 900 }, ...more].forEach(floorSays), more)
    await page.waitForFunction(() => where().name, null, { timeout: 8000 })
    await page.waitForTimeout(450) // it grows for a third of a second
    return page.evaluate(() => where())
  }
  const hush = () => page.waitForFunction(() => !where().name && !where().toast, null, { timeout: 15000 })
  await page.waitForTimeout(1200)
  const alone = await enter() // he is far off, and they stand in the middle
  await shot(page, 'nobody')
  await hush()
  const bad = { under: [], onto: [], off: [], toast: [] }
  let moved = 0
  for (const [i, [him, two]] of ROOM.entries()) {
    await page.evaluate((to) => (window.spots = to), [[0, 0], him, two])
    await page.waitForTimeout(1200)
    const s = await enter([{ type: 'doorsReleased', count: 11 }])
    await shot(page, i)
    if (Math.abs(s.name.t - alone.name.t) > 2) moved++
    const [under, onto] = [s.feet.filter((f) => meets(f, s.name)), Math.abs(s.name.t - alone.name.t) > 2 ? s.huds.filter((b) => meets(b, s.name)) : []]
    if (under.length) bad.under.push([i, under.map((f) => (f.boss ? 'him' : 'you')), s.name, s.feet])
    if (onto.length) bad.onto.push([i, s.name, onto])
    if (s.name.l < 0 || s.name.t < 0 || s.name.r > width || s.name.b > height) bad.off.push([i, s.name])
    if (!s.toast || meets(s.toast, s.name) || s.huds.some((b) => meets(b, s.toast))) bad.toast.push([i, s.toast, s.name, s.huds.filter((b) => s.toast && meets(b, s.toast))])
    await hush()
  }
  // Once more down there, with something new in the bag and the station telling what to do with it.
  await page.evaluate((to) => (window.spots = to), [[0, 0], ...ROOM[5]])
  await page.evaluate(() => body(0).loadout.inventory.push({ itemId: 'molotov', qty: 2 }))
  const told = await page.waitForFunction(hinted, null, { timeout: 40000 }).then(() => true, () => false)
  const both = await enter([{ type: 'doorsReleased', count: 11 }])
  await shot(page, 'hint')
  const still = both.huds.some((b) => b.who === 'trick')
  check(told && still && both.toast && !both.huds.some((b) => meets(b, both.toast)), 'nor with a long hint in its way: the hint makes room', [told, still, both.toast, both.huds])
  check(bad.under.length === 0, `seven ways to meet him, and his name is on nobody (${moved} times somewhere else than usual)`, bad.under)
  check(bad.onto.length === 0 && bad.off.length === 0, 'nor on his bar or your health, and it is on the glass', [bad.onto, bad.off])
  check(bad.toast.length === 0, 'and the message of the doors goes round it, and not onto anybody’s health', bad.toast)
  check(errors.length === 0, 'no errors', errors)
  await context.close()

  // For real: into his room, and he looks up.
  const real = await open(size, 'seed=11&scenario=armed&floor=1')
  await real.page.evaluate(() => {
    const him = world.entities.find((e) => e.archetype === 'boss')
    window.boss = him.id
    const { level } = world
    const free = (x, y) => [-1, 0, 1].every((a) => [-1, 0, 1].every((b) => !level.solid[(Math.floor(y) + b) * level.w + Math.floor(x) + a]))
    const [x, y] = [[0, 4], [1, 4], [-1, 4], [2, 3], [-2, 3], [0, 3], [3, 2], [-3, 2], [4, 0], [-4, 0]].map(([a, b]) => [him.pos.x + a, him.pos.y + b]).find(([x, y]) => free(x, y))
    const me = body(0)
    for (const q of [me.pos, me.prevPos]) if (q) Object.assign(q, { x, y })
    me.health.hp = me.health.max = 900
    world.mission.bossRevealed = true // not before the picture has come after you
    him.status = { ...him.status, stun: 60 }
  })
  await real.page.waitForTimeout(1500)
  await real.page.evaluate(() => (world.mission.bossRevealed = false))
  const met = await real.page.waitForFunction(() => where().name, null, { timeout: 15000 }).then(() => true, () => false)
  await real.page.waitForTimeout(450)
  const s = await real.page.evaluate(() => where())
  await shot(real.page, 'for-real')
  check(met && !!s.name && !s.feet.some((f) => meets(f, s.name)), 'for real: his name, him, and you', s)
  check(real.errors.length === 0, 'no errors there either', real.errors)
  await real.context.close()
}
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all good')
process.exit(failures ? 1 : 0)
