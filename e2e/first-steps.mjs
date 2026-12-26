// THE FIRST MINUTE: somebody who has never held the game is shown how to walk and
// how to shoot, until they have. The unit tests (firstSteps.test.ts) check the rules;
// here real fingers, keys and a controller meet the real page.
//
//   • a phone, upright or turned: a ring for each thumb; the real stick takes its
//     place while a thumb is down; a touch and a flick teach nothing; a walk and a
//     round do, for good, on this phone
//   • storage locked: it shows again next time, and nothing breaks
//   • a keyboard plugged into a phone: its keys, not rings; a controller: neither
//   • a desktop: the keys, each gone once used
//   • a guest on a friend's game: the same rings, learned the same way
//
// Run: ./e2e/run-first-steps.sh   (own port + own-server verification)
// Pictures and a film of each part land in $E2E_OUT/first-steps/.

import { chromium } from 'playwright'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { muxVideo, OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4987'
const OUT = join(FILMS, 'first-steps')
mkdirSync(OUT, { recursive: true })

let failures = 0
const check = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok' : 'FAIL'} — ${what}${ok ? '' : `: got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`}`)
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
const LOCKED = `Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('locked', 'SecurityError') } })`

/** What the page shows of the lesson: rings and keys, by name. */
const shown = (page) =>
  page.evaluate(() => {
    const seen = (el) => {
      const r = el?.getBoundingClientRect()
      return !!r && r.width > 0 && getComputedStyle(el).visibility !== 'hidden'
    }
    return [
      ...['walk', 'shoot'].filter((s) => seen(document.querySelector(`[data-first-step="${s}"]`))).map((s) => `${s} ring`),
      ...['walk', 'shoot'].filter((s) => seen(document.querySelector(`[data-first-key="${s}"]`))).map((s) => `${s} key`),
    ]
  })
const standing = (page) => page.evaluate(() => Math.round(window.world.entities.find((e) => e.playerCtl).pos.x * 10) / 10)

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const scene = async (name, ctxOpts, play, { init, query = 'mode=solo&draft=off&seed=3', context } = {}) => {
  console.log(name)
  const videoDir = join(OUT, `video-${name}`)
  rmSync(videoDir, { recursive: true, force: true })
  const ctx = context ?? (await browser.newContext({ ...ctxOpts, recordVideo: { dir: videoDir, size: ctxOpts.viewport } }))
  if (init) await ctx.addInitScript(init)
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  const enter = async (q = query) => {
    await page.goto(`${BASE}/?${q}`)
    await page.waitForFunction(() => window.world?.tick > 30, null, { timeout: 90000 })
    // Nobody else about: this is a lesson.
    await page.evaluate(() => window.world.entities.forEach((e) => e.ai && (e.dead = true)))
    await page.waitForTimeout(300)
  }
  let n = 0
  const shot = (label) => page.screenshot({ path: join(OUT, `${name}-${++n}-${label}.png`) })
  const cdp = await ctx.newCDPSession(page)
  const down = new Map()
  const touch = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [...down].map(([id, [x, y]]) => ({ id, x, y })) })
  // Fingers in stage px: a portrait phone turns the stage a quarter to the right.
  const { width: w, height: h } = ctxOpts.viewport
  const at = (x, y) => (w < h ? [w - y, x] : [x, y])
  const [W, H] = [Math.max(w, h), Math.min(w, h)]
  const finger = {
    down: async (id, x, y) => (down.set(id, at(x, y)), await touch('touchStart'), page.waitForTimeout(150)),
    move: async (id, x, y) => (down.set(id, at(x, y)), await touch('touchMove')),
    up: async (id) => (down.delete(id), await touch('touchEnd'), page.waitForTimeout(250)),
  }
  await enter()
  await play({ page, enter, shot, finger, W, H })
  check(`${name}: no page errors`, errs, [])
  await ctx.close()
  const { mp4 } = muxVideo(`first-steps-${name}`, videoDir)
  console.log(`  film ${mp4}`)
}

