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
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: width < 1000 ? 2 : 1, hasTouch: width < 1000, isMobile: width < 1000, reducedMotion: calm ? 'reduce' : 'no-preference' })
  if (pads) await ctx.addInitScript(PADS)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => check(false, 'no page errors', String(e)))
  await page.goto(`${BASE}/?${query}`)
  await page.waitForFunction(() => window.world?.tick > 30, null, { timeout: 60000 })
  return page
}
/** By the stairs, as everybody goes; the cards on the way are left lying. */
const stairs = async (page, floor) => {
  const alone = () => page.evaluate(() => { for (const e of world.entities) if (e.ai) e.dead = true })
  await alone()
  while (await page.evaluate((to) => world.floor < to, floor)) {
    const next = await page.evaluate(() => {
      const me = world.entities.find((e) => e.playerCtl)
      delete me.playerCtl.draft
      Object.assign(world.mission, { complete: true, exitUnlocked: true, lockdownTick: -1e6 })
      Object.assign(me.pos, { x: world.level.exit.x + 0.5, y: world.level.exit.y + 0.5 })
      return world.floor + 1
    })
    await page.waitForFunction((f) => world.floor === f, next, { timeout: 60000 })
  }
  await alone()
  await page.evaluate(() => { delete world.entities.find((e) => e.playerCtl).playerCtl.draft })
  await page.waitForFunction(() => world.director, null, { timeout: 60000 })
  await sleep(1500)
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
/** Whoever it was has their ring and their name. If they never get them: what there was. */
const named = (page) =>
  page.locator('[data-role=reel-name]').waitFor({ state: 'visible', timeout: 60000 }).catch(async () => {
    const seen = await page.evaluate(async () => {
      const since = performance.now()
      for (let i = 0; i < 5; i++) await new Promise((r) => requestAnimationFrame(r))
      const words = (role) => document.querySelector(`[data-role=${role}]`)?.textContent
      return { strip: words('reel-strip'), name: words('reel-name'), over: world.gameOver, floor: world.floor, 'ms a frame': Math.round((performance.now() - since) / 5) }
    })
    throw new Error(`no name in a minute: ${JSON.stringify(seen)}`)
  })
/** One finger down, along `way` with `ms` before each step, and up. */
const finger = async (page, way, ms) => {
  const cdp = await page.context().newCDPSession(page)
  const at = ([x, y]) => [{ x, y, id: 1 }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(way[0]) })
  for (const spot of way) {
    await sleep(ms)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(spot) })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}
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
      await named(page)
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
      'a finger that rests on it': () => finger(page, [[200, 150]], 900),
      'a finger that slides': () => finger(page, [[200, 150], [260, 150], [330, 160], [400, 170]], 60),
      'the right button of a mouse': () => page.mouse.click(200, 150, { button: 'right' }),
      'the wheel, pressed': () => page.mouse.click(200, 150, { button: 'middle' }),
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

  'somebody taps everything twice': async () => {
    // On this machine, and on a phone six times as slow, which is still threading the film
    // when the second tap comes down. The taps are the finger's: nobody waits for an answer.
    for (const slow of [1, 6]) {
      const who = slow > 1 ? 'a slow phone: ' : ''
      const page = await open()
      await trouble(page)
      await over(page)
      await offered(page)
      await sleep(1000)
      const { x, y, width, height } = await button(page).boundingBox()
      const cdp = await page.context().newCDPSession(page)
      const tap = () => [[{ x: x + width / 2, y: y + height / 2, id: 1 }], []].map((touchPoints) =>
        cdp.send('Input.dispatchTouchEvent', { type: touchPoints.length ? 'touchStart' : 'touchEnd', touchPoints }))
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow })
      const taps = tap()
      await sleep(280)
      await Promise.all([...taps, ...tap()])
      await sleep(700)
      check(await running(page), `${who}and sees the film`)
      await Promise.all(tap())
      await sleep(500 * slow)
      check(!(await running(page)) && (await button(page).isVisible()), `${who}which one tap ends, on the very spot where the button is`)
      await sleep(700)
      check(!(await running(page)), `${who}and does not start again`)
    }
  },

  // Deck three. The lights go out four seconds before the end, and are still out when
  // somebody asks to see it again.
  'the lights go out when they went out': async () => {
    const page = await open()
    await stairs(page, 3)
    const room = await page.evaluate(() => {
      const { w, solid, complex } = world.level
      const things = new Set(world.entities.filter((e) => e.kind === 'object').map((e) => Math.floor(e.pos.y) * w + Math.floor(e.pos.x)))
      const free = (x, y) => !solid[y * w + x] && !things.has(y * w + x)
      const span = [...Array(11)].map((_, i) => i - 5)
      for (const { rect: r } of complex.wings)
        for (let y = r.y + 1; y < r.y + r.h - 1; y++)
          for (let x = r.x + 5; x < r.x + r.w - 5; x++)
            if (span.every((d) => free(x + d, y))) {
              Object.assign(world.entities.find((e) => e.playerCtl).pos, { x: x + 0.5, y: y + 0.5 })
              world.director.nextVentAt = world.director.nextLightsAt = 1e9
              return [x, y]
            }
    })
    check(room, 'there is a room in a wing')
    await sleep(1500)
    // On fire, which is as sure as a clock: so it is known now when it will be over.
    await page.evaluate(() => {
      world.revivesLeft = 0
      const me = world.entities.find((e) => e.playerCtl)
      me.health = { hp: 160, max: 160, iframes: 0 }
      me.fx = { burning: { until: 1e9 } }
      window.lit = world.tick
    })
    await page.waitForFunction(() => world.entities.find((e) => e.playerCtl).health.hp <= 130, null, { timeout: 60000 })
    await page.evaluate(() => {
      const { hp } = world.entities.find((e) => e.playerCtl).health
      world.director.nextLightsAt = Math.round(world.tick + (hp * (world.tick - window.lit)) / (160 - hp)) - 120
    })
    await page.waitForFunction(() => world.director.dark, null, { timeout: 60000 })
    const went = await page.evaluate(() => world.director.dark.until - 12 * 30)
    await over(page)
    const end = await page.evaluate(() => world.tick)
    await offered(page)
    await click(page)
    await sleep(300)
    await shot(page, 'lights-on')
    const strip = () => page.evaluate(() => Number(/(\d+) s/.exec(document.querySelector('[data-role=reel-strip]')?.textContent)?.[1]))
    const first = await strip()
    const dark = (end - went) / 30
    check(first > dark, `the film begins before that (at ${first} s, and it was dark for the last ${dark.toFixed(1)})`)
    while ((await strip()) > Math.max(1, Math.floor(dark) - 1)) await sleep(50)
    await shot(page, 'lights-out')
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
    const lasts = []
    for (const calm of [false, true]) {
      const page = await open({ calm })
      await trouble(page)
      await over(page)
      await offered(page)
      // When the strip said what, by the game's own clock: a frame counts for a quarter of a
      // second at most (main.ts), so on a slow machine that clock is not the one on the wall.
      const said = await page.evaluate(
        () =>
          new Promise((done) => {
            const said = []
            let last = performance.now()
            let played = 0
            const look = (now = last) => {
              played += Math.min((now - last) / 1000, 0.25)
              last = now
              const words = document.querySelector('[data-role=reel-strip]')?.textContent
              if (words && words !== said.at(-1)?.[0]) said.push([words, played])
              if (/That was it/.test(words)) done(said)
              else requestAnimationFrame(look)
            }
            document.querySelector('[data-role=see-again]').click()
            look()
          }),
      )
      lasts.push(said.at(-1)[1] - said.at(-2)[1])
      await page.close()
    }
    const [quick, calm] = lasts
    check(quick > 1.6, `slowly at the end: the last second takes ${quick.toFixed(1)}`, quick)
    check(Math.abs(calm - 1) < 0.3, `but at one pace for whoever asked for less motion: ${calm.toFixed(1)}`, calm)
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
    await named(page)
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
      await named(page)
      let worst = ''
      for (let i = 0; i < 12; i++) {
        const [ring, name, foot, hp] = await boxes(page, '[data-role=reel-ring]', '[data-role=reel-name]', '[data-role=reel-strip]', '#hp')
        if (!name) break
        if (!inside(name, width, height) || !apart(name, foot)) worst = JSON.stringify({ name, foot })
        if (!apart(name, ring)) worst ||= JSON.stringify({ name, ring })
        if (!apart(name, hp)) worst ||= JSON.stringify({ name, hp })
        if (i === 0) await shot(page, `who-${at}`)
        await sleep(150)
      }
      check(!worst, `${at}: the name is on the glass, and on nothing`, worst)
      await page.close()
    }
  },
}

for (const [name, scene] of Object.entries(scenes)) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) continue
  console.log(name)
  await scene().catch((e) => check(false, name, String(e)))
  // A page left open goes on drawing its last screen, and the next scene has to share.
  for (const ctx of browser.contexts()) await ctx.close()
}
await browser.close()
console.log(failed ? `${failed} failed` : 'all pass')
process.exit(failed ? 1 : 0)
