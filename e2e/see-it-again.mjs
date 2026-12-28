// "It was the frog." It was not the frog. Mara has the last eight seconds, and a finger
// on the one who did it.
//
// A real page: a run ends, and the card offers its end once more. While it plays there is
// nothing else on the glass, any press ends it, and afterwards the card, the log and the
// run are what they were. On every glass the button, the strip, the ring and the name
// keep clear of the edges and of each other. A run that somebody has meddled with is not
// shown at all.
//
//   node e2e/see-it-again.mjs     (BASE_URL: a served dist/; E2E_CHROMIUM or PW_CHROME; E2E_OUT; ONLY)

import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { PADS } from './pads.mjs'

const BASE = (process.env.BASE_URL ?? 'http://localhost:4173').replace(/\/$/, '')
const OUT = process.env.E2E_OUT ?? join(dirname(fileURLToPath(import.meta.url)), 'output')
const SIZES = [[568, 320], [667, 375], [740, 360], [844, 390], [932, 430], [390, 844], [1280, 720]]
mkdirSync(OUT, { recursive: true })

let failed = 0
const check = (good, what, got = '') => {
  if (!good) failed++
  console.log(`  ${good ? 'ok  ' : 'FAIL'} ${what}${good ? '' : ` (${typeof got === 'string' ? got : JSON.stringify(got)})`}`)
}
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const open = async ({ size: [width, height] = [740, 360], query = 'mode=solo&draft=off&e2e=1&seed=3', pads = false, calm = false } = {}) => {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: width < 1000, isMobile: width < 1000, reducedMotion: calm ? 'reduce' : 'no-preference' })
  if (pads) await ctx.addInitScript(PADS)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => check(false, 'no page errors', String(e)))
  await page.goto(`${BASE}/?${query}`)
  await page.waitForFunction(() => window.world?.tick > 30, null, { timeout: 60000 })
  return page
}
/** An empty floor, two who do not like you, and no way back up. */
const trouble = (page, hp = 90) =>
  page.evaluate((hp) => {
    world.revivesLeft = 0
    const me = world.entities.find((e) => e.playerCtl)
    for (const e of world.entities) {
      if (e.ai) e.dead = true
      if (e.playerCtl) e.health.hp = hp
    }
    const { x, y } = me.pos
    for (const [kind, dx] of [['brute', 5], ['mutant', -5]]) sporefall.verb(`spawn npc ${kind} ${x + dx} ${y}`)
  }, hp)
const over = (page) => page.waitForFunction(() => world.gameOver, null, { timeout: 90000 })
const button = (page) => page.locator('[data-role=see-again]')
const offered = (page) => button(page).waitFor({ state: 'visible', timeout: 20000 })
const running = (page) => page.evaluate(() => !!document.querySelector('[data-role=reel]'))
const ended = (page) => page.waitForFunction(() => !document.querySelector('[data-role=reel]'), null, { timeout: 60000 })
const click = (page) => page.evaluate(() => document.querySelector('[data-role=see-again]').click())
/** All that the end of a run leaves behind: what is kept, and what is said. */
const left = (page) =>
  page.evaluate(() => {
    const kept = Object.fromEntries(Object.entries(localStorage).sort())
    const card = document.querySelector('#headline').parentElement
    const said = [...card.querySelectorAll('*')].filter((e) => !e.children.length && e.offsetWidth && getComputedStyle(e).opacity !== '0').map((e) => e.textContent)
    return JSON.stringify({ kept, said, over: world.gameOver, floor: world.floor, seed: world.seed, run: window.__run?.() })
  })
const shot = (page, name) => page.screenshot({ path: join(OUT, `again-${name}.png`) })
/** On the glass: whole boxes of the parts, in the glass's own px. */
const boxes = (page, ...sel) => page.evaluate((sel) => sel.map((s) => { const e = document.querySelector(s); const q = e?.getBoundingClientRect(); return q && e.checkVisibility() ? { l: q.left, t: q.top, r: q.right, b: q.bottom } : null }), sel)
const inside = (b, w, h) => b && b.l >= -0.5 && b.t >= -0.5 && b.r <= w + 0.5 && b.b <= h + 0.5
const apart = (a, b) => !a || !b || a.r <= b.l + 0.5 || b.r <= a.l + 0.5 || a.b <= b.t + 0.5 || b.b <= a.t + 0.5

