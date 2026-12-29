// Odile's phone is the room. When Odile taps "Main menu", from the floor or from the
// menu, it ends for whoever is in it; so with a friend aboard it asks, and a double tap
// anywhere on the button leaves nobody behind, on every size of glass. Bram goes home
// first, though, and says so; after that nobody is asked about Bram.
//
//   E2E_CHROMIUM=... node e2e/ws-leaving.mjs     (needs a built dist/, or BASE_URL)

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, OUT, playAll, room } from './crew.mjs'

const SIZES = [
  [568, 320],
  [667, 375],
  [740, 360],
  [844, 390],
  [932, 430],
  [390, 844],
  [1280, 800],
]
const ROW = { floor: '#btnRow', menu: '.sf-pause__row' }
const WORDS = { floor: '#stats', menu: '[data-role="pause-room"]' }

/** Down, for as long as it takes, and out of everybody's reach. */
const fall = async (r, slot) => {
  await r.host.evaluate((slot) => {
    const e = world.entities.find((q) => q.playerCtl?.playerId === slot)
    e.pos.x += slot === 0 ? 9 : -9
    sporefall.verb(`kill ${e.id}`)
  }, slot)
  await sleep(500)
}
const hold = (r) => r.host.evaluate(() => {
  for (const e of world.entities) if (e.playerCtl?.downed) e.playerCtl.downed.bleedTicks = 900
})
const words = (p, on) => p.evaluate((q) => document.querySelector(q).textContent, WORDS[on])
const labels = (p, on) => p.evaluate((q) => [...document.querySelectorAll(`${q} button`)].filter((b) => b.offsetWidth).map((b) => b.textContent), ROW[on])
const tap = (p, on, label) => p.locator(ROW[on]).getByRole('button', { name: label, exact: true }).tap()
const shoot = (p, name) => p.screenshot({ path: join(OUT, `leaving-${name}.png`) })
const playing = (p) => p.evaluate(() => window.__sporefall?.phase === 'playing' && !window.__sporefall.over)

/** A whole pixel on the button. Its corners are round, by 8 pixels: two in from both
 * edges is beside it already, three is on it. */
const spot = (from, size, share) => Math.round(from + Math.min(Math.max(size * share, 3.5), size - 3.5))

/** Tap every corner and the middle of Main menu; each time the safe answer must be
 * what is there now, the question whole, and nothing of it cut off or on top of the rest. */
const everySpot = async (r, on, name) => {
  for (const [width, height] of SIZES) {
    await r.host.setViewportSize({ width, height })
    await sleep(400)
    const missed = []
    for (const fx of [0.02, 0.25, 0.5, 0.75, 0.98]) {
      for (const fy of [0.05, 0.5, 0.95]) {
        await hold(r)
        const b = await r.host.evaluate((q) => {
          const b = [...document.querySelectorAll(`${q} button`)].find((b) => b.offsetWidth && b.textContent === 'Main menu').getBoundingClientRect()
          return { x: b.x, y: b.y, width: b.width, height: b.height }
        }, ROW[on])
        const [x, y] = [spot(b.x, b.width, fx), spot(b.y, b.height, fy)]
        await r.host.touchscreen.tap(x, y)
        await r.host.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
        const under = await r.host.evaluate(([x, y]) => document.elementFromPoint(x, y)?.textContent.slice(0, 20), [x, y])
        if (under !== 'Keep playing') missed.push(`${fx},${fy}: ${under}`)
        if (fx === 0.5 && fy === 0.5) await shoot(r.host, `${name}-${width}x${height}`)
        if (fx === 0.75 && fy === 0.5) {
          const bad = await r.host.evaluate(([row, line]) => {
            const range = document.createRange()
            range.selectNodeContents(document.querySelector(line))
            const print = range.getBoundingClientRect()
            const buttons = [...document.querySelectorAll(`${row} button`)].filter((b) => b.offsetWidth)
            const out = [...buttons.map((b) => b.getBoundingClientRect()), print].filter((q) => q.left < 0 || q.top < 0 || q.right > innerWidth || q.bottom > innerHeight)
            const onWords = buttons.filter((b) => { const q = b.getBoundingClientRect(); return print.left < q.right - 1 && print.right > q.left + 1 && print.top < q.bottom - 1 && print.bottom > q.top + 1 })
            return [...(out.length ? ['off the glass'] : []), ...onWords.map((b) => `words on ${b.textContent}`), ...(buttons.length === 2 ? [] : [`${buttons.length} buttons`])]
          }, [ROW[on], WORDS[on]])
          missed.push(...bad)
        }
        await r.host.evaluate((q) => [...document.querySelectorAll(`${q} button`)].find((b) => b.offsetWidth && b.textContent === 'Keep playing')?.click(), ROW[on])
      }
    }
    check(missed.length === 0, `${name}, ${width}x${height}: "Keep playing" under all 15, all of it to be seen`, missed.join(' | '))
  }
  await r.host.setViewportSize({ width: 740, height: 360 })
  await sleep(400)
}

