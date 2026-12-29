// The host falls first. "Run it back" comes up under a thumb that was walking a
// second ago, with two friends still on their feet, and the run is all of theirs.
//
// Three phones over the real relay. A double tap anywhere on either button ends
// nothing, on every size of glass; the answer that does end it is beside it, and the
// friends read who it was. Keys and a controller answer it as well. And a friend whose
// line blinks in that very second is not left behind on the last floor.
//
//   E2E_CHROMIUM=... node e2e/ws-start-over.mjs     (needs a built dist/, or BASE_URL)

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

/** Down, and out of everybody's reach: a friend beside you has you up in no time. */
const fall = async (r, slot) => {
  await r.host.evaluate((slot) => {
    const e = world.entities.find((q) => q.playerCtl?.playerId === slot)
    e.pos.x += slot === 0 ? 9 : -9
    sporefall.verb(`kill ${e.id}`)
  }, slot)
  await sleep(500)
}
const stand = async (r, slot) => {
  await r.host.evaluate((slot) => {
    const e = world.entities.find((q) => q.playerCtl?.playerId === slot)
    e.playerCtl.downed = undefined
    e.health.hp = e.health.max
  }, slot)
  await sleep(500)
}
/** Which run every phone is in, by the room's own count. */
const runs = (r) => Promise.all([r.host, r.page, r.third].filter(Boolean).map((p) => p.evaluate(() => window.__sporefall.peekView().runEpoch)))
const words = (p) => p.evaluate(() => document.querySelector('#stats').textContent)
const labels = (p) => p.evaluate(() => [...document.querySelectorAll('#btnRow button')].filter((b) => b.offsetWidth).map((b) => b.textContent))
const box = async (p, label) => p.getByRole('button', { name: label }).boundingBox()
const tap = (p, label) => p.getByRole('button', { name: label }).tap()
const title = (p) => p.evaluate(() => document.querySelector('.draft-screen')?.innerText.split('\n')[0] ?? '')
const clock = (p) => p.evaluate(() => Number(/in (\d+)s/.exec(document.querySelector('.draft-screen')?.innerText ?? '')?.[1] ?? NaN))
const shoot = (r, name) =>
  Promise.all([r.host, r.page, r.third].filter(Boolean).map((p, i) => p.screenshot({ path: join(OUT, `start-over-${name}-${i}.png`) })))

