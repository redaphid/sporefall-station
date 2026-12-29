// Noor's thumb slid in from the edge of the glass, for that is where the stick is. To the
// phone it meant "back", and back there was a page about gluing chair legs.
//
// The real page, with a page before it and one after, and the browser's own way back.
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=part of a scene] node e2e/back-key.mjs

import { chromium } from 'playwright'
import { setTimeout as sleep } from 'node:timers/promises'

const BASE = (process.env.BASE_URL ?? 'http://localhost:4173').replace(/\/$/, '')
const CHAIRS = 'data:text/html,<title>chairs</title>How to glue a chair leg'
let failures = 0
const check = (ok, what, got = '') => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}`)
  if (!ok) failures++
}
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME })

const scene = async (name, play) => {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  console.log(name)
  const page = await (await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true })).newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(CHAIRS)
  const button = (words) => page.locator('button').filter({ hasText: words }).filter({ visible: true }).first()
  const at = {
    page,
    button,
    /** From the start menu into a run in which nobody means any harm. */
    run: async () => {
      await button('Solo run').waitFor({ timeout: 60000 })
      await button('Solo run').tap()
      await at.quiet()
    },
    quiet: async () => {
      await page.waitForFunction(() => window.world?.tick > 10, null, { timeout: 60000 })
      await page.evaluate(() => {
        delete world.entities.find((e) => e.playerCtl).playerCtl.draft
        for (const e of world.entities) if (e.ai) e.dead = true
      })
    },
    back: async () => {
      await page.goBack({ waitUntil: 'commit', timeout: 5000 }).catch(() => {}) // a page that stays does not commit
      await sleep(500)
    },
    left: () => page.url() === CHAIRS,
    card: () => page.locator('[data-role=pause-menu]').isVisible(),
    tick: () => page.evaluate(() => window.world?.tick),
    pages: () => page.evaluate(() => history.length),
    resume: async () => {
      await sleep(700) // the card takes no press in its first moment
      await button('Resume').tap()
      await sleep(200)
    },
  }
  await play(at).catch((e) => check(false, 'it was played to the end', String(e).slice(0, 300)))
  check(!errors.length, 'no page errors', errors)
  await page.context().close()
}

await scene('once, twice, and forward again', async ({ page, run, back, left, card, tick, resume }) => {
  await page.goto(BASE + '/')
  await run()
  await sleep(1500)
  await back()
  check(!left() && (await card()), 'the card is up')
  const stands = await tick()
  await sleep(500)
  check((await tick()) === stands, 'and the station waits', stands)
  await back()
  check(left(), 'once more: they are gone', page.url().slice(0, 40))
  await page.goForward({ waitUntil: 'commit' })
  await page.waitForFunction(() => window.world?.tick > 0, null, { timeout: 60000 }).catch(() => {})
  await sleep(500)
  check((await tick()) === stands && (await card()), 'forward again: the same moment, and the card', { stands, now: await tick() })
  await resume()
  await sleep(300)
  check((await tick()) > stands, 'and on they play')
  await back()
  check(!left() && (await card()), 'and Back is the card again')
})

await scene('twenty times', async ({ page, run, back, left, card, pages, resume, tick }) => {
  await page.goto(BASE + '/')
  await run()
  const deep = await pages()
  let up = 0
  for (let i = 0; i < 20; i++) {
    await back()
    if (await card()) up++
    await resume()
  }
  check(up === 20, 'the card every time', up)
  const before = await tick()
  await sleep(400)
  check((await tick()) > before, 'and on they play')
  check((await pages()) === deep, 'and no page more behind them', { deep, now: await pages() })
  await back()
  await back()
  check(left(), 'twice, and they are out')
})

await scene('five runs, and five times the main menu', async ({ page, button, run, back, left, pages }) => {
  await page.goto(BASE + '/')
  const deep = []
  for (let i = 0; i < 5; i++) {
    await run()
    await page.locator('[data-role=pause-button]').tap()
    await sleep(700)
    const gone = page.waitForEvent('load')
    await button('Main menu').tap()
    await sleep(300)
    if (await button('ress again').isVisible().catch(() => false)) await button('ress again').tap()
    await gone
    await button('Solo run').waitFor({ timeout: 60000 })
    deep.push(await pages())
  }
  check(new Set(deep).size === 1, 'the pages behind them do not pile up', deep)
  await back()
  check(left(), 'and from the menu one Back is enough', page.url().slice(0, 40))
})

await scene('what lies open over a run', async ({ page, run, back, left, card }) => {
  await page.goto(BASE + '/')
  await run()
  const open = () => page.evaluate(() => !!document.querySelector('[data-role=settings-close]')?.checkVisibility())
  const gear = async () => {
    await page.locator('button[aria-label="Settings"]').tap()
    await sleep(300)
  }
  await gear()
  check(await open(), 'the settings are open')
  await back()
  check(!left() && !(await open()) && !(await card()), 'Back closes them, and nothing else')
  await back()
  check(!left() && (await card()), 'once more, without a touch in between: the card')
  await sleep(700)
  await gear()
  await back()
  check(!left() && !(await open()) && (await card()), 'open over the card they close first')
  await back()
  check(left(), 'and then it is out')
})

await scene('the pages before a run', async ({ page, button, back, left, pages }) => {
  await page.goto(BASE + '/')
  const menu = () => button('Solo run').isVisible()
  const shown = (what) => page.evaluate((what) => !!document.querySelector(what)?.checkVisibility(), what)
  await button('Solo run').waitFor({ timeout: 60000 })
  const deep = await pages()
  for (const [press, what] of [
    ['Settings', '[data-role=settings-close]'],
    ['Test scenarios', '[data-role=test-scenarios]'],
    ['Play online', '[data-role=online-code]'],
  ]) {
    await button(press).tap()
    await page.waitForFunction((what) => document.querySelector(what)?.checkVisibility(), what, { timeout: 10000 })
    await sleep(200)
    await back()
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => /Solo run/.test(b.textContent) && b.checkVisibility()), null, { timeout: 30000 }).catch(() => {})
    check(!left() && !(await shown(what)) && (await menu()), `${press}: Back is the menu again`, page.url().slice(0, 60))
  }
  check((await pages()) <= deep + 1, 'and nothing piles up', { deep, now: await pages() })
  await back()
  check(left(), 'from the menu itself it is out', page.url().slice(0, 40))
})

await scene('the page is loaded anew', async ({ page, button, run, quiet, back, left, card }) => {
  await page.goto(BASE + '/')
  await button('Test scenarios').waitFor({ timeout: 60000 })
  await button('Test scenarios').tap()
  await sleep(500)
  await page.reload()
  await button('Solo run').waitFor({ timeout: 60000 })
  await back()
  check(left(), 'with a list open: it is gone, and so is its Back', page.url().slice(0, 40))
  await page.goto(BASE + '/')
  await run()
  await page.locator('button[aria-label="Settings"]').tap()
  await sleep(1800)
  await page.reload()
  await quiet().catch(() => {}) // back in the run by itself, at its card
  await sleep(500)
  check(await card(), 'in a run with the settings open: they are back at the card')
  await back()
  check(left(), 'and one Back is out', page.url().slice(0, 40))
})

await scene('the last screen', async ({ page, run, back, left }) => {
  await page.goto(BASE + '/')
  await run()
  await page.evaluate(() => {
    world.revivesLeft = 0
    const me = world.entities.find((e) => e.playerCtl)
    me.dead = true
    me.health.hp = 0
  })
  await page.waitForFunction(() => world.gameOver, null, { timeout: 20000 })
  await sleep(1000)
  await back()
  check(left(), 'one Back, as ever')
})

await scene('a thumb on the stick', async ({ page, run, back, card, resume }) => {
  await page.goto(BASE + '/?seed=3') // with room to walk
  await run()
  const cdp = await page.context().newCDPSession(page)
  const me = () => page.evaluate(() => { const { x, y } = world.entities.find((e) => e.playerCtl).pos; return [x, y] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 120, y: 250, id: 1 }] })
  for (let x = 120; x <= 170; x += 10) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: 250, id: 1 }] })
  const from = await me()
  await sleep(500)
  const to = await me()
  check(Math.hypot(to[0] - from[0], to[1] - from[1]) > 0.3, 'they walk', { from, to })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }) // the phone takes the finger for its own
  await back()
  check(await card(), 'the card is up')
  await resume()
  const stand = await me()
  await sleep(700)
  const still = await me()
  check(Math.hypot(still[0] - stand[0], still[1] - stand[1]) < 0.05, 'and afterwards nobody walks by themselves', { stand, still })
})

// Anything a film asks a page counts as a press there, so this one only listens.
await scene('a run nobody has touched', async ({ page, back, left }) => {
  await page.addInitScript(() => {
    let last = 0
    setInterval(() => {
      if (window.world?.tick > last + 10) console.log(`tick ${(last = window.world.tick)} pages ${history.length} pressed ${navigator.userActivation.hasBeenActive}`)
    }, 100)
  })
  const said = []
  page.on('console', (m) => /^tick/.test(m.text()) && said.push(m.text()))
  await page.goto(BASE + '/?mode=solo&seed=3')
  while (said.length < 3) await sleep(200)
  await back()
  check(left(), 'Back does what it always did', { said: said.at(-1), at: page.url().slice(0, 40) })
})

await browser.close()
console.log(`[back-key] ${failures ? `${failures} failed` : 'she never got to the chair legs'}`)
process.exit(failures ? 1 : 0)