await playAll({
  'from the floor': async () => {
    const r = await room({ third: 'Cleo' })
    await fall(r, 0)
    await tap(r.host, 'floor', 'Main menu')
    await sleep(200)
    check((await words(r.host, 'floor')) === 'P2 and P3 are still up. Quit anyway?', 'it asks, and says who is up', await words(r.host, 'floor'))
    check((await labels(r.host, 'floor')).join() === 'End it for all 3,Keep playing', 'the safe answer last, where the button was', await labels(r.host, 'floor'))
    await tap(r.host, 'floor', 'Keep playing')
    await everySpot(r, 'floor', 'floor')
    check((await playing(r.page)) && (await playing(r.third)), 'and after all that, everybody still plays')
    await hold(r)
    await tap(r.host, 'floor', 'Main menu')
    await tap(r.host, 'floor', 'End it for all 3')
    await Promise.all([r.page, r.third].map((p) => p.waitForFunction(() => document.querySelector('[data-role="pause-title"]')?.textContent === 'HOST LEFT', null, { timeout: 20000 })))
    check(true, 'the other answer: both friends read HOST LEFT')
    await sleep(300)
    await shoot(r.page, 'host-left')
    const off = await r.page.evaluate(() => {
      // The sound button has moved in beside the title, and the two of them are the head.
      const title = document.querySelector('[data-role="pause-title"]')
      const [q, head, end] = [document.querySelector('[data-role="pause-main-menu"]'), title, title.nextElementSibling ?? title].map((e) => e.getBoundingClientRect())
      return Math.abs(q.left + q.width / 2 - (head.left + end.right) / 2)
    })
    check(off < 4, 'whose one button stands under the title', off)
    await r.host.locator('[data-role="start-menu"]').waitFor({ timeout: 90000 }) // a cold page, on a busy machine
    check(true, 'and the host is home')
  },

  'from the menu': async () => {
    const r = await room()
    await r.host.locator('[data-role="pause-button"]').tap()
    await sleep(400)
    const code = await words(r.host, 'menu')
    await shoot(r.host, 'menu')
    await tap(r.host, 'menu', 'Main menu')
    await sleep(200)
    check((await words(r.host, 'menu')) === 'P2 is still playing. Quit anyway?', 'it asks', await words(r.host, 'menu'))
    await shoot(r.host, 'menu-asked')
    await tap(r.host, 'menu', 'Keep playing')
    await sleep(200)
    check((await words(r.host, 'menu')) === code && (await labels(r.host, 'menu')).join() === 'Resume,Main menu', 'and the code is back, with the buttons', [await words(r.host, 'menu'), ...(await labels(r.host, 'menu'))])
    await everySpot(r, 'menu', 'menu')
    check(await playing(r.page), 'and Bram still plays')
    // A guest who leaves ends nothing for anybody: two presses, as ever.
    await r.page.locator('[data-role="pause-button"]').tap()
    await tap(r.page, 'menu', 'Main menu')
    await sleep(200)
    check((await labels(r.page, 'menu')).join() === 'Resume,Quit to the menu? Press again', 'a guest is not asked', await labels(r.page, 'menu'))
  },

  'Bram went home': async () => {
    const r = await room()
    // Bram leaves with a hand of cards out, the way people do.
    await r.host.evaluate(() => {
      const [odile, bram] = [0, 1].map((slot) => world.entities.find((e) => e.playerCtl?.playerId === slot))
      bram.playerCtl.draft = { offer: ['pierce', 'frost', 'choke'], cursor: 0, until: world.tick + 6000, held: 0 }
      bram.pos.x = odile.pos.x + 5
      bram.pos.y = odile.pos.y
    })
    const tag = () => r.host.evaluate(() => [...document.querySelectorAll('div')].some((e) => !e.children.length && /is choosing a card$/.test(e.textContent) && getComputedStyle(e).opacity !== '0'))
    await sleep(700)
    check(await tag(), 'Bram is choosing a card')
    await r.page.evaluate(() => window.__sporefall.close())
    await sleep(6500)
    check(!(await tag()), 'Bram has gone: nobody is choosing')
    await shoot(r.host, 'gone')
    await r.host.evaluate(() => { const bram = world.entities.find((e) => e.playerCtl?.playerId === 1); delete bram.playerCtl.draft })
    await fall(r, 0)
    check(/^You'll get up on your own in \d+s/.test(await words(r.host, 'floor')), 'down: nobody is told to wait for a teammate', await words(r.host, 'floor'))
    await shoot(r.host, 'gone-down')
    await tap(r.host, 'floor', 'Main menu')
    await sleep(200)
    check((await labels(r.host, 'floor')).at(-1) === 'Quit to the menu? Press again', 'Main menu: two presses, no question', await labels(r.host, 'floor'))
    const before = await r.host.evaluate(() => window.__sporefall.peekView().runEpoch)
    // With "Press again" still up beside it: the row must not slide from under the thumb.
    await tap(r.host, 'floor', 'Run it back')
    await sleep(300)
    // Not for Bram's sake, who is gone: Odile is about to get up.
    check(/^You're up again in \d+s\. Start over anyway\?$/.test(await words(r.host, 'floor')), 'Run it back asks, and Bram is not in it', await words(r.host, 'floor'))
    await tap(r.host, 'floor', 'End the run')
    await sleep(1200)
    await shoot(r.host, 'gone-again')
    const after = await r.host.evaluate(() => window.__sporefall.peekView().runEpoch)
    check(after === before + 1, 'End the run: at once', [before, after, await words(r.host, 'floor'), ...(await labels(r.host, 'floor'))])
  },
})
