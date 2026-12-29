// "HEY! I'M STILL PLAYING!" Two controllers on one TV, and player one goes down. The unit
// tests (app/sofa.test.ts, ui/sofaFall.test.ts) hold the rules; here it happens.
//
//   • player one falls: no card, no dark; a line in their corner says so and counts
//   • player two runs off: the camera goes along, and an arrow points back at the body
//   • player two shoots, and it counts; player one mashing buttons starts nothing over
//   • player two comes back and gets them up: the corner is as it was
//   • both down: the run is over, now the card comes, and player two can press it
//   • player one out for good: a line, then a seat beside them, and the menu still opens
//
// Run: ./e2e/run-sofa-fall.sh   (own port + own-server verification)
// Pictures and the films land in $E2E_OUT/sofa-fall/.

import { chromium } from 'playwright'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { muxVideo, OUT as FILMS } from './lib.mjs'
import { PADS } from './pads.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4998'
const OUT = join(FILMS, 'sofa-fall')
mkdirSync(OUT, { recursive: true })

let failures = 0
const check = (what, got, want) => {
  const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want)
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok' : 'FAIL'} — ${what}: ${JSON.stringify(got)}${ok || typeof want === 'function' ? '' : `, wanted ${JSON.stringify(want)}`}`)
  if (!ok) failures++
}

