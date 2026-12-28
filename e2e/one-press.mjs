// One press does one thing.
//
// Bram is on the floor, alone, thirty seconds from getting up. The phone rings; the
// station waits, as it should. He comes back, reads PAUSED, presses A on Resume and is
// on floor one with a starter gun, because under that card lay another with a button of
// its own. He says a word that Odile's mother hears through the call.
//
//   • down, paused, and then A, B, Enter, Escape or a finger on Resume: the same run
//   • also with a finger right where a button of the card beneath lies
//   • Start stops the station and starts it, and never starts a new one
//   • with somebody beside you, whichever of you presses
//   • Start on "Run it back": the new run runs. Held for a second, still
//   • a host with a friend up: Start, right, A asks before anybody loses anything; and a
//     menu left open when the run ends is not open in the next
//
//   E2E_CHROMIUM=... [BASE_URL=https://.../betas/<name>] [ONLY=pad] node e2e/one-press.mjs
//
// Pictures land in E2E_OUT: "one-<scene>-<n>.png".

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BASE, check, OUT, phone, playAll, room } from './crew.mjs'
import { PADS } from './pads.mjs'

const [A, B, START, RIGHT] = [0, 1, 9, 15]

const LOOK = () => {
  const up = (q) => [...document.querySelectorAll(q)].some((el) => el.getClientRects().length > 0)
  const v = window.__sporefall.peekView()
  return {
    run: v.runEpoch,
    tick: v.tick,
    paused: up('[data-role=pause-menu]') || up('[data-role=pause-title]'),
    last: up('#restart'),
    line: document.querySelector('#stats')?.textContent,
    focus: document.activeElement?.textContent?.slice(0, 24),
    down: v.entities.filter((e) => e.playerCtl?.downed).length,
    over: v.gameOver,
  }
}
const look = (page) => page.evaluate(LOOK)
const push = (page, pad, button, ms = 90) =>
  page.evaluate(async ([pad, button, ms]) => {
    const seen = async (ms) => {
      await new Promise((f) => setTimeout(f, ms))
      for (let i = 0; i < 2; i++) await new Promise((f) => requestAnimationFrame(f))
    }
    press(pad, button, true)
    await seen(ms)
    press(pad, button, false)
    await seen(60)
  }, [pad, button, ms])
const shot = (page, name) => page.screenshot({ path: join(OUT, `one-${name}.png`) })

/** Somebody's run with nobody else on the floor, and `pads` controllers in it. */
const table = async (pads, size) => {
  const { ctx } = await phone('Bram')
  await ctx.addInitScript(PADS)
  const page = await ctx.newPage()
  if (size) await page.setViewportSize(size)
  await page.goto(`${BASE}/?mode=solo&seed=3&draft=off&debug&e2e=1`)
  await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 60000 })
  await page.evaluate(() => { for (const e of world.entities) if (e.ai) e.dead = true })
  if (pads) await page.evaluate((n) => plugIn(n), pads)
  for (let i = 0; i < pads; i++) {
    await sleep(300)
    await push(page, i, A)
  }
  await sleep(1000)
  return page
}
/** On the floor, and still there however long the scene takes. */
const fell = (page, slots = [0], forGood = false) =>
  page.evaluate(([slots, forGood]) => {
    if (forGood) world.revivesLeft = 0
    for (const e of world.entities) {
      if (!slots.includes(e.playerCtl?.playerId)) continue
      e.playerCtl.downed = { bleedTicks: 890, reviveProgress: 0 }
      e.health.hp = 0
      if (forGood) e.dead = true
    }
  }, [slots, forGood])
const callComes = async (page) => {
  await page.evaluate(() => putBehind(true))
  await sleep(400)
  await page.evaluate(() => putBehind(false))
  await sleep(1500) // hands off: the card has not been asked for
}
/** The run before, and what stands after: the same one, going on, he still on the floor. */
const same = async (page, was, what) => {
  await sleep(500)
  const is = await look(page)
  check(is.run === was.run && !is.paused && is.tick > was.tick && is.down === was.down, `${what}: the same run goes on`, JSON.stringify({ was, is }))
}

const downAndAway = async (name, pads, resume, size) => {
  const page = await table(pads, size)
  await fell(page)
  await sleep(1500)
  await callComes(page)
  const was = await look(page)
  check(was.paused && was.last && was.down === 1, `${name}: the pause card lies over the other one`, JSON.stringify(was))
  await shot(page, `${name}-0-paused`)
  await resume(page)
  await same(page, was, name)
  await shot(page, `${name}-1-after`)
  return page
}

