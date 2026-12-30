// Bram's phone is the oldest of the four. He taps "Solo run", and for two seconds it is
// as if nobody had come in. So he taps again, and that one lands on a card he never saw.
//
// The real page with a real finger, on a processor four times slower, and every picture
// that comes to the glass kept:
//
//   • the button he pressed is lit on a PICTURE, long before the station stands
//   • the taps he makes meanwhile start nothing twice and take no card, and nor does the
//     last of them: he stops a third of a second after he has seen the cards, not before
//   • the first one after that takes its card at once
//   • "Start game", "Run it back" and "New map" the same, in the pause and when it is over
//   • a host with a room on the relay as well, who has a log to open first: no empty glass,
//     and the line is as thin as it gets
//   • nothing stays lit or dim, and the sound woke up in the press as ever
//
//   E2E_CHROMIUM=... [BASE_URL=https://.../betas/<name>] node e2e/it-heard-you.mjs

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { OUT as FILMS } from './lib.mjs'
import { startWrangler } from './ws-lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4992'
const OUT = join(FILMS, 'it-heard-you')
mkdirSync(OUT, { recursive: true })
let failed = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}`)
  if (!ok) failed++
}
const proxy = /^https/.test(BASE) && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME, proxy })
/** Looks at pictures. */
const darkroom = await browser.newPage()
const colourAt = (png, x, y) =>
  darkroom.evaluate(async ([png, x, y]) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob())
    const at = new OffscreenCanvas(1, 1).getContext('2d')
    at.drawImage(img, -Math.round(x * img.width), -Math.round(y * img.height))
    return [...at.getImageData(0, 0, 1, 1).data].slice(0, 3)
  }, [png, x, y])
/** #ffd76a, give or take. */
const gold = ([r, g, b]) => Math.abs(r - 255) + Math.abs(g - 215) + Math.abs(b - 106) < 30

const SIZE = { width: 852, height: 393 }
const inRun = () => window.world?.tick > 40
const button = (words) => `button:has-text("${words}")`
const WAYS = [
  { name: 'Solo run', url: '/?seed=7', press: button('Solo run'), cards: true },
  { name: "Today's station", url: '/', press: button("Today's station"), cards: true },
  { name: 'Solo run, by key', url: '/?seed=7', press: button('Solo run'), key: true, cards: true },
  { name: 'Start game', url: `/?room=heard${process.pid}`, before: [button('Host co-op')], press: button('Start game') },
  { name: 'Start game, online', url: '/', online: true, before: [button('Play online'), '[data-role=online-host]'], press: button('Start game'), cards: true },
  { name: 'Run it back', url: '/?mode=solo&seed=7&draft=off', run: true, before: ['[data-role=pause-button]', '[data-role=pause-run-it-back]'], press: '[data-role=pause-run-it-back]' },
  { name: 'New map', url: '/?mode=solo&seed=7&draft=off', run: true, before: ['[data-role=pause-button]', '[data-role=pause-new-seed]'], press: '[data-role=pause-new-seed]' },
  { name: 'Run it back, once it is over', url: '/?mode=solo&seed=7&draft=off&debug', run: true, over: true, press: '#restart' },
  { name: 'New map, once it is over', url: '/?mode=solo&seed=7&draft=off&debug', run: true, over: true, press: '#newseed' },
]

const only = process.env.ONLY?.split(';')
/** A room needs a relay. */
const relay = !proxy && (!only || only.some((n) => n.endsWith('online'))) ? await startWrangler(8787) : undefined
for (const way of WAYS) {
  if (only && !only.includes(way.name)) continue
  console.log(way.name)
  const context = await browser.newContext({ viewport: SIZE, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    window.speakers = []
    const Real = window.AudioContext
    window.AudioContext = class extends Real {
      constructor(...a) {
        super(...a)
        window.speakers.push(this)
      }
    }
  })
  const cdp = await context.newCDPSession(page)
  await page.goto((way.online && relay ? 'http://localhost:8787' : BASE) + way.url)
  if (way.run) await page.waitForFunction(inRun, null, { timeout: 90000 })
  if (way.over)
    await page.evaluate(() => {
      delete world.calm
      world.revivesLeft = 0
      sporefall.verb(`kill ${world.entities.find((e) => e.playerCtl).id}`)
    })
  for (const sel of way.before ?? []) {
    await page.locator(sel).first().tap({ timeout: 60000 })
    await page.waitForTimeout(400)
  }
  const b = page.locator(way.press).first()
  await b.waitFor({ state: 'visible', timeout: 90000 })
  await page.waitForTimeout(900) // whoever just came up looks first
  const box = await b.boundingBox()
  // On a phone the first card comes up under the lower half of "Solo run".
  const at = { x: box.x + box.width / 2, y: box.y + box.height * 0.75 }
  // Where there are no words.
  const bare = [(box.x + box.width - 14) / SIZE.width, (box.y + box.height / 2) / SIZE.height]
  const quiet = page.evaluate(() => window.speakers.map((s) => s.state))
  const pictures = []
  cdp.on('Page.screencastFrame', (f) => {
    pictures.push([f.metadata.timestamp, f.data])
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
  })
  const before = await quiet
  if (way.run) await page.evaluate(() => (window.old = world))
  // From here on whatever is still to come comes slowly, and is never there already.
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 50_000, uploadThroughput: 50_000 })
  /** When there was something new on the glass. A page tells it by itself: asked, it answers late. */
  let saw = Infinity
  await page.exposeFunction('iSeeIt', () => (saw = Math.min(saw, Date.now())))
  await page.evaluate((cards) => {
    window.bare = 0
    let told = false
    const look = () => {
      if (!told && window.world && window.world !== window.old && document.querySelector(cards ? '.draft-card' : '[data-role=pause-button]')) {
        told = true
        window.iSeeIt()
      }
      if (!document.querySelector('[data-role=start-menu], [data-role=lobby], [data-role=pause-button]')) window.bare++
      requestAnimationFrame(() => setTimeout(look))
    }
    look()
  }, !!way.cards)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 })
  await page.waitForTimeout(500)
  if (way.key) await b.focus()
  // Nobody waits for the page here: a finger does not either.
  const finger = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints }).catch(() => {})
  const tap = () => (finger('touchStart', [at]), finger('touchEnd', []))
  const from = Date.now() / 1000
  if (way.key) page.keyboard.press('Enter').catch(() => {})
  else tap()
  let taps = 0
  for (const end = Date.now() + 60000; Date.now() < end; taps++) {
    await new Promise((r) => setTimeout(r, 190))
    if (Date.now() - saw > 330) break
    tap()
  }
  await page.waitForFunction(() => window.world && window.world !== window.old && window.world.tick > 2, null, { timeout: 60000 })
  await page.waitForTimeout(1500)
  await cdp.send('Page.stopScreencast')
  let first, next
  for (const [t, png] of pictures.filter(([t]) => t >= from)) {
    const lit = gold(await colourAt(png, ...bare))
    if (lit && !first) {
      first = t - from
      writeFileSync(join(OUT, `${way.name.replace(/\W+/g, '-').toLowerCase()}.png`), Buffer.from(png, 'base64'))
    }
    if (first !== undefined && !lit) {
      next = t - from
      break
    }
    if (t - from > 6) break
  }
  check(first < 0.9, 'the button is lit on a picture', first === undefined ? 'never' : `after ${first.toFixed(2)} s`)
  check(next > first, 'and stays lit until there is something else to see', next === undefined ? 'for good' : `${next.toFixed(2)} s`)
  const now = await page.evaluate(() => {
    const me = world.entities.find((e) => e.playerCtl)
    return { cards: !!me.playerCtl.draft, mods: me.loadout.inventory.flatMap((s) => s.mods ?? []).length, still: document.querySelectorAll('[data-heard], [data-answers]').length, menus: document.querySelectorAll('[data-role=start-menu], [data-role=lobby]').length, bare: window.bare }
  })
  check(now.mods === 0 && (!way.cards || now.cards), `the ${taps} taps he made until he had seen it took nothing`, now)
  check(now.still === 0 && now.menus === 0, 'nothing is left lit, dim or standing there', now)
  check(now.bare === 0, 'the glass was never empty', now.bare)
  if (way.cards && now.cards) {
    const card = page.locator('[data-role=draft-screen] .draft-card, .draft-card').first()
    const spot = await card.boundingBox()
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: spot.x + spot.width / 2, y: spot.y + spot.height / 2 }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    const took = await page.waitForFunction(() => world.entities.find((e) => e.playerCtl).loadout.inventory.some((s) => s.mods?.length), null, { timeout: 5000 }).then(() => true, () => false)
    check(took, 'and a tap on a card that is there takes it', took)
  }
  const sound = await page.evaluate(() => window.speakers.map((s) => s.state))
  check(sound.includes('running'), 'the sound is on', { before, sound })
  check(errors.length === 0, 'no errors', errors)
  await context.close()
}
await browser.close()
await relay?.stop()
console.log(failed ? `${failed} FAILED` : 'all pass')
process.exit(failed ? 1 : 0)
