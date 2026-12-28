// Bram went down with a thumb still on the button. The card comes up over the fight,
// and for as long as Bram goes on hammering it must not hear a thing: not the way out
// of Odile's game, not a new run, not the front menu behind it.
//
// Ten seconds of hammering, by keyboard and by controller: a friend who is down, a
// friend who is dead for good, a friend whose host has left, and somebody alone. Then
// the hands stop, and the same button does what it says.
//
//   E2E_CHROMIUM=... [BASE_URL=https://.../betas/<name>] [ONLY=alone] node e2e/leftover-presses.mjs
//
// Pictures land in E2E_OUT: "left-<case>-end.png", and of the controller one a second.

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BASE, check, OUT, phone, playAll, room } from './crew.mjs'

const HAMMERED = 10_000
const RESTED = 800
const ROLL = 1
const A = 0
const RIGHT = 15

/** A controller, there from the first moment of every page. Left beating, it beats on
 * through the change from one page to the next. */
const plugIn = () => {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }))
  window.pad = buttons
  const it = { id: 'test', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons, timestamp: 0 }
  navigator.getGamepads = () => [it]
  if (!location.protocol.startsWith('http')) return // the blank page before the first
  let beaten
  setInterval(() => {
    const beat = sessionStorage.beat
    const b = buttons[beat ?? beaten]
    if (b) b.pressed = !!beat && !b.pressed
    beaten = beat
  }, 90)
}
/** A press the page has seen, down and up again: it looks at a controller once a frame,
 * and on a busy machine a press of 80 ms can come and go between two of them. */
const push = (page, button, ms = 80) =>
  page.evaluate(async ([button, ms]) => {
    const seen = async (ms) => {
      await new Promise((f) => setTimeout(f, ms))
      for (let i = 0; i < 2; i++) await new Promise((f) => requestAnimationFrame(f))
    }
    pad[button].pressed = true
    await seen(ms)
    pad[button].pressed = false
    await seen(60)
  }, [button, ms])
/** Hands off, for as long as it takes the page to believe it. A slow frame counts for no
 * more than 100 ms of rest (restedHands.ts), so 600 ms can take it a good deal longer. */
const rest = (page) =>
  page.evaluate(async (ms) => {
    let was = performance.now()
    for (let still = 0; still < ms; ) {
      await new Promise((f) => requestAnimationFrame(f))
      const now = performance.now()
      still += Math.min(now - was, 100)
      was = now
    }
  }, RESTED).catch(() => {}) // on its way to another page
/** What the thumb was doing when it happened, on and on until told to stop, and how to
 * press on purpose. The keys do not wait for the page: it may be busy, or gone. */
const HANDS = {
  Space: {
    start: async (page) => {
      const cdp = await page.context().newCDPSession(page)
      let waiting = 0 // this page is slow: do not bury it
      const key = (type) => void (waiting++, cdp.send('Input.dispatchKeyEvent', { type, code: 'Space', key: ' ', windowsVirtualKeyCode: 32, ...(type === 'keyDown' ? { text: ' ' } : {}) }).catch(() => {}).then(() => waiting--))
      let down = false
      const stroke = () => waiting < 3 && key((down = !down) ? 'keyDown' : 'keyUp')
      stroke()
      const beat = setInterval(stroke, 120)
      return async () => {
        clearInterval(beat)
        if (down) key('keyUp')
      }
    },
    press: (page) => page.keyboard.press('Space', { delay: 60 }),
  },
  roll: {
    start: async (page, button = ROLL) => {
      await page.evaluate((b) => void (sessionStorage.beat = b), button)
      return () => page.evaluate(() => void delete sessionStorage.beat)
    },
    press: (page) => push(page, A).catch(() => {}), // the page may be gone by then
  },
}