const phone = (width, height) => ({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
const BOTH = ['walk ring', 'shoot ring']
const thumbs = async ({ page, enter, shot, finger, W, H }) => {
  check('at rest, a ring for each thumb', await shown(page), BOTH)
  await shot('at-rest')
  const [left, right, y] = [83, W - 201, H - 69]
  await finger.down(1, left, y)
  check('a thumb down: its real stick, and the other ring', await shown(page), ['shoot ring'])
  await shot('thumb-down')
  await finger.up(1)
  check('lifted without a step: the ring is back', await shown(page), BOTH)
  const from = await standing(page)
  await finger.down(1, left, y)
  await finger.move(1, left + 50, y)
  await page.waitForTimeout(700)
  await shot('walking')
  await finger.up(1)
  check('he did walk', (await standing(page)) - from > 1.5, true)
  check('walked: one ring left', await shown(page), ['shoot ring'])
  await finger.down(2, right, y)
  await finger.up(2)
  check('a tap on the right is no shot', await shown(page), ['shoot ring'])
  await finger.down(2, right, y)
  await finger.move(2, right + 50, y)
  await page.waitForTimeout(400)
  await shot('firing')
  await finger.up(2)
  check('fired: none left', await shown(page), [])
  await shot('learned')
  await enter()
}

await scene('smallest-phone', phone(568, 320), async (a) => {
  await thumbs(a)
  check('and none the next time', await shown(a.page), [])
})
await scene('turned-phone', phone(360, 740), async (a) => {
  await thumbs(a)
  check('and none the next time', await shown(a.page), [])
})
await scene(
  'locked-storage',
  phone(852, 393),
  async (a) => {
    await thumbs(a)
    check('nowhere to write it down: both again', await shown(a.page), BOTH)
  },
  { init: LOCKED },
)
await scene('phone-with-keyboard', phone(852, 393), async ({ page, shot, finger, W, H }) => {
  check('a phone is for thumbs', await shown(page), BOTH)
  await page.keyboard.down('KeyD')
  await page.waitForTimeout(1200)
  await page.keyboard.up('KeyD')
  check('walked by key: the other key, no rings', await shown(page), ['shoot key'])
  await shot('typing')
  await finger.down(1, W / 2 - 60, H - 120)
  await finger.up(1)
  check('a finger again: rings again', await shown(page), BOTH)
})
await scene(
  'controller',
  phone(852, 393),
  async ({ page, shot, finger, W, H }) => {
    check('plugged in and left alone: still thumbs', await shown(page), BOTH)
    await page.evaluate(() => window.plugIn())
    await page.waitForTimeout(400)
    await page.evaluate(() => window.press(0, true))
    await page.waitForTimeout(400)
    await page.evaluate(() => window.press(0, false))
    await page.waitForTimeout(400)
    check('it plays: no hint for hands that are not there', await shown(page), [])
    await shot('controller')
    await finger.down(1, W / 2 - 60, H - 120)
    await finger.up(1)
    check('the phone picked up again: rings again', await shown(page), BOTH)
  },
  { init: PAD },
)
await scene('desktop', { viewport: { width: 1280, height: 720 } }, async ({ page, enter, shot }) => {
  check('the keys, no rings', await shown(page), ['walk key', 'shoot key'])
  await shot('at-rest')
  await page.keyboard.down('KeyD')
  await page.waitForTimeout(900)
  await page.keyboard.up('KeyD')
  await page.waitForTimeout(200)
  check('walked: one left', await shown(page), ['shoot key'])
  await page.mouse.move(900, 300)
  await page.keyboard.press('Space', { delay: 120 })
  await page.waitForTimeout(400)
  check('fired: none left', await shown(page), [])
  await enter()
  check('and none the next time', await shown(page), [])
})

// Two phones, one game: the friend who joins is as new as the one who asked them.
{
  console.log('guest')
  const ctx = await browser.newContext(phone(740, 360))
  const errs = []
  const open = async (q) => {
    const page = await ctx.newPage()
    page.on('pageerror', (e) => errs.push(String(e)))
    await page.goto(`${BASE}/?transport=tabs&room=first-${process.pid}&${q}`)
    return page
  }
  const host = await open('mode=host&draft=off&seed=3&name=Host')
  const guest = await open('mode=join&name=Guest')
  await host.waitForFunction(() => document.querySelectorAll('#players > div').length >= 2, null, { timeout: 90000 })
  await host.getByRole('button', { name: 'Start game' }).click()
  await guest.waitForFunction(() => window.world?.entities?.length > 1, null, { timeout: 90000 })
  await host.evaluate(() => window.world.entities.forEach((e) => e.ai && (e.dead = true)))
  await guest.bringToFront()
  await guest.waitForTimeout(1500)
  check('the guest gets both rings', await shown(guest), BOTH)
  const cdp = await ctx.newCDPSession(guest)
  const drag = async (x, y, ms) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 50, y }] })
    await guest.waitForTimeout(ms)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await guest.waitForTimeout(300)
  }
  await drag(740 - 201, 291, 1500)
  check('fired: only the walk left', await shown(guest), ['walk ring'])
  await guest.screenshot({ path: join(OUT, 'guest-1-fired.png') })
  await drag(83, 291, 1500)
  check('walked: none left', await shown(guest), [])
  check('guest: no page errors', errs, [])
  await ctx.close()
}

await browser.close()
if (failures) {
  console.error(`${failures} FAILED`)
  process.exit(1)
}
console.log('first steps: all ok')
