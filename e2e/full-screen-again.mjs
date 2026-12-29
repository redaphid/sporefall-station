// The phone rang, and the browser put its address bar back over the station. Emil played
// the rest of floor three on what was left of the glass.
//
// Real fingers on a real page. The phone's part is played by hand: it takes the page out of
// sight and the screen away with it, or, when it was asked to go back, only the screen.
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
    let away = false
    Object.defineProperty(document, 'visibilityState', { get: () => (away ? 'hidden' : 'visible') })
    window.outOfSight = (yes) => {
      away = yes
      document.dispatchEvent(new Event('visibilitychange'))
    }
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
  /** Back, while the run fills the screen: the phone lets go of the screen, and that is all. */
  const back = async () => {
    await page.evaluate(() => document.fullscreenElement && document.exitFullscreen())
    await page.waitForFunction(() => !document.fullscreenElement)
    await sleep(500)
  }
  const rings = async () => {
    await page.evaluate(() => window.outOfSight(true))
    await back()
    await page.evaluate(() => window.outOfSight(false))
    await sleep(200)
  }
  const card = () => page.locator('[data-role=pause-menu]').isVisible()
  const resume = async () => {
    await sleep(700) // the card takes no press in its first moment
    await on('Resume')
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
  await play({ page, press, lift, tap, on, full, rings, back, card, resume }).catch((e) => check(false, 'it was played to the end', String(e).slice(0, 300)))
  check(!errors.length, 'no page errors', errors)
  await page.context().close()
}

await scene('the phone rang', {}, async ({ tap, full, rings, card, resume }) => {
  check(await full(), 'a run fills the screen')
  for (const time of ['the call', 'the next one']) {
    await rings()
    check(!(await full()) && (await card()), `${time} takes it away, and the card is up`)
    await resume()
    check(!(await full()) && !(await card()), 'Resume puts the card away, and pulls nobody back')
    await tap()
    check(await full(), 'the next touch does')
  }
})

await scene('Back', {}, async ({ page, tap, full, back, card, resume }) => {
  const deep = await page.evaluate(() => history.length)
  let up = 0
  for (let i = 0; i < 5; i++) {
    await back()
    if ((await card()) && !(await full())) up++
    await resume()
    await tap()
    if (await full()) up++
  }
  check(up === 10, 'the card each time, and the whole screen again after each Resume', up)
  check((await page.evaluate(() => history.length)) === deep, 'and no page more behind them')
  await back()
  await page.goBack({ waitUntil: 'commit', timeout: 5000 }).catch(() => {})
  await sleep(500)
  check(page.url() === 'about:blank', 'twice in a row, and they are out', page.url())
})

await scene('Back over the card', {}, async ({ page, full, back, card }) => {
  await page.keyboard.press('Escape')
  await sleep(700)
  check((await full()) && (await card()), 'the card is up, and fills the screen')
  await back()
  check((await card()) && !(await full()), 'it stays')
})

await scene('the phone turns', {}, async ({ page, full, card }) => {
  for (const [width, height] of [[393, 852], [852, 393]]) {
    await page.setViewportSize({ width, height })
    await sleep(600)
    check((await full()) && !(await card()), `${width} wide: the run goes on`, { full: await full(), card: await card() })
  }
})

await scene('the switch in the settings', {}, async ({ page, tap, full, card }) => {
  const { x, y, width, height } = await page.locator('button[aria-label="Settings"]').boundingBox()
  await tap(x + width / 2, y + height / 2)
  await page.evaluate(() => document.querySelector('#fs').click())
  await sleep(600)
  const open = await page.locator('[data-role=settings-close]').isVisible()
  check(open && !(await full()) && !(await card()), 'is no Back', { open, full: await full(), card: await card() })
})

await scene('a hand of cards', {}, async ({ page, tap, full, rings, resume }) => {
  await rings()
  await resume()
  await page.evaluate(() => {
    const me = world.entities.find((e) => e.playerCtl)
    for (const e of world.entities) if (e.ai) e.dead = true
    me.playerCtl.draft = { offer: ['pierce', 'frost', 'choke'], cursor: 0, until: world.tick + 600, held: 0 }
  })
  await sleep(900)
  const cards = await page.evaluate(() => [...document.querySelectorAll('[data-role^=draft]')].filter((e) => e.checkVisibility()).length)
  check(cards > 0, 'the cards are up', cards)
  await tap(426, 200)
  check(!(await page.evaluate(() => world.entities.find((e) => e.playerCtl).playerCtl.draft)), 'one is taken')
  check(!(await full()), 'by a touch that does no more')
  await tap()
  check(await full(), 'the next one fills the screen')
})

await scene('a tap on something', {}, async ({ page, tap, full, rings, card, resume }) => {
  await rings()
  await resume()
  const { x, y, width, height } = await page.locator('[data-role=pause-button]').boundingBox()
  await tap(x + width / 2, y + height / 2)
  await sleep(300)
  check(await full(), 'the screen is filled')
  check(await card(), 'and what was tapped is done')
})

await scene('with both thumbs down', {}, async ({ press, lift, full, rings, resume }) => {
  await rings()
  await resume()
  await press(1, 120, 280)
  await press(2, 730, 280)
  await lift(2)
  await sleep(300)
  check(!(await full()), 'one lifted, one on the stick: nothing turns under it')
  await press(2, 730, 280)
  await lift(1)
  await sleep(300)
  check(!(await full()), 'nor the other way round')
  await lift(2)
  await sleep(350)
  check(await full(), 'both up: now')
})

await scene('it says no', {}, async ({ page, tap, full, rings, resume }) => {
  await rings()
  await resume()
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

await scene('Esc on a computer', { touch: false }, async ({ page, full, back, card }) => {
  check(await full(), 'a run fills the screen')
  await back()
  await page.mouse.click(400, 200)
  await page.keyboard.press('KeyD')
  await sleep(300)
  check(!(await full()) && !(await card()), 'whoever leaves it there means it, and plays on')
})

await browser.close()
console.log(`[full-screen-again] ${failures ? `${failures} failed` : 'from edge to edge'}`)
process.exit(failures ? 1 : 0)