await playAll({
  'a thumb that taps twice': async () => {
    const r = await room({ third: 'Cleo' })
    const before = await runs(r)
    await fall(r, 0)
    await shoot(r, 'down')
    const b = await box(r.host, 'Run it back')
    const at = [b.x + b.width / 2, b.y + b.height / 2]
    await r.host.touchscreen.tap(...at)
    await sleep(120)
    check((await labels(r.host)).join() === 'Keep playing,End it for all 3', 'one tap: it asks', await labels(r.host))
    check((await words(r.host)) === 'P2 and P3 are still up. Start over anyway?', 'and says who is up', await words(r.host))
    await shoot(r, 'asked')
    await r.host.touchscreen.tap(...at)
    await sleep(700)
    check(String(await runs(r)) === String(before), 'the second tap, same spot: all three play on', await runs(r))
    check((await labels(r.host))[0] === 'Run it back', 'with the buttons back as they were', await labels(r.host))
    for (let i = 0; i < 9; i++) {
      await r.host.touchscreen.tap(...at)
      await sleep(40)
    }
    await sleep(700)
    check(String(await runs(r)) === String(before), 'nine more in half a second: still nothing ends', await runs(r))

    if ((await labels(r.host)).includes('Run it back')) await tap(r.host, 'Run it back')
    await fall(r, 2)
    check((await words(r.host)) === 'P2 is still up. Start over anyway?', 'P3 falls while it asks: out of the line', await words(r.host))
    await stand(r, 2)
    check((await words(r.host)) === 'P2 and P3 are still up. Start over anyway?', 'and back in it when helped up', await words(r.host))

    await tap(r.host, 'End it for all 3')
    await r.page.waitForFunction((n) => window.__sporefall.peekView().runEpoch > n && document.querySelector('.draft-card'), before[1], { timeout: 15000 })
    await sleep(900)
    const after = await runs(r)
    check(after.every((n, i) => n === before[i] + 1), 'the other answer: one new run for all three', after)
    const heads = await Promise.all([r.host, r.page, r.third].map(title))
    check(/^LANDFALL/.test(heads[0]) && heads.slice(1).every((h) => /^P1 STARTED OVER/.test(h)), 'and both friends read whose doing it was', heads.join(' | '))
    const left = await Promise.all([r.host, r.page, r.third].map(clock))
    check(left[0] > 10 && left.every((s) => Math.abs(s - left[0]) <= 1), 'with the same seconds under the cards', left)
    await shoot(r, 'began')
    for (const [width, height] of [[568, 320], [667, 375]]) {
      await r.page.setViewportSize({ width, height })
      await sleep(500)
      const under = await r.page.evaluate(() => {
        const t = [...document.querySelectorAll('.draft-screen *')].find((e) => !e.children.length && /STARTED OVER/.test(e.textContent))
        const range = document.createRange()
        range.selectNodeContents(t)
        const a = range.getBoundingClientRect()
        return [...document.querySelectorAll('[data-role="pause-button"], [data-role="settings-gear"], button[aria-label]')]
          .filter((b) => b.offsetWidth)
          .filter((b) => { const q = b.getBoundingClientRect(); return a.left < q.right && a.right > q.left && a.top < q.bottom && a.bottom > q.top })
          .map((b) => b.getAttribute('aria-label') ?? b.textContent)
          .concat(a.left < 0 || a.right > innerWidth || a.top < 0 ? ['off the glass'] : [])
      })
      check(under.length === 0, `${width}x${height}: the title is clear of the corner buttons`, under)
      await r.page.screenshot({ path: join(OUT, `start-over-title-${width}.png`) })
    }
  },

  'the run is over, or never was shared': async () => {
    const r = await room({ third: 'Cleo' })
    const before = await runs(r)
    await fall(r, 0)
    await tap(r.host, 'Run it back')
    await fall(r, 1)
    const keep = await box(r.host, 'Keep playing')
    // The last friend falls with a thumb already on its way down: it lands a quarter
    // of a second after the buttons have changed, so the page itself has to tap.
    const hit = r.host.evaluate(
      ([x, y]) =>
        new Promise((done) => {
          const land = () => {
            const b = document.elementFromPoint(x, y)
            b.click()
            done(b.textContent)
          }
          const look = () => {
            const back = [...document.querySelectorAll('#btnRow button')].some((b) => b.offsetWidth && b.textContent === 'Run it back')
            if (back) setTimeout(land, 250)
            else requestAnimationFrame(look)
          }
          look()
        }),
      [keep.x + 30, keep.y + keep.height / 2],
    )
    await r.host.evaluate(() => sporefall.verb(`kill ${world.entities.find((e) => e.playerCtl?.playerId === 2).id}`))
    check((await hit) === 'Run it back', 'the last friend falls: the thumb lands on the real button', await hit)
    await sleep(900)
    check(String(await runs(r)) === String(before), 'and nothing starts over', await runs(r))
    await shoot(r, 'over')
    await tap(r.host, 'Run it back')
    await sleep(1500)
    const after = await runs(r)
    check(after.every((n, i) => n === before[i] + 1), 'everybody down: one tap is enough', after)
    const heads = await Promise.all([r.host, r.page, r.third].map(title))
    check(heads.every((h) => /^LANDFALL/.test(h)), 'and nobody is blamed for it', heads.join(' | '))
    const left = await Promise.all([r.host, r.page, r.third].map(clock))
    check(left[0] > 10 && left.every((s) => Math.abs(s - left[0]) <= 1), 'the same seconds under the cards here too', left)
  },

  'a friend blinks as the thumb comes down': async () => {
    const r = await room({ third: 'Cleo' })
    const before = await runs(r)
    const said = () =>
      r.page.evaluate(() => {
        const [s, menu] = [window.__sporefall, document.querySelector('[data-role="pause-title"]')]
        return [s.phase, s.rejectReason, menu?.checkVisibility() && menu.textContent].filter(Boolean).join(', ')
      })
    for (const slot of [0, 1, 2]) await fall(r, slot)
    await sleep(1500)
    await shoot(r, 'blink-over')
    await r.page.evaluate(() => window.cutLines())
    await r.page.waitForFunction(() => window.__sporefall.phase === 'reconnecting', null, { timeout: 15000 })
    await tap(r.host, 'Run it back')
    await sleep(700)
    const here = await r.host.evaluate(() => world.entities.filter((e) => e.playerCtl && !e.dead).map((e) => e.playerCtl.playerId))
    check(String(here) === '0,2', 'the new run starts, and nobody stands about for Bram', here)
    await r.page.waitForFunction(() => window.__sporefall.phase !== 'reconnecting', null, { timeout: 40000 })
    await sleep(2500)
    await shoot(r, 'blink-back')
    check((await said()) === 'playing', 'three seconds later he is in it too, with no menu over it', await said())
    const me = await r.page.evaluate(() => {
      const { self, gameOver, floor } = window.__sporefall.peekView()
      return { slot: self?.playerCtl.playerId, id: self?.id, gameOver, floor }
    })
    const his = await r.host.evaluate(() => world.entities.filter((e) => e.playerCtl?.playerId === 1 && !e.dead).map((e) => e.id))
    check(me.slot === 1 && !me.gameOver && me.floor === 1 && String(his) === String(me.id), 'in his own seat, in one body', JSON.stringify([me, his]))
    check((await runs(r))[0] === before[0] + 1, 'and it is one new run', await runs(r))
    const heads = await Promise.all([r.host, r.page].map(title))
    check(heads.every((h) => /^LANDFALL/.test(h)), 'with the same cards to choose from', heads.join(' | '))
  },

  'every spot on both buttons, on every glass': async () => {
    const r = await room()
    const before = await runs(r)
    await fall(r, 0)
    // Lying there for as long as it takes.
    const hold = () => r.host.evaluate(() => void (world.entities.find((e) => e.playerCtl?.playerId === 0).playerCtl.downed.bleedTicks = 900))
    for (const [width, height] of SIZES) {
      await r.host.setViewportSize({ width, height })
      await sleep(400)
      const missed = []
      let spots = 0
      for (const label of ['Run it back', 'New map']) {
        for (const fx of [0.02, 0.25, 0.5, 0.75, 0.98]) {
          for (const fy of [0.05, 0.5, 0.95]) {
            await hold()
            const b = await r.host.evaluate((label) => {
              const q = [...document.querySelectorAll('#btnRow button')].find((b) => b.offsetWidth && b.textContent.endsWith(label)).getBoundingClientRect()
              return { x: q.x, y: q.y, width: q.width, height: q.height }
            }, label)
            const [x, y] = [Math.round(b.x + b.width * fx), Math.round(b.y + b.height * fy)]
            // A finger lands on whole px, and a round corner is not the button: no spot.
            if (!(await r.host.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('#btnRow button'), [x, y]))) continue
            spots++
            await r.host.touchscreen.tap(x, y)
            // The click comes a moment after the finger: on a busy machine, later than two frames.
            const asks = await r.host.waitForFunction(() => [...document.querySelectorAll('#btnRow button')].some((b) => b.offsetWidth && b.textContent === 'Keep playing'), null, { timeout: 1500 }).then(() => true, () => false)
            const under = await r.host.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.textContent ?? 'nothing', [x, y])
            // The last px of a round corner may fall beside the other button, on nothing: it
            // is a second press on "End it" that must not be there.
            const corner = fx % 0.96 < 0.03 && fy !== 0.5
            if (!asks || (under !== 'Keep playing' && !(corner && under === 'nothing'))) missed.push(`${label} ${fx},${fy}: ${under}`)
            if (label === 'New map' && fx === 0.5 && fy === 0.5) await r.host.screenshot({ path: join(OUT, `start-over-glass-${width}x${height}.png`) })
            await r.host.evaluate(() => [...document.querySelectorAll('#btnRow button')].find((b) => b.offsetWidth && b.textContent === 'Keep playing')?.click())
          }
        }
      }
      check(missed.length === 0 && spots >= 24, `${width}x${height}: "Keep playing" is under all ${spots}`, missed.join(' | '))
      const cut = await r.host.evaluate(() => {
        const [w, h] = [innerWidth, innerHeight]
        return [...document.querySelectorAll('#btnRow button')].filter((b) => b.offsetWidth).filter((b) => { const q = b.getBoundingClientRect(); return q.left < 0 || q.top < 0 || q.right > w || q.bottom > h }).map((b) => b.textContent)
      })
      check(cut.length === 0, `${width}x${height}: all of it on the glass`, cut)
    }
    check(String(await runs(r)) === String(before), 'and after all that, the same run', await runs(r))
  },

  'keys and a controller': async () => {
    const r = await room()
    const before = await runs(r)
    await r.host.evaluate(() => {
      window.pad = (held = []) => {
        const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: held.includes(i), touched: held.includes(i), value: Number(held.includes(i)) }))
        window.pads = [{ index: 0, id: 'Fake pad (STANDARD GAMEPAD)', connected: true, timestamp: performance.now(), mapping: 'standard', axes: [0, 0, 0, 0], buttons }]
      }
      Object.defineProperty(Navigator.prototype, 'getGamepads', { configurable: true, value: () => window.pads ?? [] })
    })
    const push = async (button) => {
      await r.host.evaluate((b) => window.pad([b]), button)
      await sleep(120)
      await r.host.evaluate(() => window.pad())
      await sleep(120)
    }
    const [A, LEFT, RIGHT] = [0, 14, 15]
    await fall(r, 0)
    for (let i = 0; i < 6; i++) await r.host.keyboard.press('Enter')
    await sleep(400)
    check(String(await runs(r)) === String(before), 'six times Enter ends nothing', await runs(r))
    await push(A) // the first press only joins the pad
    for (let i = 0; i < 7; i++) await push(A)
    check(String(await runs(r)) === String(before), 'A, hammered, ends nothing', await runs(r))
    // He will be up again by himself, so the ring stands on none of them until he picks.
    if ((await labels(r.host)).includes('Run it back')) for (const button of [RIGHT, LEFT, LEFT, A]) await push(button)
    check((await labels(r.host)).join() === 'Keep playing,End it for both', 'it is asking', await labels(r.host))
    await push(RIGHT)
    await shoot(r, 'pad')
    await push(A)
    await sleep(1200)
    check((await runs(r))[1] === before[1] + 1, 'right, then A: it starts over', await runs(r))
    // Again, by keys alone.
    await r.host.evaluate(() => { for (const e of world.entities) { if (e.ai) e.dead = true; if (e.playerCtl) { delete e.playerCtl.draft; e.health.iframes = 0 } } })
    await sleep(700)
    await fall(r, 0)
    const again = await runs(r)
    await r.host.getByRole('button', { name: 'New map' }).focus()
    await r.host.keyboard.press('Enter')
    await r.host.keyboard.press('Tab')
    await r.host.keyboard.press('Enter')
    await sleep(1500)
    check((await runs(r))[1] === again[1] + 1, 'Tab, then Enter: it starts over', await runs(r))
    const seeds = await Promise.all([r.host, r.page].map((p) => p.evaluate(() => window.__sporefall.peekView().level.seed ?? window.__sporefall.seed)))
    check(seeds[0] === seeds[1], 'on the same new map', seeds)
  },
})
