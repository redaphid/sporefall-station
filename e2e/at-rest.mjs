// Noor paused in the second wing, put the phone on the kitchen table and went to eat. It
// lay there lit, drawing a corridor in which nobody moved, until it was empty.
//
// The real page, with a screen lock that counts and an ear at the graphics chip. Two
// minutes on the table take ten seconds here: every frame claims to have taken longer.
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=part of a scene] node e2e/at-rest.mjs

import { chromium } from 'playwright'
import { setTimeout as sleep } from 'node:timers/promises'
import { PADS } from './pads.mjs'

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
  window.turns = 0
  const step = () => {
    window.turns++
    ahead += window.hurry
    real(step)
  }
  real(step)
}

const scene = async (name, play, query = 'seed=3') => {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  console.log(name)
  const page = await (await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true })).newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(WATCH)
  await page.addInitScript(PADS)
  await page.goto(`${BASE}/?${query}`)
  const button = (words) => page.locator('button').filter({ hasText: words }).filter({ visible: true }).first()
  if (!query.includes('mode=')) {
    await button('Solo run').waitFor({ timeout: 60000 })
    await button('Solo run').tap()
  }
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
    // The game counts no frame for longer than a quarter of a second.
    await page.evaluate(
      (turns) =>
        new Promise((done) => {
          const end = window.turns + turns
          window.hurry = 240
          const look = () => (window.turns < end ? setTimeout(look) : done((window.hurry = 0)))
          look()
        }),
      seconds * 4,
    )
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

await scene('it goes dark, and is taken up again', async ({ page, button, pause, lies, lit }) => {
  const look = (visible) =>
    page.evaluate((visible) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (visible ? 'visible' : 'hidden') })
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => !visible })
      document.dispatchEvent(new Event('visibilitychange'))
    }, visible)
  await pause()
  await lies(130)
  const tick = await page.evaluate(() => world.tick)
  await look(false)
  await sleep(1000)
  await look(true)
  await sleep(300)
  check((await lit()) === 1, 'taken up: lit, before any touch', await lit())
  check(await page.locator('[data-role=pause-menu]').isVisible(), 'the pause card is there')
  check((await page.evaluate(() => world.tick)) === tick, 'and nothing has happened', tick)
  await lies(130)
  check((await lit()) === 0, 'and put down again', await lit())
  await sleep(700) // the card takes no press in its first moment
  await button('Resume').tap()
  await page.waitForFunction((t) => world.tick > t, tick, { timeout: 10000 })
  check((await lit()) === 1, 'they play on, lit', await lit())
})

await scene('a stick that never comes back to the middle', async ({ page, pause, lies, lit }) => {
  await page.evaluate(() => {
    window.plugIn(1)
    window.press(0, 0, true)
  })
  await sleep(300)
  await page.evaluate(() => window.press(0, 0, false))
  await pause()
  await page.evaluate(() => (window.__pads[0].axes[2] = 0.6))
  await lies(130)
  check((await lit()) === 0, 'it keeps nobody awake', await lit())
  await page.evaluate(() => (window.__pads[0].axes[2] = -0.5))
  await sleep(300)
  check((await lit()) === 1, 'a hand on it does', await lit())
})

await scene('see it again', async ({ page, pace, lies, lit }) => {
  const run = await pace()
  await page.evaluate(() => {
    world.revivesLeft = 0
    const me = world.entities.find((e) => e.playerCtl)
    me.health.hp = 90
    for (const [kind, dx] of [['brute', 5], ['mutant', -5]]) sporefall.verb(`spawn npc ${kind} ${me.pos.x + dx} ${me.pos.y}`)
  })
  await page.waitForFunction(() => world.gameOver, null, { timeout: 90000 })
  await page.locator('[data-role=see-again]').waitFor({ state: 'visible', timeout: 20000 })
  await sleep(1000)
  await lies(130)
  check((await lit()) === 0, 'the last card, left lying', await lit())
  await page.locator('[data-role=see-again]').tap()
  await sleep(700)
  const plays = () => page.evaluate(() => !!document.querySelector('[data-role=reel]'))
  const film = await pace(3000)
  check((await plays()) && film > run * 0.5, 'it plays at full pace', { run, film })
  check((await lit()) === 1, 'and is lit', await lit())
  await page.waitForFunction(() => !document.querySelector('[data-role=reel]'), null, { timeout: 60000 })
  check((await lit()) === 1, 'to its end', await lit())
  await lies(130)
  check((await lit()) === 0, 'and then left lying', await lit())
}, 'mode=solo&draft=off&e2e=1&seed=3')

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