/** Runs in the page: whom there is, and what the glass says. */
const HELPERS = () => {
  for (const e of world.entities) if (e.ai) e.dead = true
  world.mode = 'normal'
  world.revivesLeft = 9
  const slot = (n) => world.entities.find((e) => e.playerCtl?.playerId === n)
  const shown = (q) => {
    const e = document.querySelector(q)
    const r = e?.getBoundingClientRect()
    return r?.width ? { text: e.innerText.replace(/\s+/g, ' ').trim(), l: r.left, t: r.top, r: r.right, b: r.bottom } : null
  }
  window.slot = slot
  window.put = (n, x, y = 21.5) => Object.assign(slot(n), { pos: { x, y }, prevPos: { x, y } })
  window.fell = (n) => sporefall.verb(`kill ${slot(n).id}`)
  window.glass = () => ({
    card: shown('#headline')?.text ?? null,
    corner: shown('[data-role="fall"]')?.text ?? null,
    kit: !!shown('#kit'),
    seat: shown('[data-role="seat-bar"]')?.text ?? null,
    paused: [...document.querySelectorAll('button')].some((b) => b.offsetParent && /^Resume$/.test(b.textContent)),
    arrows: [...document.querySelectorAll('div')].filter((e) => !e.children.length && /^P\d.* · \d+m$/.test(e.textContent) && e.getBoundingClientRect().width).map((e) => e.textContent.split(' · ')[0]),
  })
  /** What the line in the corner lies on, of what else is written there or stands there. */
  window.under = () => {
    const at = shown('[data-role="fall"]')
    const meets = (a, b) => a && b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b
    const body = (n) => {
      const e = slot(n)
      if (!e) return null
      const { x, y } = window.__project(e.pos.x, e.pos.y)
      return { l: x - 14, t: y - 40, r: x + 14, b: y + 6 }
    }
    const all = { chip: shown('[data-mission-chip]'), strip: shown('[data-role="floor-modifier"]'), arrow: shown('[data-mission-marker="edge"]'), 'player two': body(1) }
    const out = Object.entries(all).filter(([, b]) => meets(at, b)).map(([n]) => n)
    if (at && (at.l < 0 || at.t < 0 || at.r > innerWidth || at.b > innerHeight)) out.push('the edge of the screen')
    return out
  }
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const only = process.env.ONLY
const scene = async (name, viewport, pads, play) => {
  if (only && only !== name) return
  console.log(name)
  const videoDir = join(OUT, `video-${name}`)
  rmSync(videoDir, { recursive: true, force: true })
  const ctx = await browser.newContext({ viewport, recordVideo: { dir: videoDir, size: viewport } })
  await ctx.addInitScript(PADS)
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?mode=solo&debug&e2e=1&draft=off&scenario=armed&floor=1&seed=1`)
  await page.waitForFunction(() => window.world?.tick > 25, null, { timeout: 90000 })
  await page.evaluate(HELPERS)
  await page.evaluate((k) => window.plugIn(k), pads)
  for (let i = 0; i < pads; i++)
    for (const on of [true, false]) {
      await page.evaluate(([i, on]) => window.press(i, 0, on), [i, on])
      await page.waitForTimeout(300)
    }
  let n = 0
  await play({
    page,
    wait: (ms) => page.waitForTimeout(ms),
    shot: (label) => page.screenshot({ path: join(OUT, `${name}-${++n}-${label}.png`) }),
    glass: () => page.evaluate(() => window.glass()),
    fell: (slot) => page.evaluate((s) => window.fell(s), slot),
    put: (slot, x, y) => page.evaluate(([s, x, y]) => window.put(s, x, y), [slot, x, y]),
    /** Hold a pad's sticks (move, then aim) and a button for so long, and watch every frame. */
    hold: (pad, [mx, my, ax = 0, ay = 0], ms, button) =>
      page.evaluate(
        async ([pad, axes, ms, button]) => {
          window.__pads[pad].axes = axes
          if (button !== undefined) window.press(pad, button, true)
          const [seen, start] = [[], performance.now()]
          while (performance.now() - start < ms) {
            await new Promise(requestAnimationFrame)
            const two = window.slot(1)
            seen.push({ ...window.glass(), two: two && window.__project(two.pos.x, two.pos.y - 0.4), under: window.under() })
          }
          window.__pads[pad].axes = [0, 0, 0, 0]
          if (button !== undefined) window.press(pad, button, false)
          return seen
        },
        [pad, [mx, my, ax, ay], ms, button],
      ),
  })
  check('no page errors', errs, [])
  await page.close()
  await ctx.close()
  muxVideo(join('sofa-fall', name), videoDir)
}
const inside = ({ width: w, height: h }) => (p) => p && p.x > 16 && p.x < w - 16 && p.y > 16 && p.y < h - 16
const all = (seen, f) => seen.filter((s) => !f(s)).length
const UP_AGAIN = /^P1 is back up in \d+s Sooner, if P2 gets to them$/

/** From the first fall to the last, on any screen. */
const evening = (viewport) => async ({ page, wait, shot, glass, fell, put, hold }) => {
  await put(0, 30)
  await put(1, 33)
  await wait(4000) // P2 came in a few rooms away: let the camera come closer first
  const before = await glass()
  check('both up: no card, no line', [before.card, before.corner, before.kit], [null, null, true])
  await shot('both-up')

  await fell(0)
  await wait(400)
  const down = await glass()
  check('player one falls: no card', down.card, null)
  check('their corner says so, and counts', down.corner, (s) => UP_AGAIN.test(s))
  check('and shows none of their things meanwhile', down.kit, false)
  await shot('player-one-down')

  const mutant = await page.evaluate(() => {
    const two = window.slot(1)
    const known = new Set(world.entities.map((e) => e.id))
    sporefall.verb(`spawn npc mutant ${two.pos.x + 5} ${two.pos.y}`)
    const m = world.entities.find((e) => !known.has(e.id))
    Object.assign(m, { speed: 0 })
    m.health.hp = m.health.max = 9999
    m.ai.dormant = true
    return m.id
  })
  const fight = await hold(1, [0, 0, 1, 0], 2500, 7)
  check('player two shoots, and it counts', await page.evaluate((id) => 9999 - world.entities.find((e) => e.id === id).health.hp, mutant), (hurt) => hurt > 0)
  check('nothing over the fight, on every frame', all(fight, (s) => !s.card), 0)
  await shot('player-two-fights')
  await page.evaluate((id) => (world.entities.find((e) => e.id === id).dead = true), mutant)

  const tick = await page.evaluate(() => [world.tick, world.seed ?? 0])
  for (let i = 0; i < 6; i++) for (const on of [true, false]) await page.evaluate((on) => [0, 9].forEach((b) => b === 0 && window.press(0, b, on)), on).then(() => wait(120))
  check('player one mashes A: the run goes on', await page.evaluate((t) => [world.tick > t[0], !!window.slot(0).playerCtl.downed], tick), [true, true])

  // The fall lasts thirty seconds, and a walk to the far end takes some of them.
  await page.evaluate(() => (window.slot(0).playerCtl.downed.bleedTicks = 900))
  await put(0, 8)
  await put(1, 30)
  await wait(2500)
  const away = await hold(1, [1, 0], viewport.width > 900 ? 9000 : 4500)
  check('player two runs off: in the picture on every frame', all(away, (s) => inside(viewport)(s.two)), 0)
  check('and an arrow points back at the body', away.at(-1).arrows, ['P1 DOWN'])
  check('the line lies on nothing, on every frame', [...new Set(away.flatMap((s) => s.under))], [])
  await shot('far-from-the-body')

  await put(1, 9)
  await wait(700)
  const hand = await glass()
  check('player two stands beside them', hand.corner, 'P1 is down P2 is getting them up')
  await shot('a-hand')
  await wait(3200)
  const up = await glass()
  check('and they are up, with their things', [up.card, up.corner, up.kit], [null, null, true])

  await fell(0)
  await wait(300)
  // Player two is still hammering when it gets them, and has not heard yet afterwards.
  const press = (pad, on) => page.evaluate(([pad, on]) => window.press(pad, 0, on), [pad, on])
  let hammering = true
  const thumb = (async () => {
    while (hammering) for (const on of [true, false]) await press(1, on).then(() => wait(90))
  })()
  await wait(400)
  await fell(1)
  await wait(1500)
  const both = await glass()
  check('both down: the run is over, and now the card', [both.card, both.corner], ['YOU GOT ROLLED', null])
  await shot('both-down')

  hammering = false
  await thumb
  check('player two hammered on: that started nothing', (await glass()).card, 'YOU GOT ROLLED')
  await wait(1200)
  for (const on of [true, false]) await press(1, on).then(() => wait(150))
  await wait(1200)
  const next = await glass()
  check('then player two presses "Run it back", and both play', [next.card, next.corner, await page.evaluate(() => [0, 1].map((n) => !!window.slot(n)))], [null, null, [true, true]])
  await shot('and-again')
}

const TV = { width: 1280, height: 720 }
await scene('tv', TV, 2, evening(TV))
const PHONE = { width: 740, height: 360 }
await scene('phone', PHONE, 2, evening(PHONE))

await scene('for-good', TV, 2, async ({ page, wait, shot, glass, fell, put, hold }) => {
  await put(0, 30)
  await put(1, 34)
  await wait(4000)
  await page.evaluate(() => (world.revivesLeft = 0))
  await fell(0)
  await wait(500)
  const out = await glass()
  check('player one is out for good: a line and no card', [out.card, out.corner], [null, 'P1 is out Back on the next floor'])
  await shot('out-for-good')
  await page.keyboard.press('Escape')
  await wait(400)
  check('the menu opens', (await glass()).paused, true)
  await page.keyboard.press('Escape')
  await wait(200)
  const seen = await hold(1, [0.6, 0], 5000)
  check('no card at any moment', all(seen, (s) => !s.card), 0)
  check('then a seat beside them', seen.at(-1).seat, (s) => /P2/.test(s ?? ''))
  await shot('beside')
  await fell(1)
  await wait(1500)
  check('the last one falls: the run is over, and says so', (await glass()).card, 'YOU GOT ROLLED')
  await shot('the-end')
})

await browser.close()
console.log(failures ? `\n${failures} FAILED` : '\nall ok')
process.exit(failures ? 1 : 0)