const LOOK = () => {
  const up = (el) => !!el && el.getClientRects().length > 0
  const text = (q) => (up(document.querySelector(q)) ? document.querySelector(q).textContent.trim() : '')
  const v = window.__sporefall?.peekView?.()
  if (window.stillHere && window.world && window.world !== window.ran) window.ran = (window.runs = (window.runs ?? 0) + 1, window.world)
  return {
    here: !!window.stillHere,
    run: v?.runEpoch ?? window.runs,
    tick: v?.tick ?? window.world?.tick,
    front: up(document.querySelector('[data-role=start-menu]')),
    card: text('#headline'),
    seat: up(document.querySelector('[data-role=seat-bar]')),
    armed: document.querySelectorAll('[data-armed]').length,
    ring: [...document.querySelectorAll('button')].filter((b) => up(b) && b.style.boxShadow.includes('0px 0px 0px 3px')).map((b) => b.textContent.trim()).join('+'),
    left: up(document.querySelector('[data-role=pause-main-menu]')),
  }
}
const look = (page) => page.evaluate(LOOK).catch((e) => ({ gone: String(e).slice(0, 60) }))

/** The page writes down itself when it was first led astray. Asked from outside all the
 * time, and hammered on as well, a slow one gets to nothing else, not even its line. */
const settle = async (page) => {
  await page.evaluate(() => void (window.stillHere = true))
  const { run } = await look(page)
  await page.evaluate((run) => {
    delete sessionStorage.astray
    const astray = (how) => void (sessionStorage.astray ??= JSON.stringify({ how, at: Date.now() }))
    addEventListener('pagehide', () => astray('left the page'))
    setInterval(() => {
      const v = window.__sporefall?.peekView?.()
      if (v ? v.runEpoch !== run : window.world !== (window.ranHere ??= window.world)) astray('another run')
      else if (document.querySelector('[data-armed]')) astray('half way out')
    }, 50)
  }, run)
}
/** Hammer for ten seconds, four or five presses in each, and never a pause. Returns how
 * it was led astray and after how many ms, or null. */
const hammer = async (page, how, name, ms = HAMMERED, button) => {
  const stop = await HANDS[how].start(page, button)
  const t0 = Date.now()
  for (let s = 0; name && how === 'roll' && s < 3; s++) {
    await sleep(t0 + s * 1000 - Date.now())
    await page.screenshot({ path: join(OUT, `left-${name}-${how}-${s}.png`) }).catch(() => {})
  }
  await sleep(t0 + ms - Date.now())
  if (name) await page.screenshot({ path: join(OUT, `left-${name}-${how}-end.png`) }).catch(() => {})
  await stop()
  const astray = await page.evaluate(() => sessionStorage.astray && JSON.parse(sessionStorage.astray)).catch(() => ({ how: 'gone', at: Date.now() }))
  return astray ? { how: astray.how, after: astray.at - t0 } : null
}

/** Somebody's run, on a floor with nobody else on it. */
const alone = async () => {
  const { ctx } = await phone('Odile')
  await ctx.addInitScript(plugIn)
  const page = await ctx.newPage()
  await page.goto(`${BASE}/?mode=solo&seed=3&draft=off&debug`)
  await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 60000 })
  await settle(page)
  return page
}
const fell = (page, slot, forGood) =>
  page.evaluate(([slot, forGood]) => {
    const e = world.entities.find((e) => e.playerCtl?.playerId === slot)
    for (const o of world.entities) if (o.ai && slot === 0) o.dead = true
    e.playerCtl.downed = { bleedTicks: 900, reviveProgress: 0 }
    e.health.hp = 0
    if (forGood) world.revivesLeft = 0, (e.dead = true)
  }, [slot, forGood])
