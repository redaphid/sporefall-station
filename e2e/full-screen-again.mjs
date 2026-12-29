// The phone rang, and the browser put its address bar back over the station. Emil played
// the rest of floor three on what was left of the glass.
//
// Real fingers on a real page. The phone's part is played by hand: it leaves full screen.
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=part of a scene] node e2e/full-screen-again.mjs

import { chromium } from 'playwright'
import { setTimeout as sleep } from 'node:timers/promises'

const BASE = (process.env.BASE_URL ?? 'http://localhost:4173').replace(/\/$/, '')
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
  if (!ok) failures++
}
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME })

const scene = async (name, { touch = true, wants = true }, play) => {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  console.log(name)
  const page = await (await browser.newContext({ viewport: { width: 852, height: 393 }, hasTouch: touch, isMobile: touch })).newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    window.asked = 0
    const real = Element.prototype.requestFullscreen
    Element.prototype.requestFullscreen = function (...how) {
      window.asked++
      return window.refuses ? Promise.reject(new TypeError('not now')) : real.apply(this, how)
    }
  })
  await page.goto(`${BASE}/?seed=3`)
  const cdp = await page.context().newCDPSession(page)
  const down = new Map()
  const press = (id, x, y) => {
    down.set(id, { x, y, id })
    return cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [...down.values()] })
  }
  // The browser wants to be told which finger goes up, not which ones stay.
  const lift = (id) => {
    const up = down.get(id)
    down.delete(id)
    return cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [up] })
  }
  const tap = async (x = 430, y = 60) => {
    await press(9, x, y)
    await sleep(60)
    await lift(9)
    await sleep(350)
  }
  const button = (words) => page.locator('button').filter({ hasText: words }).filter({ visible: true }).first()
  const on = async (words) => {
    const { x, y, width, height } = await button(words).boundingBox()
    if (touch) await tap(x + width / 2, y + height / 2)
    else await page.mouse.click(x + width / 2, y + height / 2)
  }
  const full = () => page.evaluate(() => !!document.fullscreenElement)
  const rings = async () => {
    await page.evaluate(() => document.fullscreenElement && document.exitFullscreen())
    await page.waitForFunction(() => !document.fullscreenElement)
    await sleep(200)
  }
  await button('Solo run').waitFor({ timeout: 60000 })
  if (!wants) {
    await on('Settings')
    await page.evaluate(() => document.querySelector('#fs').click())
    await page.keyboard.press('Escape')
    await sleep(300)
  }
  await on('Solo run')
  await page.waitForFunction(() => window.world?.tick > 20, null, { timeout: 60000 })
  // The first hand is left lying.
  await page.evaluate(() => delete world.entities.find((e) => e.playerCtl).playerCtl.draft)
  await sleep(300)
  await play({ page, press, lift, tap, on, full, rings }).catch((e) => check(false, 'it was played to the end', String(e).slice(0, 300)))
  check(!errors.length, 'no page errors', errors)
  await page.context().close()
}

await scene('the phone rang', {}, async ({ page, tap, on, full, rings }) => {
  check(await full(), 'a run fills the screen')
  await rings()
  check(!(await full()), 'the call takes it away')
  await tap()
  check(await full(), 'and the next touch gives it back')
  await rings()
  await tap()
  check(await full(), 'and the time after that')
  await page.keyboard.press('Escape')
  await page.locator('[data-role=pause-menu]').waitFor()
  await rings()
  await sleep(700)
  await on('Resume')
  check(!(await full()) && !(await page.locator('[data-role=pause-menu]').isVisible()), 'Resume puts the card away, and pulls nobody back')
  await tap()
  check(await full(), 'the next touch does')
})

await scene('a hand of cards', {}, async ({ page, tap, full, rings }) => {
  const deal = () =>
    page.evaluate(() => {
      const me = world.entities.find((e) => e.playerCtl)
      for (const e of world.entities) if (e.ai) e.dead = true
      me.playerCtl.draft = { offer: ['pierce', 'frost', 'choke'], cursor: 0, until: world.tick + 600, held: 0 }
    })
  await deal()
  await rings()
  await sleep(900)
  const cards = await page.evaluate(() => [...document.querySelectorAll('[data-role^=draft]')].filter((e) => e.checkVisibility()).length)
  check(cards > 0, 'the cards are up', cards)
  await tap(426, 200)
  check(!(await page.evaluate(() => world.entities.find((e) => e.playerCtl).playerCtl.draft)), 'one is taken')
  check(!(await full()), 'by a touch that does no more')
  await tap()
  check(await full(), 'the next one fills the screen')
})

await scene('a tap on something', {}, async ({ page, tap, full, rings }) => {
  await rings()
  const { x, y, width, height } = await page.locator('[data-role=pause-button]').boundingBox()
  await tap(x + width / 2, y + height / 2)
  await sleep(300)
  check(await full(), 'the screen is filled')
  check(await page.locator('[data-role=pause-menu]').isVisible(), 'and what was tapped is done')
})

await scene('in the middle of a fight', {}, async ({ press, lift, full, rings }) => {
  await press(1, 120, 280)
  await press(2, 730, 280)
  await rings()
  await lift(2)
  await sleep(300)
  check(!(await full()), 'one thumb lifted, one on the stick: nothing turns under it')
  await press(2, 730, 280)
  await lift(1)
  await sleep(300)
  check(!(await full()), 'nor the other way round')
  await lift(2)
  await sleep(350)
  check(await full(), 'both up: now')
})

await scene('it says no', {}, async ({ page, tap, full, rings }) => {
  await rings()
  const before = await page.evaluate(() => ((window.refuses = true), window.asked))
  for (let i = 0; i < 8; i++) await tap()
  check((await page.evaluate(() => window.asked)) - before === 3, 'three times is enough', (await page.evaluate(() => window.asked)) - before)
  check(!(await full()), 'and the run goes on without')
})

await scene('they never wanted it', { wants: false }, async ({ page, tap, full }) => {
  check(!(await full()), 'the run starts as they set it')
  await tap()
  await tap()
  check((await page.evaluate(() => window.asked)) === 0, 'and nobody asks', await page.evaluate(() => window.asked))
})

await scene('Esc on a computer', { touch: false }, async ({ page, full, rings }) => {
  check(await full(), 'a run fills the screen')
  await rings()
  await page.mouse.click(400, 200)
  await page.keyboard.press('KeyD')
  await sleep(300)
  check(!(await full()), 'whoever leaves it there means it')
})

await browser.close()
console.log(`[full-screen-again] ${failures ? `${failures} failed` : 'from edge to edge'}`)
process.exit(failures ? 1 : 0)
