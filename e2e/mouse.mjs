// A PLAYER WITH A MOUSE: it aims where it points, a ring marks the spot, the left
// button shoots and the right one says what a thing is. The unit tests
// (input/mouse.test.ts, ui/overlayCard.test.ts) hold the rules; here a real mouse
// meets the real page.
//
//   • a click is a shot, a held button goes on, a menu or a lost window lets go
//   • a hand of cards, a button: clicked, and no shot leaves
//   • the right button opens the card, and the browser keeps its own menu shut
//   • a finger takes the aim, a nudge of the mouse takes it back; their own controller
//     keeps it until it is unplugged
//   • a page stood on end: the ring is still under the pointer, and the shot goes there
//
// Run: ./e2e/run-mouse.sh   (own port + own-server verification)
// Pictures and a film of each part land in $E2E_OUT/mouse/.

import { chromium } from 'playwright'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { muxVideo, OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4996'
const OUT = join(FILMS, 'mouse')
mkdirSync(OUT, { recursive: true })

let failures = 0
const check = (what, got, want) => {
  const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want)
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok' : 'FAIL'} — ${what}: ${JSON.stringify(got)}${ok || typeof want === 'function' ? '' : `, wanted ${JSON.stringify(want)}`}`)
  if (!ok) failures++
}
const PAD = `
  window.__pads = []
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => window.__pads })
  window.plugIn = () => { window.__pads = [{
    index: 0, id: 'Sporefall Station Fake Pad (STANDARD GAMEPAD)', mapping: 'standard', connected: true,
    timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
  }] }
  window.press = (i, on) => { window.__pads[0].buttons[i] = { pressed: on, touched: on, value: on ? 1 : 0 } }
`

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const scene = async (name, ctxOpts, play, { init, query = 'draft=off&seed=7' } = {}) => {
  console.log(name)
  const videoDir = join(OUT, `video-${name}`)
  rmSync(videoDir, { recursive: true, force: true })
  const ctx = await browser.newContext({ ...ctxOpts, recordVideo: { dir: videoDir, size: ctxOpts.viewport } })
  if (init) await ctx.addInitScript(init)
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?mode=solo&debug&e2e=1&${query}`)
  await page.waitForFunction(() => window.world?.tick > 25, null, { timeout: 90000 })
  await page.evaluate(() => {
    const me = window.world.entities.find((e) => e.playerCtl)
    me.health.hp = me.health.max = 100_000
    for (const e of window.world.entities) if (e.ai) e.dead = true
    // Every shot that leaves this gun, and where to.
    window.__shots = []
    const known = new Set()
    const look = () => {
      requestAnimationFrame(look)
      for (const e of window.world.entities) if (e.kind === 'projectile' && !known.has(e.id)) known.add(e.id), window.__shots.push(Math.round((Math.atan2(e.vel.y, e.vel.x) * 180) / Math.PI))
    }
    look()
    window.__menus = []
    window.addEventListener('contextmenu', (e) => window.__menus.push(e.defaultPrevented))
    window.shots = () => window.__shots.splice(0).length
  })
  let n = 0
  const at = {
    page,
    shot: (label) => page.screenshot({ path: join(OUT, `${name}-${++n}-${label}.png`) }),
    shots: () => page.evaluate(() => window.shots()),
    /** Where the ring is, in the page's own pixels. */
    ring: () =>
      page.evaluate(() => {
        const r = document.querySelector('[data-role="aim-ring"]').getBoundingClientRect()
        return r.width ? [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)] : null
      }),
    pointer: () => page.evaluate(([x, y]) => getComputedStyle(document.elementFromPoint(x, y)).cursor, at.last),
    move: async (x, y) => ((at.last = [Math.round(x), Math.round(y)]), await page.mouse.move(...at.last), await page.waitForTimeout(120)),
    /** A mutant this far from them, who only stands there. */
    mutant: (dx, dy) =>
      page.evaluate(
        ([dx, dy]) => {
          const me = window.world.entities.find((e) => e.playerCtl)
          const known = new Set(window.world.entities.map((e) => e.id))
          window.sporefall.verb(`spawn npc mutant ${me.pos.x + dx} ${me.pos.y + dy}`)
          const m = window.world.entities.find((e) => !known.has(e.id))
          m.health.hp = m.health.max = 9999
          m.speed = 0
          m.ai.dormant = true
          return m.id
        },
        [dx, dy],
      ),
    where: (id) =>
      page.evaluate((id) => {
        const m = window.world.entities.find((e) => e.id === id)
        return window.__project(m.pos.x, m.pos.y - 0.4)
      }, id),
    hurt: (id) => page.evaluate((id) => 9999 - window.world.entities.find((e) => e.id === id).health.hp, id),
    card: () => page.evaluate(() => (document.querySelector('.inspect-card').style.display === 'none' ? null : document.querySelector('[data-inspect-title]').textContent)),
  }
  await play(at)
  check('no page errors', errs, [])
  await page.close()
  await ctx.close()
  muxVideo(join('mouse', name), videoDir)
}
const some = (n) => n > 0
const desk = { viewport: { width: 1000, height: 560 } }

await scene('fight', desk, async ({ page, shot, shots, ring, pointer, move, mutant, where, hurt, card }) => {
  check('the lesson says both ways', await page.locator('[data-first-key="shoot"]').innerText(), (t) => /or\s+SPACE\s+point and shoot/.test(t))
  check('no ring before the mouse has moved', await ring(), null)
  await shot('lesson')
  const id = await mutant(-5, 0)
  const m = await where(id)
  await move(m.x, m.y)
  check('the ring is on the mutant', await ring(), [Math.round(m.x), Math.round(m.y)])
  check('and the browser’s own pointer is out of the way', await pointer(), 'none')
  check('nothing has been shot yet', await shots(), 0)
  // The words stay readable: the ring is drawn before anything the HUD draws.
  check('it lies under the HUD', await page.evaluate(() => {
    const over = document.createElement('div')
    over.style.cssText = 'position:absolute;inset:0;pointer-events:auto'
    document.querySelector('#ui').append(over)
    const ring = document.querySelector('[data-role="aim-ring"]')
    ring.style.pointerEvents = 'auto' // so that it can be found at all
    const r = ring.getBoundingClientRect()
    const stack = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    ring.style.pointerEvents = 'none'
    over.remove()
    const at = (what) => stack.findIndex((e) => what.contains(e))
    return [at(over) >= 0 && at(over) < at(ring), at(ring) < at(document.querySelector('#app canvas'))]
  }), [true, true])
  await shot('aim')
  await page.mouse.down()
  await page.mouse.up()
  await page.waitForTimeout(700)
  check('one click, one shot', await shots(), 1)
  check('and it hit', await hurt(id), some)
  check('the card stayed shut', await card(), null)
  check('the lesson is learned', await page.locator('[data-first-key="shoot"]').isVisible(), false)
  await page.mouse.down()
  await page.waitForTimeout(1500)
  await shot('held')
  check('held, it goes on', await shots(), (n) => n > 2)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
  check('a menu: no ring', await ring(), null)
  check('and the pointer is back', await pointer(), (c) => c !== 'none')
  await shot('menu')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  await shots()
  await page.mouse.move(m.x + 3, m.y)
  await page.waitForTimeout(900)
  check('back in the fight, the finger still down: not a shot', await shots(), 0)
  await page.mouse.up()
  await page.mouse.down()
  await page.waitForTimeout(500)
  check('pulled again, it shoots', await shots(), some)
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.waitForTimeout(200)
  await shots()
  await page.waitForTimeout(900)
  check('the window went to the back: it stops', await shots(), 0)
  await page.mouse.up()
  await page.mouse.click(m.x, m.y, { button: 'right' })
  await page.waitForTimeout(300)
  check('the right button says who that is', await card(), (t) => !!t)
  check('without a shot', await shots(), 0)
  check('and without the browser’s menu', await page.evaluate(() => window.__menus), [true])
  await shot('right-button')
  const pause = await page.getByRole('button', { name: /pause/i }).first().boundingBox().catch(() => null)
  const [px, py] = pause ? [pause.x + pause.width / 2, pause.y + pause.height / 2] : [931, 27]
  await move(px, py)
  check('over a button: no ring', await ring(), null)
  check('but a hand', await pointer(), 'pointer')
  await page.mouse.down()
  await page.mouse.up()
  await page.waitForTimeout(400)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)
  check('a button pressed is no shot', await shots(), 0)
})

await scene(
  'cards',
  desk,
  async ({ page, shot, shots, ring, pointer, move }) => {
    const hand = () => page.evaluate(() => !!window.world.entities.find((e) => e.playerCtl).playerCtl.draft)
    await move(60, 500)
    check('a hand is up: no ring, and a pointer to choose with', [await hand(), await ring(), (await pointer()) !== 'none'], [true, null, true])
    await page.mouse.down()
    await page.mouse.up()
    await page.waitForTimeout(400)
    check('a click beside the cards takes none of them', await hand(), true)
    const card = await page.locator('.draft-card[data-index="1"]').boundingBox()
    await move(card.x + card.width / 2, card.y + card.height / 2)
    await shot('hand')
    await page.mouse.down()
    await page.mouse.up()
    await page.waitForTimeout(700)
    check('a click on a card takes it', await hand(), false)
    check('and no shot leaves on the way out', await shots(), 0)
    check('the ring is there at once, under a hand that has not moved', await ring(), [Math.round(card.x + card.width / 2), Math.round(card.y + card.height / 2)])
    await shot('taken')
    await page.mouse.down()
    await page.mouse.up()
    await page.waitForTimeout(500)
    check('and the next click shoots', await shots(), 1)
  },
  { query: 'seed=7' },
)

await scene(
  'hands',
  { ...desk, hasTouch: true },
  async ({ page, ring, move, shot, shots, pointer }) => {
    const sticks = () => page.evaluate(() => document.querySelector('[data-stick-zone="left"]').getClientRects().length > 0 && getComputedStyle(document.querySelector('[data-stick-zone="left"]')).visibility !== 'hidden')
    await move(400, 200)
    check('a laptop with a touch screen: the mouse has the aim', await ring(), [400, 200])
    await page.touchscreen.tap(300, 300)
    await page.waitForTimeout(200)
    check('a finger takes it', [await ring(), await sticks()], [null, true])
    await move(420, 220)
    check('a nudge takes it back, and the sticks are gone', [await ring(), await sticks()], [[420, 220], false])
    await shot('laptop')
    await page.evaluate(() => window.plugIn())
    for (const on of [true, false]) {
      await page.evaluate((on) => window.press(0, on), on)
      await page.waitForTimeout(300)
    }
    // The first controller is player one's own. From then on the gun listens to it alone.
    check('their own controller takes it', [await page.evaluate(() => window.world.entities.filter((e) => e.playerCtl).length), await ring()], [1, null])
    await shots()
    await move(430, 230)
    check('and a nudge does not take it back: no ring where no shot would go', await ring(), null)
    check('but the browser’s arrow, to ask who somebody is with', await pointer(), (c) => c !== 'none')
    await page.waitForTimeout(2500)
    check('which is gone again when the mouse rests', await pointer(), 'none')
    await page.mouse.down()
    await page.waitForTimeout(700)
    await page.mouse.up()
    check('nor does the button shoot', await shots(), 0)
    await shot('controller')
    await page.evaluate(() => (window.__pads = []))
    await page.waitForTimeout(300)
    await move(520, 140)
    check('unplugged: the ring is back', await ring(), [520, 140])
    await page.evaluate(() => (window.__shots = []))
    await page.mouse.down()
    await page.mouse.up()
    await page.waitForTimeout(500)
    const [went, want] = await page.evaluate(([x, y]) => {
      const me = window.world.entities.find((e) => e.playerCtl)
      const p = window.__project(me.pos.x, me.pos.y - 0.4)
      return [window.__shots[0], Math.round((Math.atan2(y - p.y, x - p.x) * 180) / Math.PI)]
    }, [520, 140])
    check('and a shot goes to it', [went, want], ([a, b]) => Math.abs(((a - b + 540) % 360) - 180) <= 4)
  },
  { init: PAD },
)

await scene('on-end', { viewport: { width: 400, height: 800 }, hasTouch: true, isMobile: true }, async ({ page, ring, move, shot }) => {
  await move(120, 640)
  check('a page stood on end: the ring is under the pointer', await ring(), [120, 640])
  await page.evaluate(() => (window.__shots = []))
  await page.mouse.down()
  await page.mouse.up()
  await page.waitForTimeout(500)
  const [went, wants] = await page.evaluate(() => {
    const me = window.world.entities.find((e) => e.playerCtl)
    // The stage is turned a quarter: right on the stage is down on the glass.
    const p = window.__project(me.pos.x, me.pos.y)
    return [window.__shots[0], Math.round((Math.atan2(400 - 120 - p.y, 640 - p.x) * 180) / Math.PI)]
  })
  check('and the shot goes there', [went, wants], ([a, b]) => Math.abs(((a - b + 540) % 360) - 180) < 12)
  await shot('on-end')
})

await browser.close()
console.log(failures ? `\n${failures} FAILED` : '\nall ok')
process.exit(failures ? 1 : 0)