/** Leaves by the way out, on purpose, and goes on hammering on the front menu. */
const outAndStillAtIt = async (page, how) => {
  await rest(page)
  const s = await look(page)
  check(s.ring === '', `${how}: with only the way out to press, no ring stands on it`, JSON.stringify(s))
  await HANDS[how].press(page)
  await HANDS[how].press(page)
  check((await look(page)).here, `${how}: and a press goes nowhere`)
  if (how === 'roll') await push(page, RIGHT)
  else await page.locator('[data-role=gameover-main-menu]:visible, [data-role=seat-menu]:visible').first().focus()
  check((await look(page)).ring === 'Main menu', `${how}: sent there, the ring stands on Main menu`, JSON.stringify(await look(page)))
  await HANDS[how].press(page)
  const t0 = Date.now()
  const stop = await HANDS[how].start(page) // the second press is the first of many
  if (how === 'roll') await HANDS[how].press(page)
  const out = await page.waitForSelector('[data-role=start-menu]', { timeout: 15000 }).then(() => true, () => false)
  await sleep(t0 + 8000 - Date.now())
  const f = await look(page)
  await page.screenshot({ path: join(OUT, `left-front-menu-${how}.png`) })
  await stop()
  check(out && f.front && f.tick === undefined, `${how}: two presses leave, and hammering on for eight seconds starts no other run`, JSON.stringify(f))
  await rest(page)
  await HANDS[how].press(page)
  check(await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 20000 }).then(() => true, () => false), `${how}: and one on purpose does`)
}

