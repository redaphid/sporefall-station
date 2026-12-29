// Somebody told their phone, long ago, to please keep still. The barrel does not know.
//
// A real page on a phone that asks for less motion, and on one that does not; read off
// where the picture was really drawn on each frame (__renderedProject), shake and all.
//
//   • the phone asks: a barrel beside you goes up and the picture does not move by a hair
//   • tap the goal: it is there on the next frame, and you are back on the next
//   • the mark over it and the ring round it stand
//   • the phone changes its mind while you play: it shakes again, and flies again
//   • the switch in the settings: found by a thumb on every glass, wins over the phone,
//     and is still there after a reload
//   • thrown in the middle of a shake, of a flight and of an alarm
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=<screen>] node e2e/steady-picture.mjs

import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'steady-picture')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}`)
  if (!ok) failures++
}

const HELPERS = () => {
  const me = () => world.entities.find((e) => e.playerCtl)
  const { level } = world
  const bare = (x, y) => [-1, 0, 1].every((a) => [-1, 0, 1].every((b) => !level.solid[(y + b) * level.w + x + a]))
  /** The open floor nearest to a place: ground on it and on all sides. */
  const open = (x, y) => {
    let best
    for (let ty = 1; ty < level.h - 1; ty++) for (let tx = 1; tx < level.w - 1; tx++) if (bare(tx, ty) && !(best?.[2] <= Math.hypot(tx + 0.5 - x, ty + 0.5 - y))) best = [tx + 0.5, ty + 0.5, Math.hypot(tx + 0.5 - x, ty + 0.5 - y)]
    return best.slice(0, 2)
  }
  window.goal = { x: level.exit.x + 0.5, y: level.exit.y + 0.5 }
  /** Nobody else about, the job done, and one player who can take it, standing there. */
  window.stand = (x, y) => {
    for (const e of world.entities) if (!e.playerCtl) e.dead = true
    Object.assign(world.mission, { complete: true, exitUnlocked: true })
    Object.assign(me().health, { hp: 9000, max: 9000 })
    __verb(`teleport ${me().id} ${open(x, y).join(' ')}`)
  }
  // What we do has to fall inside a tick: whatever happened before it began is forgotten.
  const due = []
  let bangs = 0
  world.events = new Proxy([...world.events], {
    set: (all, k, v) => ((all[k] = v), (bangs += v?.type === 'explosion'), k === 'length' && v === 0 && due.splice(0).forEach((act) => act()), true),
  })
  const frame = () => new Promise(requestAnimationFrame)
  const put = (what, x, y, more) => Object.assign(world.byId.get(JSON.parse(__verb(`spawn ${what} ${x} ${y}`)).id), more)
  /** Set off a barrel by a real shot, too far off to push you and near enough to shake you. How far the floor stood from where it
   * belongs on each frame of the next second, and how many blasts there were. */
  window.blast = async (then) => {
    const [x, y] = open(me().pos.x + 7 * Math.sign(level.w / 2 - me().pos.x), me().pos.y)
    const at = () => __renderedProject(goal.x, goal.y)
    await frame()
    const home = at()
    bangs = 0
    put('interactable barrel', x, y, { health: { hp: 15, max: 15, iframes: 0 }, flammable: true })
    due.push(() => put('projectile bullet', x, y - 0.1, { vel: { x: 0, y: 1 }, projectile: { ownerId: 0, damage: 40, ttl: 20 } }))
    let most = 0
    const path = []
    for (const end = performance.now() + 1000; performance.now() < end; ) {
      await frame()
      const now = at()
      path.push(+Math.hypot(now.x - home.x, now.y - home.y).toFixed(3))
      most = Math.max(most, Math.hypot(now.x - home.x, now.y - home.y))
      if (then && path.at(-1) > 2) {
        then()
        then = undefined
        window.thrown = path.length
      }
    }
    window.path = path
    return { px: +most.toFixed(3), bangs }
  }
  /** How far it wandered about the page in `ms`. */
  window.wander = async (sel, ms = 1700) => {
    const [xs, ys] = [[], []]
    for (const end = performance.now() + ms; performance.now() < end; ) {
      await frame()
      const r = document.querySelector(sel).getBoundingClientRect()
      if (r.width) (xs.push(r.left, r.right), ys.push(r.top, r.bottom))
    }
    if (!xs.length) return 'not there'
    const spread = (all) => Math.max(...all.filter((_, i) => i % 2 === 0)) - Math.min(...all.filter((_, i) => i % 2 === 0))
    return +(spread(xs) + spread(ys)).toFixed(2)
  }
  /** Tap the goal in the list, and say how far from the middle of the glass it was drawn,
   * in tiles, on the frame before it and those that follow. `then` happens as soon as the
   * picture is on its way: `at` is the last frame before that. */
  window.lookThere = async (frames = 12, then) => {
    if (!document.querySelector('[data-locate]')?.offsetParent) document.querySelector('[data-mission-chip]').click()
    await frame()
    const row = [...document.querySelectorAll('[data-objective]')].find((r) => r.querySelector('[data-locate]') && r.dataset.state === 'active')
    const out = []
    for (let i = -1; i < frames; i++) {
      if (i === 0) row.click()
      if (then && out[0] - out.at(-1) >= 0.2) (then(), (then = undefined), (out.thrown = i))
      await frame()
      const [p, q, c] = [__renderedProject(goal.x, goal.y), __renderedProject(goal.x + 1, goal.y), __renderedCentre()]
      out.push(+(Math.hypot(p.x - c.x, p.y - c.y) / Math.hypot(q.x - p.x, q.y - p.y)).toFixed(1))
    }
    return { far: out, at: out.thrown }
  }
  window.__renderedCentre = () => {
    const r = document.querySelector('canvas').getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }
  /** The switch, thrown as a thumb would leave it, with no thumb in the way of the picture. */
  window.flick = () => document.querySelector('#steady').click()
  /** How red a picture is, all over. */
  window.redness = async (png) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob())
    const c = new OffscreenCanvas(64, 32).getContext('2d')
    c.drawImage(img, 0, 0, 64, 32)
    const { data } = c.getImageData(0, 0, 64, 32)
    let sum = 0
    for (let i = 0; i < data.length; i += 4) sum += data[i] - (data[i + 1] + data[i + 2]) / 2
    return +(sum / (data.length / 4)).toFixed(1)
  }
  Math.random = () => 1 // the shake throws dice; let it always throw as far as it can
}

const SCREENS = [
  ['phone', { width: 852, height: 393 }, true],
  ['small phone', { width: 568, height: 320 }, true],
  ['television', { width: 1920, height: 1080 }, false],
].filter(([name]) => !process.env.ONLY || name === process.env.ONLY)

const paths = {}
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME })
for (const [name, viewport, touch] of SCREENS) {
  console.log(name)
  const page = await (await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, reducedMotion: 'reduce' })).newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const shot = (what) => page.screenshot({ path: join(OUT, `${name.replace(' ', '-')}-${what}.png`) })
  const board = async () => {
    await page.goto(`${BASE}/?mode=solo&seed=22&floor=1&draft=off&debug&e2e=1`)
    await page.waitForFunction(() => window.world?.tick > 20, null, { timeout: 60000 })
    await page.evaluate(HELPERS)
  }
  /** Beside the exit, which is the goal now; or at the other end of the deck. */
  const near = async () => (await page.evaluate(() => stand(goal.x + 3, goal.y + 1)), await page.waitForTimeout(2500))
  const away = async () => (await page.evaluate(() => stand(world.level.w - goal.x, world.level.h - goal.y)), await page.waitForTimeout(2500))
  const moves = async (still, why) => {
    await near()
    const { px, bangs } = await page.evaluate(() => blast())
    check(bangs === 1 && (still ? px === 0 : px > 3), `${why}: a barrel beside you, and the picture ${still ? 'does not move by a hair' : 'jumps'}`, { px, bangs })
    ;(paths[name] ??= {})[why] ??= await page.evaluate(() => path)
    const mark = await page.evaluate(() => wander('[data-mission-marker=target]'))
    check(still ? mark === 0 : mark > 3, `${why}: the mark over the goal ${still ? 'stands' : 'bobs'}`, mark)
    await away()
    const { far: seen } = await page.evaluate(() => lookThere())
    // The exit lies at the edge of the deck, so it never comes to the very middle.
    const [before, first, last] = [seen[0], seen[1], seen.at(-1)]
    check(before - last > 1 && (still ? first === last : first - last > 1), `${why}: tap the goal, and ${still ? 'you are there' : 'you fly there'}`, seen)
    await page.waitForTimeout(still ? 200 : 800)
    const ring = await page.evaluate(() => wander('[data-mission-marker=ring]', 1200))
    check(still ? ring === 0 : ring > 5, `${why}: the ring round it ${still ? 'stands' : 'breathes'}`, ring)
  }

  await board()
  await moves(true, 'the phone asks')
  await shot('there')

  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await moves(false, 'it changes its mind')

  // And now the switch, by hand.
  const press = async (sel) => {
    const el = page.locator(sel)
    await el.scrollIntoViewIfNeeded()
    const r = await el.boundingBox()
    const hit = await page.evaluate(([x, y, sel]) => document.elementFromPoint(x, y)?.closest('label, button')?.contains(document.querySelector(sel)) ?? false, [r.x + r.width / 2, r.y + r.height / 2, sel])
    await (touch ? page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2) : page.mouse.click(r.x + r.width / 2, r.y + r.height / 2))
    return { hit, size: [r.width, r.height].map(Math.round) }
  }
  await press('button[aria-label="Settings"]')
  const got = await press('#steady')
  const row = await page.evaluate(() => {
    const [panel, label] = [document.querySelector('.sf-settings'), document.querySelector('#steady').closest('label')]
    const [p, l] = [panel.getBoundingClientRect(), label.getBoundingClientRect()]
    return { checked: document.querySelector('#steady').checked, ripples: document.querySelector('#fx').disabled, inside: l.left >= p.left && l.right <= p.right && l.top >= p.top - 1 && l.bottom <= p.bottom + 1, sideways: panel.scrollWidth > panel.clientWidth, onGlass: p.top >= 0 && p.bottom <= innerHeight && p.left >= 0 && p.right <= innerWidth }
  })
  check(got.hit && row.checked && row.ripples && row.inside && !row.sideways && row.onGlass, 'the switch is found and thrown', { ...got, ...row })
  await shot('switch')
  await press('button[aria-label="Settings"]')
  await moves(true, 'chosen')
  await board()
  await near()
  const again = await page.evaluate(() => blast())
  check(again.px === 0 && again.bangs === 1, 'and kept, after a reload', again)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await press('button[aria-label="Settings"]')
  await press('#steady')
  await press('button[aria-label="Settings"]')
  await near()
  const wild = await page.evaluate(() => blast())
  check(wild.px > 3 && wild.bangs === 1, 'the other way round too: they want it to move, whatever the phone says', wild)

  // In the middle of things: the switch is off here, whatever the phone says.
  await near()
  const shaken = await page.evaluate(async () => ({ ...(await blast(flick)), after: path.slice(thrown + 1) }))
  check(shaken.px > 2 && shaken.after.length > 3 && shaken.after.every((px) => px === 0), 'thrown in the middle of a shake: it is over', shaken)
  await page.evaluate(() => flick())
  await away()
  const { far, at } = await page.evaluate(() => lookThere(14, flick))
  check(far[at] - far[at + 2] > 1 && new Set(far.slice(at + 2)).size === 1, 'thrown in the middle of a flight: you are there', { far, at })
  await near()
  const red = async () => {
    const all = []
    for (let i = 0; i < 6; i++) {
      all.push(await page.evaluate((png) => redness(png), (await page.screenshot()).toString('base64')))
      await page.waitForTimeout(150)
    }
    return Math.max(...all)
  }
  const calm = await red()
  await page.evaluate(() => void (world.mission.alertTick = world.tick))
  const still = await red()
  const jump = await page.evaluate(async () => {
    const at = () => __renderedProject(goal.x, goal.y)
    const home = at()
    flick()
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame)
    return +Math.hypot(at().x - home.x, at().y - home.y).toFixed(2)
  })
  const loud = await red()
  check(jump === 0 && still > calm + 3 && loud > calm + 3, 'off again during an alarm: the light goes round either way, and nothing jumps', { calm, still, loud, jump })
  const after = await page.evaluate(() => blast())
  check(after.px > 3, 'and the next barrel shakes it again', after)
  check(!errors.length, 'no errors', errors)
  await page.context().close()
}
await browser.close()
writeFileSync(join(OUT, 'paths.json'), JSON.stringify(paths))
console.log(failures ? `${failures} FAILED` : 'all good')
process.exit(failures ? 1 : 0)