await playAll({
  'pad: A on Resume': (_) => downAndAway('pad-a', 1, (page) => push(page, 0, A)),
  'pad: held for a second': (_) => downAndAway('pad-held', 1, (page) => push(page, 0, A, 1000)),
  'pad: B': (_) => downAndAway('pad-b', 1, (page) => push(page, 0, B)),
  'keys: Enter on Resume': (_) => downAndAway('keys-enter', 0, (page) => page.keyboard.press('Enter', { delay: 60 })),
  'keys: Enter held down': (_) => downAndAway('keys-enter-held', 0, async (page) => {
    // As a keyboard does it: one stroke, then the same again and again.
    for (let i = 0; i < 12; i++) await page.keyboard.down('Enter'), await sleep(i ? 40 : 350)
    await page.keyboard.up('Enter')
  }),
  'keys: Escape there and back': async () => {
    const page = await downAndAway('keys-escape', 0, (page) => page.keyboard.press('Escape'))
    await page.keyboard.press('Escape')
    await sleep(800)
    const was = await look(page)
    check(was.paused, 'Escape stops the station while you are down', JSON.stringify(was))
    await page.keyboard.press('Escape')
    await same(page, was, 'and Escape again')
  },
  'finger: where a button lies beneath': async () => {
    let met = 0
    for (const size of [{ width: 740, height: 360 }, { width: 852, height: 393 }, { width: 667, height: 375 }]) {
      const name = `finger-${size.width}`
      await downAndAway(name, 0, async (page) => {
        const at = await page.evaluate(() => {
          const r = (b) => b.getBoundingClientRect()
          const up = [...document.querySelectorAll('button')].filter((b) => b.getClientRects().length > 0)
          const resume = r(up.find((b) => b.textContent === 'Resume'))
          for (const id of ['restart', 'newseed']) {
            const under = r(document.getElementById(id))
            const x = [Math.max(resume.left, under.left), Math.min(resume.right, under.right)]
            const y = [Math.max(resume.top, under.top), Math.min(resume.bottom, under.bottom)]
            if (x[1] - x[0] > 4 && y[1] - y[0] > 4) return { over: id, x: (x[0] + x[1]) / 2, y: (y[0] + y[1]) / 2 }
          }
          return { x: resume.left + resume.width / 2, y: resume.top + resume.height / 2 }
        })
        if (at.over) met++
        console.log(`  ..   ${size.width}x${size.height}: Resume lies over ${at.over ?? 'no button'}`)
        await page.touchscreen.tap(at.x, at.y)
      }, size)
    }
    console.log(`  ..   ${met} of 3 screens have a button right beneath`)
  },
  'start: stops it and starts it': async () => {
    const page = await table(1)
    await fell(page)
    await sleep(1500)
    const was = await look(page)
    await push(page, 0, START)
    await sleep(600)
    const is = await look(page)
    check(is.run === was.run && is.paused, 'down, and Start: the menu, and no new run', JSON.stringify({ was, is }))
    await shot(page, 'start-0-paused')
    await push(page, 0, START)
    await same(page, is, 'and Start again')
  },
  'sofa: two of you, both on the floor or one': async () => {
    for (const [who, slots] of [['one down', [0]], ['the other down', [1]]]) {
      const page = await table(2)
      const crew = await page.evaluate(() => world.entities.filter((e) => e.playerCtl).length)
      check(crew === 2, 'two of you', crew)
      await fell(page, slots)
      await sleep(1500)
      await callComes(page)
      const was = await look(page)
      check(was.paused && was.down === 1, `${who}: the station waits`, JSON.stringify(was))
      await shot(page, `sofa-${slots[0]}`)
      await push(page, 1, A)
      await same(page, was, `${who}, and the second controller presses Resume`)
      const again = await look(page)
      await push(page, 1, START)
      await sleep(900)
      check((await look(page)).paused, 'the second one stops it', JSON.stringify(await look(page)))
      await push(page, 0, A)
      await same(page, again, `${who}, and the first controller presses Resume`)
    }
  },
  'over: Start runs it back': async () => {
    for (const [how, ms] of [['a press', 90], ['held for a second', 1000]]) {
      const page = await table(1)
      await fell(page, [0], true)
      await page.waitForFunction(() => __sporefall.peekView().gameOver, null, { timeout: 20000 })
      await sleep(1800)
      const was = await look(page)
      await push(page, 0, START, ms)
      await sleep(700)
      const is = await look(page)
      check(is.run !== was.run && !is.over && !is.paused && is.tick > 5, `${how}: a new run, and it runs`, JSON.stringify({ was, is }))
      await shot(page, `over-${ms}`)
      await push(page, 0, START)
      await sleep(500)
      check((await look(page)).paused, 'and from then on Start is the menu again', JSON.stringify(await look(page)))
    }
  },
  'host: a friend is still up': async () => {
    const r = await room({ scale: 1 })
    await r.host.evaluate(PADS)
    await r.host.evaluate(() => plugIn(1))
    await sleep(600)
    await push(r.host, 0, A)
    await fell(r.host, [0])
    await sleep(1800)
    const was = await look(r.host)
    check(was.last && was.down === 1, 'the host is on the floor, the friend is not', JSON.stringify(was))
    await push(r.host, 0, START)
    await sleep(900)
    const menu = await look(r.host)
    check(menu.run === was.run && menu.paused, 'Start opens the menu and nothing else', JSON.stringify(menu))
    await shot(r.host, 'host-0-menu')
    await push(r.host, 0, RIGHT)
    await push(r.host, 0, A)
    await sleep(500)
    const asked = await look(r.host)
    check(asked.run === was.run && !asked.over, 'right and A: asked, not done', JSON.stringify(asked))
    await shot(r.host, 'host-1-asked')
    // The friend goes down as well, while the host has the menu open.
    await push(r.host, 0, B)
    if (!(await look(r.host)).paused) await push(r.host, 0, START)
    await sleep(900)
    check((await look(r.host)).paused, 'the menu is open when the run ends')
    await fell(r.host, [0, 1], true)
    await r.host.waitForFunction(() => __sporefall.peekView().gameOver, null, { timeout: 20000 })
    await sleep(1800)
    const over = await look(r.host)
    check(over.last && !over.paused, 'the last screen has the picture', JSON.stringify(over))
    await push(r.host, 0, START)
    await sleep(1500)
    const next = await look(r.host)
    check(next.run !== over.run && !next.over && !next.paused, 'Start runs it back, and no menu lies over it', JSON.stringify(next))
    await shot(r.host, 'host-2-next')
  },
})