const cases = {}
for (const how of Object.keys(HANDS)) {
  for (const forGood of [false, true]) {
    const what = forGood ? 'dead for good' : 'down'
    cases[`friend ${what}, ${how}`] = async (name) => {
      console.log(name, `(${Math.round(performance.now() / 1000)} s)`)
      const r = await room({ plug: plugIn, scale: 1 })
      await settle(r.page)
      const was = await look(r.page)
      // Odile stands right there and is no help: the card has to stay for the whole of it.
      await r.host.evaluate(() => setInterval(() => { for (const e of world.entities) if (e.playerCtl?.downed) e.playerCtl.downed.reviveProgress = 0 }, 30))
      await hammer(r.page, how, '', 600) // in the fight
      await fell(r.host, 1, forGood)
      const gone = await hammer(r.page, how, `friend-${forGood ? 'dead' : 'down'}`)
      const s = await look(r.page)
      check(!gone && s.here && s.run === was.run, `${name}: ten seconds, and still in Odile's game`, JSON.stringify(gone ?? s))
      check(forGood ? s.seat : s.card !== '', `${name}: with ${forGood ? 'the seat' : 'the card'} up`, JSON.stringify(s))
      const news = await r.host.evaluate(() => JSON.stringify(window.__sporefall.peekView().crewNews ?? null))
      check(!/left|quiet/.test(news), `${name}: and Odile has lost nobody`, news)
      await outAndStillAtIt(r.page, how)
    }
    cases[`alone ${what}, ${how}`] = async (name) => {
      console.log(name, `(${Math.round(performance.now() / 1000)} s)`)
      const page = await alone()
      const was = await look(page)
      await hammer(page, how, '', 600)
      await fell(page, 0, forGood)
      const gone = await hammer(page, how, `alone-${forGood ? 'dead' : 'down'}`)
      const s = await look(page)
      check(!gone && s.run === was.run && s.card !== '', `${name}: ten seconds, and the card can still be read`, JSON.stringify(gone ?? s))
      await rest(page)
      await HANDS[how].press(page)
      await sleep(600)
      const now = await look(page)
      if (forGood) return void check(now.here && now.run !== was.run && now.card === '', `${name}: then one press runs it back`, JSON.stringify(now))
      // About to get up again: that run is not over, and no press ends it by itself.
      check(now.run === was.run && now.card !== '' && now.ring === '', `${name}: then a press alone does nothing, for nothing is chosen`, JSON.stringify(now))
      await (how === 'Space' ? page.locator('#restart').focus() : push(page, RIGHT))
      await sleep(200)
      await HANDS[how].press(page)
      await sleep(400)
      const asks = await page.locator('#stats').textContent()
      check(/^You're up again in \d+s\. Start over anyway\?$/.test(asks), `${name}: chosen on purpose, it asks`, asks)
      await HANDS[how].press(page)
      await sleep(600)
      const on = await look(page)
      check(on.run === was.run && on.card !== '' && !/anyway/.test(await page.locator('#stats').textContent()), `${name}: and the same press again keeps the run`, JSON.stringify(on))
    }
  }
  cases[`host left, ${how}`] = async (name) => {
    console.log(name, `(${Math.round(performance.now() / 1000)} s)`)
    const r = await room({ plug: plugIn, scale: 1 })
    await settle(r.page)
    await hammer(r.page, how, '', 600)
    await r.host.evaluate(() => window.__sporefall.close()) // home, by the menu
    // On this screen the roll button is "back". A is the one that would leave.
    const gone = await hammer(r.page, how, 'host-left', HAMMERED, A)
    const s = await look(r.page)
    check(!gone && s.here && s.left, `${name}: ten seconds, and the last screen can still be read`, JSON.stringify(gone ?? s))
    await rest(r.page)
    await HANDS[how].press(r.page)
    await HANDS[how].press(r.page)
    // Home is a page loaded anew, and a slow one takes its time over that.
    check(await r.page.waitForSelector('[data-role=start-menu]', { timeout: 90000 }).then(() => true, () => false), `${name}: then two presses go home`)
  }
}

/** On a phone "Main menu" comes up under the thumb that shoots. The tap that lifts in the
 * very frame the card is drawn in is the worst one, and five falls in twelve have it. */
for (const [thumb, held] of [['held on', true], ['tapping', false], ['tapping (again)', false], ['still tapping', false]]) {
  cases[`thumb ${thumb} the shooting stick`] = async (name) => {
    console.log(name, `(${Math.round(performance.now() / 1000)} s)`)
    const page = await alone()
    const cdp = await page.context().newCDPSession(page)
    const at = { x: 540, y: 300 }
    // Half a second between two touches is a rest, and a machine with too much to do
    // rests like that by itself. Then this thumb has proved nothing.
    let [touched, rest] = [0, 0]
    page.on('console', (m) => {
      const t = +/^touch at (\d+)/.exec(m.text())?.[1]
      if (!t) return
      if (touched) rest = Math.max(rest, t - touched)
      touched = t
    })
    await page.evaluate(() => ['pointerdown', 'pointerup'].forEach((type) => window.addEventListener(type, (e) => console.log(`touch at ${Math.round(e.timeStamp)}`), true)))
    const touch = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchStart' ? [at] : [] }).catch(() => {})
    const was = await look(page)
    let on = true
    const hand = (async () => {
      for (; on; await sleep(120)) {
        await touch('touchStart')
        await sleep(held ? 1500 : 80)
        await touch('touchEnd')
        if (held) return
      }
    })()
    await sleep(300)
    await fell(page, 0, false)
    const out = page.locator('[data-role=gameover-main-menu]')
    await out.waitFor()
    const box = await out.boundingBox()
    check(at.x > box.x && at.x < box.x + box.width && at.y > box.y && at.y < box.y + box.height, `${name}: "Main menu" is right under it`, JSON.stringify(box))
    await sleep(held ? 1500 : 5000)
    on = false
    await hand
    const s = await look(page)
    if (!held && rest > 550) return void check(false, `${name}: too slow a thumb to prove anything`, `${rest} ms between two touches: try again on a quieter machine`)
    check(s.here && !s.armed && s.run === was.run && s.card !== '', `${name}: and it has pressed nothing`, JSON.stringify(s))
    await page.locator('#restart').tap()
    await sleep(300)
    const end = page.getByRole('button', { name: 'End the run' })
    check(await end.isVisible(), `${name}: a tap on "Run it back" counts at once, and asks`, JSON.stringify(await look(page)))
    await end.tap()
    await sleep(600)
    check((await look(page)).run !== was.run, `${name}: and the answer ends it`, JSON.stringify(await look(page)))
  }
}

await playAll(cases)
