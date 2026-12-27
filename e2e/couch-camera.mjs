// ONE TV, TWO CONTROLLERS: the camera holds everybody who plays on this screen. The
// unit tests (render/couchCamera.test.ts) hold the rules; here two pads walk two
// divers up and down the causeway of a real floor.
//
//   • one player: the camera is where it always was
//   • two walk apart: both stay in the picture, and it only steps back as far as it must
//   • too far: it goes back to the first at the usual size, and the arrow points at the other
//   • they come back: it takes them in again, and comes closer once they stay
//   • one paces over the edge: it does not pump
//   • the first falls for good: it goes to the one still playing
//
// Run: ./e2e/run-couch-camera.sh   (own port + own-server verification)
// Pictures and the film land in $E2E_OUT/couch-camera/.

import { chromium } from 'playwright'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { muxVideo, OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4997'
const OUT = join(FILMS, 'couch-camera')
mkdirSync(OUT, { recursive: true })

let failures = 0
const check = (what, got, want) => {
  const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want)
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok' : 'FAIL'} — ${what}: ${JSON.stringify(got)}${ok || typeof want === 'function' ? '' : `, wanted ${JSON.stringify(want)}`}`)
  if (!ok) failures++
}
const PADS = `
  window.__pads = []
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => window.__pads })
  window.plugIn = (n) => { window.__pads = Array.from({ length: n }, (_, index) => ({
    index, id: 'Sporefall Station Fake Pad (STANDARD GAMEPAD)', mapping: 'standard', connected: true,
    timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
  })) }
  window.press = (pad, i, on) => { window.__pads[pad].buttons[i] = { pressed: on, touched: on, value: on ? 1 : 0 } }
`

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const scene = async (name, viewport, play) => {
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
  await page.evaluate(() => {
    for (const e of window.world.entities) if (e.ai) e.dead = true
    window.players = () => window.world.entities.filter((e) => e.playerCtl)
    /** Put them on the causeway, which runs the whole width of the floor. */
    window.stand = (...xs) => window.players().forEach((p, i) => ((p.pos = { x: xs[i], y: 21.5 }), (p.prevPos = { ...p.pos }), (p.health.hp = p.health.max = 100_000)))
  })
  let n = 0
  await play({
    page,
    shot: (label) => page.screenshot({ path: join(OUT, `${name}-${++n}-${label}.png`) }),
    join: async (pads) => {
      await page.evaluate((k) => window.plugIn(k), pads)
      for (let i = 0; i < pads; i++)
        for (const on of [true, false]) {
          await page.evaluate(([i, on]) => window.press(i, 0, on), [i, on])
          await page.waitForTimeout(300)
        }
    },
    stand: (...xs) => page.evaluate((xs) => window.stand(...xs), xs),
    /** Hold their sticks this way (-1 to 1) for so long, and watch every frame. */
    walk: (sticks, ms) =>
      page.evaluate(
        async ([sticks, ms]) => {
          sticks.forEach((x, i) => (window.__pads[i].axes = [x, 0, 0, 0]))
          const [seen, start] = [[], performance.now()]
          while (performance.now() - start < ms) {
            await new Promise(requestAnimationFrame)
            seen.push({ on: window.players().map((p) => window.__project(p.pos.x, p.pos.y - 0.4)), apart: window.players().reduce((m, p) => Math.max(m, Math.abs(p.pos.x - window.players()[0].pos.x)), 0), size: Math.abs(window.__project(1, 0).x - window.__project(0, 0).x) })
          }
          sticks.forEach((_, i) => (window.__pads[i].axes = [0, 0, 0, 0]))
          return seen
        },
        [sticks, ms],
      ),
    /** The arrows that point at somebody out of the picture: what they say. */
    arrows: () => page.evaluate(() => [...document.querySelectorAll('span,div')].filter((e) => !e.children.length && /^P\d.* · \d+m$/.test(e.textContent) && e.getBoundingClientRect().width).map((e) => e.textContent.split(' ')[0])),
  })
  check('no page errors', errs, [])
  await page.close()
  await ctx.close()
  muxVideo(join('couch-camera', name), videoDir)
}

