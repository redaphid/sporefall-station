// Noor paused in the second wing, put the phone on the kitchen table and went to eat. It
// lay there lit, drawing a corridor in which nobody moved, until it was empty.
//
// The real page, with a screen lock that counts and an ear at the graphics chip. Two
// minutes on the table take ten seconds here: every frame claims to have taken longer.
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=part of a scene] node e2e/at-rest.mjs

import { chromium } from 'playwright'
import { setTimeout as sleep } from 'node:timers/promises'

const BASE = (process.env.BASE_URL ?? 'http://localhost:4173').replace(/\/$/, '')
let failures = 0
const check = (ok, what, got = '') => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}`)
  if (!ok) failures++
}
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME })

const WATCH = () => {
  window.lit = 0
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: {
      request: () => {
        window.lit++
        let held = true
        const lock = new EventTarget()
        lock.release = () => {
          if (held) window.lit--
          held = false
          return Promise.resolve()
        }
        return Promise.resolve(lock)
      },
    },
  })
  window.drawn = 0
  for (const how of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
    const real = WebGL2RenderingContext.prototype[how]
    WebGL2RenderingContext.prototype[how] = function (...a) {
      window.drawn++
      return real.apply(this, a)
    }
  }
  // `hurry`: what every frame claims to have taken on top, in ms.
  window.hurry = 0
  let ahead = 0
  const real = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = (f) => real((now) => f(now + ahead))
  const step = () => {
    ahead += window.hurry
    real(step)
  }
  real(step)
}

const scene = async (name, play) => {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  console.log(name)
  const page = await (await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true })).newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(WATCH)
  await page.goto(`${BASE}/?seed=3`)
  const button = (words) => page.locator('button').filter({ hasText: words }).filter({ visible: true }).first()
  await button('Solo run').waitFor({ timeout: 60000 })
  await button('Solo run').tap()
  await page.waitForFunction(() => window.world?.tick > 20, null, { timeout: 60000 })
  await page.evaluate(() => {
    delete world.entities.find((e) => e.playerCtl).playerCtl.draft
    for (const e of world.entities) if (e.ai) e.dead = true
  })
  const pause = async () => {
    await page.keyboard.press('Escape')
    await page.locator('[data-role=pause-menu]').waitFor()
  }
  /** Draw calls a second. */
  const pace = async (ms = 2000) => {
    const before = await page.evaluate(() => [window.drawn, performance.now()])
    await sleep(ms)
    const after = await page.evaluate(() => [window.drawn, performance.now()])
    return Math.round(((after[0] - before[0]) / (after[1] - before[1])) * 1000)
  }
  /** On the table: `seconds` go by for the page, and nobody touches it. */
  const lies = async (seconds) => {
    const from = await page.evaluate(() => ((window.hurry = 230), performance.now()))
    let gone = 0
    while (gone < seconds) {
      const frames = await page.evaluate(() => new Promise((done) => { let n = 0; const f = () => (++n < 20 ? setTimeout(() => requestAnimationFrame(f)) : done(n)); requestAnimationFrame(f) }))
      gone += frames * 0.23
    }
    await page.evaluate(() => (window.hurry = 0))
    return from
  }
  await play({ page, button, pause, pace, lies, lit: () => page.evaluate(() => window.lit) }).catch((e) => check(false, 'it was played to the end', String(e).slice(0, 300)))
  check(!errors.length, 'no page errors', errors)
  await page.context().close()
}

await scene('the picture', async ({ page, button, pause, pace }) => {
  const run = await pace()
  await pause()
  await page.addStyleTag({ content: '.hide #ui, .hide #ui * { visibility: hidden !important }' })
  const bare = async () => {
    await page.evaluate(() => document.documentElement.classList.add('hide'))
    const shot = await page.screenshot()
    await page.evaluate(() => document.documentElement.classList.remove('hide'))
    return shot
  }
  const first = await bare()
  await sleep(3000)
  const still = await pace(3000)
  check(still < 320 && still > 20, 'paused, a still station is drawn ten times a second', { run, still })
  check(first.equals(await bare()), 'and it is the same picture, to the last pixel')
  await button('Resume').tap()
  await sleep(300)
  const again = await pace()
  check(again > run * 0.6, 'and the run is drawn as before', again)
})

await scene('the screen', async ({ page, button, pause, lies, lit }) => {
  check((await lit()) === 1, 'a run is lit', await lit())
  await pause()
  await lies(60)
  check((await lit()) === 1, 'a minute on the pause card too', await lit())
  await lies(90)
  check((await lit()) === 0, 'after two the phone may go dark', await lit())
  await button('Resume').tap()
  await sleep(300)
  check((await lit()) === 1, 'they play on: lit', await lit())
  await lies(3) // and a run that nobody touches is still a run
  check((await lit()) === 1, 'and it stays so', await lit())
  check(await page.evaluate(() => !world.gameOver), 'the run goes on')
})

await scene('the last card', async ({ page, lies, lit }) => {
  await page.evaluate(() => {
    world.revivesLeft = 0
    const me = world.entities.find((e) => e.playerCtl)
    me.dead = true
    me.health.hp = 0
  })
  await page.waitForFunction(() => world.gameOver, null, { timeout: 20000 })
  await sleep(500)
  check((await lit()) === 1, 'it can be read', await lit())
  await lies(150)
  check((await lit()) === 0, 'and left lying', await lit())
  await page.touchscreen.tap(370, 20)
  await sleep(300)
  check((await lit()) === 1, 'a touch, and it is lit again', await lit())
})

await scene('the settings over a paused run', async ({ page, pause, pace }) => {
  await pause()
  await sleep(3000)
  await page.locator('button[aria-label="Settings"]').tap()
  await sleep(3000)
  const still = await pace()
  // Somebody runs a finger along a slider.
  let going = true
  const finger = (async () => { while (going) { await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointermove'))); await sleep(50) } })()
  const under = await pace()
  going = false
  await finger
  check(under > still * 2, 'full pace under a finger, and only there', { still, under })
})

await browser.close()
console.log(`[at-rest] ${failures ? `${failures} failed` : 'it was dark, and all was where it had been'}`)
process.exit(failures ? 1 : 0)