/** Four of them on one glass, all rolled, and the last card up. */
const sofa = async (size) => {
  const page = await open({ size, pads: true })
  await page.evaluate(() => window.plugIn(4))
  for (const i of [0, 1, 2, 3]) {
    await page.evaluate((i) => window.press(i, 0, true), i)
    await sleep(250)
    await page.evaluate((i) => window.press(i, 0, false), i)
    await sleep(150)
  }
  await page.waitForFunction(() => world.entities.filter((e) => e.playerCtl).length === 4, null, { timeout: 10000 })
  await trouble(page, 40)
  await over(page)
  await offered(page)
  await sleep(1500)
  return page
}

const scenes = {
  'twice, and nothing has moved': async () => {
    const page = await open()
    await trouble(page)
    await over(page)
    const t0 = Date.now()
    await offered(page)
    check(Date.now() - t0 < 5000, 'it is offered while the card is still being read', Date.now() - t0)
    await sleep(2500)
    const before = await left(page)
    await shot(page, 'card')
    const names = []
    for (const round of [1, 2]) {
      await button(page).tap()
      await sleep(150)
      check(await running(page), `${round}: it plays`)
      const seen = await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.checkVisibility()).map((b) => b.textContent))
      check(seen.length === 0, `${round}: with not one button on the glass`, seen)
      const tick = await page.evaluate(() => world.tick)
      const name = page.locator('[data-role=reel-name]')
      await name.waitFor({ state: 'visible', timeout: 60000 })
      names.push(await name.textContent())
      await shot(page, `who-${round}`)
      await page.waitForFunction(() => /That was it/.test(document.querySelector('[data-role=reel-strip]')?.textContent), null, { timeout: 30000 })
      await sleep(500)
      if (round === 1) await shot(page, 'end')
      await ended(page)
      await sleep(400)
      check((await page.evaluate(() => world.tick)) > tick, `${round}: the station has gone on behind it`)
      const after = await left(page)
      check(after === before, `${round}: the log, the card and the run are what they were`, `${before}\n      ${after}`)
    }
    check(/^\S.*: \d+$/.test(names[0]) && names[0] === names[1], 'both times it was the same one, as hard', names)
    const last = await page.evaluate(() => [...document.querySelectorAll('*')].find((e) => !e.children.length && e.textContent === 'last blow')?.closest('div').parentElement.textContent)
    check(last?.includes(names[0].split(':')[0]), 'and the card says the same', [last, names[0]])
    await shot(page, 'back')
    await page.getByRole('button', { name: 'Run it back' }).tap()
    await page.waitForFunction(() => !world.gameOver && world.tick < 200, null, { timeout: 20000 })
    check(!(await button(page).isVisible()), 'and "Run it back" is one tap, as ever')
  },

  'any press ends it': async () => {
    const page = await open({ pads: true })
    await trouble(page)
    await over(page)
    await offered(page)
    await page.evaluate(() => window.plugIn(1))
    await sleep(1500)
    const run = await page.evaluate(() => world.seed)
    const before = await left(page)
    const presses = {
      'a finger anywhere': () => page.touchscreen.tap(200, 150),
      'a finger on the strip': () => page.touchscreen.tap(400, 345),
      Escape: () => page.keyboard.press('Escape'),
      Space: () => page.keyboard.press('Space'),
      Enter: () => page.keyboard.press('Enter'),
      'the W key': () => page.keyboard.press('KeyW'),
      'A on the controller': async () => {
        await page.evaluate(() => window.press(0, 0, true))
        await sleep(200)
        await page.evaluate(() => window.press(0, 0, false))
      },
      'Start on the controller': async () => {
        await page.evaluate(() => window.press(0, 9, true))
        await sleep(200)
        await page.evaluate(() => window.press(0, 9, false))
      },
    }
    for (const [name, press] of Object.entries(presses)) {
      await click(page)
      await sleep(600)
      check(await running(page), `${name}: it plays`)
      await press()
      await sleep(400)
      check(!(await running(page)), `${name}: and is over`)
      await sleep(300)
      const paused = await page.evaluate(() => !!document.querySelector('[data-role="pause-menu"]')?.checkVisibility())
      check(!paused && (await left(page)) === before && (await page.evaluate(() => world.seed)) === run, `${name}: and has done nothing else`, await left(page))
      await sleep(900)
    }
  },

  'not when somebody has moved the furniture': async () => {
    const page = await open()
    await trouble(page, 240)
    await page.waitForFunction(() => world.entities.find((e) => e.playerCtl).health.hp < 60, null, { timeout: 90000 })
    await page.evaluate(() => { world.entities.find((e) => e.playerCtl).pos.x += 0.001 })
    await over(page)
    await sleep(4000)
    check(!(await button(page).isVisible()), 'it does not come out, so it is not offered')
    await shot(page, 'spoilt')
  },

  'a steady picture': async () => {
    const lengths = []
    for (const calm of [false, true]) {
      const page = await open({ calm })
      await trouble(page)
      await over(page)
      await offered(page)
      await click(page)
      const strip = await page.locator('[data-role=reel-strip]').textContent()
      const t0 = Date.now()
      await page.waitForFunction(() => /That was it/.test(document.querySelector('[data-role=reel-strip]')?.textContent), null, { timeout: 60000 })
      lengths.push([(Date.now() - t0) / 1000, Number(/(\d+) s/.exec(strip)[1])])
      await page.close()
    }
    const [quick, calm] = lengths
    check(quick[0] > quick[1] + 0.6, 'slowly at the end', quick)
    check(Math.abs(calm[0] - calm[1]) < 1.1, 'but at one pace for whoever asked for less motion', calm)
  },

  'four on a sofa': async () => {
    const page = await sofa([1280, 720])
    const before = await left(page)
    await page.evaluate(() => window.press(2, 12, true))
    await sleep(200)
    await page.evaluate(() => window.press(2, 12, false))
    await sleep(200)
    await shot(page, 'sofa-card')
    await page.evaluate(() => window.press(2, 0, true))
    await sleep(500)
    check(await running(page), 'up and A, from the third of them: it plays')
    await page.evaluate(() => window.press(2, 0, false))
    await page.locator('[data-role=reel-name]').waitFor({ state: 'visible', timeout: 60000 })
    check(/to the end of P[1-4]$/.test(await page.evaluate(() => document.querySelector('[data-role=reel-strip]').firstChild.textContent)), 'and says whose end it is')
    await shot(page, 'sofa-who')
    await page.evaluate(() => window.press(3, 1, true))
    await sleep(300)
    check(!(await running(page)), 'the fourth has seen enough')
    await page.evaluate(() => window.press(3, 1, false))
    await sleep(500)
    check((await left(page)) === before, 'and nobody has pressed anything else', await left(page))
  },

  'four round a small one': async () => {
    for (const size of [[568, 320], [667, 375], [852, 393]]) {
      const page = await sofa(size)
      const [b, title, crew, back] = await boxes(page, '[data-role=see-again]', '#headline', '[data-role="crew-last"]', '#restart')
      check(crew && inside(b, ...size) && [title, crew, back].every((o) => apart(b, o)), `${size.join('x')}: the button is on nobody's card`, { b, title, crew, back })
      await shot(page, `sofa-${size.join('x')}`)
      await page.close()
    }
  },

  'it sounds as it did, and then it is quiet': async () => {
    const page = await open()
    await page.evaluate(() => {
      window.heard = []
      for (const make of ['createOscillator', 'createBufferSource']) {
        const real = AudioContext.prototype[make]
        AudioContext.prototype[make] = function (...a) {
          heard.push(performance.now())
          return real.apply(this, a)
        }
      }
    })
    await page.keyboard.press('KeyM') // the first press of anything opens the ears
    await trouble(page)
    await over(page)
    const alive = await page.evaluate(() => heard.length)
    await offered(page)
    await sleep(1500)
    const card = await page.evaluate(() => heard.splice(0).length)
    await click(page)
    await ended(page)
    await sleep(100)
    const film = await page.evaluate(() => heard.splice(0).length)
    await sleep(2000)
    const after = await page.evaluate(() => heard.splice(0).length)
    check(alive > 3 && film > 3, 'blows are heard in it', { alive, film })
    check(film <= card + 3, 'and no more than there were', { film, card })
    check(after === 0, 'and nothing at all over the card', { after })
  },

  'it is felt as it was, by the same hands, and the phone on the table is no hand': async () => {
    const page = await open({ pads: true })
    await page.evaluate(() => {
      window.felt = []
      navigator.vibrate = () => window.felt.push('phone')
      window.plugIn(2)
      window.__pads.forEach((pad, i) => (pad.vibrationActuator = { playEffect: () => (window.felt.push(i), Promise.resolve('complete')), reset: () => Promise.resolve('complete') }))
    })
    for (const i of [0, 1]) {
      await page.evaluate((i) => window.press(i, 0, true), i)
      await sleep(250)
      await page.evaluate((i) => window.press(i, 0, false), i)
      await sleep(150)
    }
    await page.waitForFunction(() => world.entities.filter((e) => e.playerCtl).length === 2, null, { timeout: 10000 })
    await trouble(page, 40)
    await over(page)
    const how = (l) => `${l.filter((x) => x === 0).length} and ${l.filter((x) => x === 1).length} in their hands, ${l.filter((x) => x === 'phone').length} on the table`
    const real = await page.evaluate(() => window.felt.splice(0))
    check([0, 1].every((i) => real.includes(i)) && !real.includes('phone'), `the first time: ${how(real)}`, how(real))
    await offered(page)
    await sleep(1500)
    check(await page.evaluate(() => window.felt.length === 0), 'behind the card nothing is felt')
    await button(page).tap()
    await ended(page)
    const again = await page.evaluate(() => window.felt.splice(0))
    check([0, 1].some((i) => again.includes(i)) && !again.includes('phone'), `and in the film: ${how(again)}`, how(again))
    await sleep(3000)
    check(await page.evaluate(() => window.felt.length === 0), 'and back at the card nothing again')
  },

  'on every glass': async () => {
    for (const [width, height] of SIZES) {
      const page = await open({ size: [width, height] })
      await trouble(page)
      await over(page)
      await offered(page)
      await sleep(600)
      const at = `${width}x${height}`
      const [b, gear, title, chip, ...buttons] = await boxes(page, '[data-role=see-again]', '[data-role="settings-gear"]', '#headline', '[data-role="mission-chip"]', '#restart', '#newseed', '[data-role="what-got-you"]')
      check(inside(b, width, height), `${at}: the button is on the glass`, b)
      check([gear, title, chip, ...buttons].every((o) => apart(b, o)), `${at}: and on nothing else`, { b, gear, title, chip, buttons })
      await shot(page, `card-${at}`)
      await click(page)
      await sleep(700)
      const [strip] = await boxes(page, '[data-role=reel-strip]')
      const cut = await page.evaluate(() => [...document.querySelectorAll('[data-role=reel-strip] span')].filter((s) => s.scrollWidth > s.clientWidth + 1 && s.clientWidth).length)
      check(inside(strip, width, height) && cut === 0, `${at}: the strip is on the glass, whole`, { strip, cut })
      await page.locator('[data-role=reel-name]').waitFor({ state: 'visible', timeout: 60000 })
      let worst = ''
      for (let i = 0; i < 12; i++) {
        const [ring, name, foot, hp] = await boxes(page, '[data-role=reel-ring]', '[data-role=reel-name]', '[data-role=reel-strip]', '#hp')
        if (!name) break
        if (!inside(name, width, height) || !apart(name, foot)) worst = JSON.stringify({ name, foot })
        if (!apart(name, ring)) worst ||= JSON.stringify({ name, ring })
        if (!apart(name, hp)) worst ||= JSON.stringify({ name, hp })
        await sleep(150)
      }
      check(!worst, `${at}: the name is on the glass, and on nothing`, worst)
      await shot(page, `who-${at}`)
      await page.close()
    }
  },
}

for (const [name, scene] of Object.entries(scenes)) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) continue
  console.log(name)
  await scene().catch((e) => check(false, name, String(e)))
}
await browser.close()
console.log(failed ? `${failed} failed` : 'all pass')
process.exit(failed ? 1 : 0)