const inside = ({ width: w, height: h }) => (p) => p.x > 16 && p.x < w - 16 && p.y > 16 && p.y < h - 16
/** How often it changed its mind between stepping back and coming closer. */
const turns = (sizes) => {
  let [n, way] = [0, 0]
  sizes.forEach((z, i) => {
    const d = Math.sign(Math.round((z - (sizes[i - 1] ?? z)) * 100))
    if (d && d !== way) [n, way] = [n + (way ? 1 : 0), d]
  })
  return n
}
const sizes = (seen) => seen.map((s) => s.size)
const near = (a, b, by = 0.05) => Math.abs(a - b) <= by
const TV = { width: 1280, height: 720 }

await scene('tv', TV, async ({ page, shot, join, stand, walk, arrows }) => {
  await join(1)
  await stand(31)
  const alone = await walk([1], 1500)
  check('one player: a tile is the size it always was', [...new Set(sizes(alone).map((z) => z.toFixed(2)))], ['32.00'])

  await join(2)
  check('two controllers, two divers', await page.evaluate(() => window.players().length), 2)
  await stand(30, 34)
  await walk([0, 0], 6000) // P2 came in a few rooms away: let it come closer first
  await shot('together')
  const apart = await walk([-1, 1], 5200)
  const held = apart.filter((s) => s.apart < 50)
  check('they walked far apart', Math.max(...held.map((s) => s.apart)).toFixed(1), (a) => a > 40)
  check('both stayed in the picture, on every frame', held.filter((s) => !s.on.every(inside(TV))).length, 0)
  check('it stepped back, and no further than two thirds', Math.min(...sizes(apart)).toFixed(1), (z) => z < 28 && z >= 21.3)
  check('in one go', turns(sizes(held)), 0)
  await shot('apart')

  await walk([-1, 1], 1600)
  const gone = await walk([0, 0], 5000)
  const last = gone.at(-1)
  check('too far: a tile is its usual size again', last.size.toFixed(1), '32.0')
  check('the first is in the picture, the second is not', last.on.map(inside(TV)), [true, false])
  check('and an arrow points at them', await arrows(), ['P2'])
  await shot('too-far')

  await walk([1, -1], 4200)
  const back = (await walk([0, 0], 1500)).at(-1)
  check('they come back: both are in the picture', back.on.map(inside(TV)), [true, true])
  check('and no arrow is left', await arrows(), [])
  await shot('back')

  await stand(12, 50)
  await walk([0, 0], 2500)
  const pacing = []
  for (let i = 0; i < 10; i++) pacing.push(...(await walk([0, i % 2 ? 1 : -1], 350)))
  check('one paces over the edge: it does not pump', turns(sizes(pacing)), (n) => n <= 1)

  await stand(20, 30)
  await walk([0, 0], 4000)
  await page.evaluate(() => (window.players()[0].dead = true))
  const left = (await walk([0, 0], 3500)).at(-1)
  check('the first is dead for good: it goes to the one still playing', left.on.at(-1).x, (x) => near(x, TV.width / 2, 3))
})

const PHONE = { width: 740, height: 360 }
await scene('phone', PHONE, async ({ page, shot, join, stand, walk, arrows }) => {
  await join(2)
  await stand(30, 34)
  await walk([0, 0], 6000)
  await shot('together')
  const apart = await walk([-1, 1], 2300)
  const held = apart.filter((s) => s.apart < 25)
  check('two controllers on a phone: both stayed in the picture', [held.length > 5, held.filter((s) => !s.on.every(inside(PHONE))).length], [true, 0])
  check('it stepped back, and no further than two thirds', Math.min(...sizes(apart)).toFixed(1), (z) => z < 28 && z >= 21.3)
  await shot('apart')
  await walk([-1, 1], 1200)
  await walk([0, 0], 3000)
  check('too far: an arrow points at the second', await arrows(), ['P2'])
  await shot('too-far')
})

await browser.close()
console.log(failures ? `\n${failures} FAILED` : '\nall ok')
process.exit(failures ? 1 : 0)
