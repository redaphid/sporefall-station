// Yesterday's run, today.
//
// Monday, twenty to eleven, two per cent of battery, and two of them within arm's reach.
// The phone went out. On Tuesday the menu said "Solo run, just you vs the spores"; Bram
// tapped it, and was on the floor before he had found himself on the picture.
//
//   • the menu says that there is a run, how deep it is, and since when
//   • it opens on the pause card and not a hair of it moves until Resume, by thumb, by key
//     and by controller; a button still held from the menu does not resume it
//   • whoever wants a new one has New Seed on the same card
//   • a page that is reloaded in the middle of a run, or reloads itself for a new build,
//     comes straight back to it, and says which it was
//   • a run that is over is not offered
//   • two on a sofa: both sit down again, in what they had on
//   • and with one of them at home, she is not in it until somebody holds her controller
//   • a link, a film and a debugger open as they did
//   • beside a room they were hosting, the menu says which is which (needs the relay)
//
//   E2E_CHROMIUM=... [BASE_URL=https://.../betas/<name>] [ONLY=<scene>] node e2e/back-to-your-run.mjs

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BASE, check, OUT, phone, playAll, room } from './crew.mjs'
import { PADS } from './pads.mjs'

const [A, B, DOWN, RIGHT] = [0, 1, 13, 15]
const SAVE = 'sporefall.savegame'
const DAY = 24 * 60 * 60_000

const LOOK = () => {
  const up = (q) => [...document.querySelectorAll(q)].find((el) => el.getClientRects().length > 0)
  const you = window.world?.entities.filter((e) => e.playerCtl)
  return {
    menu: up('.sf-start__btn') ? [...document.querySelectorAll('.sf-start__btn')].map((b) => b.textContent) : undefined,
    lit: [...document.querySelectorAll('.sf-start__btn--back')].length,
    paused: !!up('[data-role=pause-menu]'),
    says: up('[data-role=pause-pads]')?.textContent,
    tick: window.world?.tick,
    floor: window.world?.floor,
    you: you?.map((e) => [Math.round(e.health.hp), e.loadout.inventory[0]?.mods?.map((m) => `${m.id}${m.stacks}`).join()]),
    toast: [...document.querySelectorAll('div')].some((d) => d.textContent === 'Resumed your run'),
  }
}
const look = (page) => page.evaluate(LOOK)
const shot = (page, name) => page.screenshot({ path: join(OUT, `back-${name}.png`) })
const push = async (page, pad, button, ms = 90) => {
  await page.evaluate(([p, b]) => press(p, b, true), [pad, button])
  await sleep(ms)
  await page.evaluate(([p, b]) => press(p, b, false), [pad, button])
  await sleep(150)
}
const runs = (page) => page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 60000 })
const menu = async (page) => {
  await page.goto(`${BASE}/`)
  await page.locator('.sf-start__btn').first().waitFor()
  await sleep(700)
}

/** Monday: floor two, 60 health, three cards, two of them close by. */
const monday = async (size, sofa = 0) => {
  const { ctx } = await phone('Bram', undefined, undefined, 2)
  await ctx.addInitScript(PADS)
  const page = await ctx.newPage()
  const again = async () => {
    const next = await ctx.newPage()
    if (size) await next.setViewportSize(size)
    return next
  }
  if (size) await page.setViewportSize(size)
  await menu(page)
  await page.getByRole('button', { name: 'Solo run' }).tap()
  await runs(page)
  if (sofa) {
    await page.evaluate((n) => plugIn(n), sofa)
    for (let i = 0; i < sofa; i++) await sleep(300), await push(page, i, A)
  }
  await page.evaluate(() => {
    world.mission.complete = world.mission.exitUnlocked = true
    for (const e of world.entities) {
      if (!e.playerCtl) continue
      delete e.playerCtl.draft
      for (const at of [e.pos, e.prevPos]) Object.assign(at, { x: world.level.exit.x + 0.5, y: world.level.exit.y + 0.5 })
    }
  })
  await page.waitForFunction(() => world.floor === 2, null, { timeout: 20000 })
  await page.evaluate(() => {
    const crew = world.entities.filter((e) => e.playerCtl)
    for (const [i, e] of crew.entries()) {
      delete e.playerCtl.draft
      e.health.hp = 60 + 20 * i
      e.loadout.inventory[0].mods = i ? [{ id: 'rapid', stacks: 1 }] : [{ id: 'frost', stacks: 1 }, { id: 'heavy', stacks: 2 }]
    }
    for (const [i, e] of world.entities.filter((e) => e.ai).entries()) {
      if (i > 1) e.dead = true
      else Object.assign(e.pos, { x: crew[0].pos.x + 4, y: crew[0].pos.y + i - 0.5 })
    }
  })
  await sleep(400)
  return { page, again }
}
/** The phone goes out, and it is the next day. */
const tuesday = async ({ page, again }, size) => {
  await page.close({ runBeforeUnload: false })
  const next = await again(size)
  await next.addInitScript(([key, day]) => {
    if (sessionStorage.once) return
    sessionStorage.once = 1
    const kept = localStorage.getItem(key)
    if (kept) localStorage.setItem(key, JSON.stringify({ ...JSON.parse(kept), savedAt: Date.now() - 1.2 * day }))
  }, [SAVE, DAY])
  await menu(next)
  return next
}
/** The card is up, and the station holds its breath. */
const waits = async (page, what, says) => {
  await page.waitForFunction(() => window.world?.tick > 0, null, { timeout: 60000 })
  const first = await look(page)
  await sleep(2500)
  const then = await look(page)
  check(first.paused && then.paused && then.tick === first.tick && JSON.stringify(then.you) === JSON.stringify(first.you), `${what}: on the pause card, and not a hair of it moves`, JSON.stringify([first, then]))
  check(says.test(then.says ?? '') && !then.toast, `${what}: it says so`, then.says)
  return then
}
const goesOn = async (page, was, what) => {
  await sleep(700)
  const is = await look(page)
  check(!is.paused && is.tick > was.tick && is.floor === was.floor, `${what}: it goes on where it was`, JSON.stringify([was.tick, is]))
}

await playAll({
  async 'the next day'() {
    for (const [name, size] of [['phone', undefined], ['small', { width: 568, height: 320 }], ['upright', { width: 390, height: 844 }]]) {
      const page = await tuesday(await monday(size), size)
      const at = await look(page)
      check(at.menu[0] === 'Back to your solo run Floor 2, 3 cards, yesterday' && at.lit === 1, `${name}: the menu knows`, at.menu[0])
      await shot(page, `${name}-menu`)
      await page.locator('.sf-start__btn').first().tap()
      const was = await waits(page, name, /^Back in your run ?All as you left it yesterday$/)
      check(was.floor === 2 && was.you[0][1] === 'frost1,heavy2', `${name}: it is that run`, JSON.stringify(was.you))
      await shot(page, `${name}-card`)
      await page.getByRole('button', { name: 'Resume' }).tap()
      await goesOn(page, was, name)
      await page.keyboard.press('Escape')
      await sleep(400)
      const own = await look(page)
      check(own.paused && !own.says, `${name}: a pause of their own says nothing of it`, own.says)
      await page.close()
    }
  },
  async 'with a controller'() {
    const page = await tuesday(await monday())
    await page.evaluate(() => plugIn(1))
    await sleep(500)
    await page.evaluate((a) => press(0, a, true), A) // and he leans on it
    const was = await waits(page, 'A held since the menu', /^Back in your run/)
    await page.evaluate((a) => press(0, a, false), A)
    await sleep(200)
    await push(page, 0, A)
    check((await look(page)).paused, 'a press too soon is not meant for it')
    await sleep(1000)
    await push(page, 0, A)
    await goesOn(page, was, 'and then A')
    await page.close()
  },
  async 'with the keys'() {
    const page = await tuesday(await monday({ width: 1280, height: 720 }), { width: 1280, height: 720 })
    await page.keyboard.press('Enter')
    const was = await waits(page, 'Enter on the menu', /^Back in your run/)
    await shot(page, 'laptop-card')
    await page.keyboard.press('Escape')
    await goesOn(page, was, 'and then Escape')
    await page.close()
  },
  async 'rather a new one'() {
    const page = await tuesday(await monday({ width: 568, height: 320 }), { width: 568, height: 320 })
    await page.locator('.sf-start__btn').first().tap()
    await waits(page, 'the old one', /^Back in your run/)
    await page.locator('[data-role=pause-new-seed]').tap()
    await sleep(500)
    await shot(page, 'new-seed-asks')
    check((await look(page)).floor === 2, 'New Seed asks first')
    await page.locator('[data-role=pause-new-seed]').tap()
    await sleep(1500)
    const fresh = await look(page)
    check(fresh.floor === 1 && !fresh.paused && !fresh.says, 'and then it is a new run, that runs', JSON.stringify(fresh))
    await page.close()
  },
  async 'the page goes from under them'() {
    const { page } = await monday()
    await page.reload()
    const was = await waits(page, 'reloaded', /^Back in your run ?All as you left it$/)
    check(!was.menu, 'reloaded: without a stop at the menu', was.menu)
    // A new build, that another page would have been.
    await page.addInitScript(() => sessionStorage.getItem('sporefall.midrun') && sessionStorage.setItem('sporefall.midrun', 'the build before'))
    await page.getByRole('button', { name: 'Resume' }).tap()
    await goesOn(page, was, 'reloaded')
    await page.reload()
    const now = await waits(page, 'a new build', /^The game was updated ?All as you left it$/)
    await shot(page, 'updated')
    await page.getByRole('button', { name: 'Resume' }).tap()
    await goesOn(page, now, 'a new build')
    await page.close()
  },
  async 'to the menu, and there it is'() {
    const { page } = await monday()
    await page.keyboard.press('Escape')
    await sleep(700)
    await page.getByRole('button', { name: /Refresh/ }).tap()
    await page.locator('.sf-start__btn').first().waitFor({ timeout: 60000 })
    const at = await look(page)
    check(/^Back to your solo run Floor 2, 3 cards/.test(at.menu[0]), 'Refresh lands on the menu, and it knows', at.menu[0])
    await page.locator('.sf-start__btn').first().tap()
    await waits(page, 'Refresh', /^Back in your run/)
    for (let i = 0; i < 2; i++) await page.locator('[data-role=pause-main-menu]').tap(), await sleep(500)
    await page.locator('.sf-start__btn').first().waitFor({ timeout: 60000 })
    await sleep(500)
    check(/^Solo run/.test((await look(page)).menu[0]), 'Main menu gives the run up: there is none to go back to', (await look(page)).menu[0])
    await page.close()
  },
  async 'a run that is over'() {
    const were = await monday()
    await were.page.evaluate(() => void (world.gameOver = true))
    await sleep(2500)
    const page = await tuesday(were)
    const at = await look(page)
    check(/^Solo run/.test(at.menu[0]) && at.lit === 0, 'is not offered', at.menu[0])
    await page.getByRole('button', { name: 'Solo run' }).tap()
    await runs(page)
    const is = await look(page)
    check(is.floor === 1 && !is.paused, 'Solo run begins a new one', JSON.stringify(is))
    await page.close()
    const other = await monday()
    await other.page.evaluate(() => void (world.gameOver = true))
    await sleep(500)
    await other.page.reload()
    await other.page.locator('.sf-start__btn').first().waitFor({ timeout: 60000 })
    check(/^Solo run/.test((await look(other.page)).menu[0]), 'nor does a reload go back into it')
    await other.page.close()
  },
  async 'two on a sofa'() {
    let was = await monday(undefined, 2)
    for (const first of [0, 1]) {
      const page = await tuesday(was)
      was = { ...was, page }
      const at = await look(page)
      check(/^Back to your run Floor 2, 2 players/.test(at.menu[0]), 'two: the menu says so', at.menu[0])
      await page.locator('.sf-start__btn').first().tap()
      const then = await waits(page, 'two', /^P1 and P2: Back in your run ?Press a button in turn: P1, P2\. Whoever does not sits out$/)
      if (!first) await shot(page, 'sofa-card')
      check(then.you.length === 1, 'two: nobody holds the second yet, and she is not there', JSON.stringify(then.you))
      await page.evaluate(() => plugIn(2))
      await sleep(900)
      // One presses Resume and has the first seat; the other's first press is for the second.
      await push(page, first, A)
      await sleep(900)
      if ((await look(page)).paused) await push(page, first, A)
      await goesOn(page, then, 'two')
      await push(page, 1 - first, A)
      // The two with the horns have done their part. A blow stuns, and who is stunned does
      // not turn, whoever holds the stick.
      await page.evaluate(() => void world.entities.forEach((e) => e.ai && (e.dead = true)))
      await page.waitForFunction(() => world.entities.every((e) => !e.playerCtl || (!e.playerCtl.downed && !e.status?.stun)), null, { timeout: 60000 })
      await sleep(500)
      // Who turns when this stick is pushed left, and then right. (They stand on each other's toes.)
      const moved = async (pad) => {
        const looks = []
        for (const way of [-1, 1, 0]) {
          await page.evaluate(([pad, way]) => void (__pads[pad].axes = [way, 0, 0, 0]), [pad, way])
          await sleep(350)
          looks.push(await page.evaluate(() => world.entities.filter((e) => e.playerCtl).sort((a, b) => a.playerCtl.playerId - b.playerCtl.playerId).map((e) => e.facing)))
        }
        return looks[0].map((f, i) => Math.abs(f - looks[1][i]) > 1)
      }
      const [one, two] = [await moved(first), await moved(1 - first)]
      check(one[0] && !one[1] && !two[0] && two[1], 'two: who pressed first is P1, who came then is P2', JSON.stringify([one, two]))
      const now = await look(page)
      check(now.you.length === 2 && now.you[1][1] === 'rapid1', 'two: nobody new has come, and P2 has the same gun', JSON.stringify(now.you))
      if (!first) await shot(page, 'sofa')
    }
  },
  async 'one of two'() {
    for (const [name, size] of [['tv', { width: 1280, height: 720 }], ['phone', { width: 740, height: 360 }], ['small', { width: 568, height: 320 }]]) {
      const page = await tuesday(await monday(size, 2), size)
      await page.locator('.sf-start__btn').first().tap()
      const then = await waits(page, `one of two, ${name}`, /Whoever does not sits out$/)
      const line = await page.evaluate(() => {
        const el = document.querySelector('[data-role=pause-pads]')
        const r = el.getBoundingClientRect()
        return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && el.scrollWidth <= el.clientWidth + 1
      })
      check(line, `${name}: the line is whole`)
      await shot(page, `one-${name}-card`)
      await page.getByRole('button', { name: 'Resume' }).tap()
      await goesOn(page, then, name)
      await page.evaluate(() => void world.entities.forEach((e) => e.ai && (e.dead = true)))
      await sleep(1500)
      const alone = await page.evaluate(() => ({ n: world.entities.filter((e) => e.playerCtl).length, aside: world.aside?.length, over: world.gameOver, plates: document.body.innerText.includes('P2') }))
      check(alone.n === 1 && alone.aside === 1 && !alone.over && !alone.plates, `${name}: he plays alone, and nothing on the glass speaks of her`, JSON.stringify(alone))
      await shot(page, `one-${name}-alone`)
      await page.evaluate(() => {
        world.mission.complete = world.mission.exitUnlocked = true
        const e = world.entities.find((p) => p.playerCtl)
        for (const at of [e.pos, e.prevPos]) Object.assign(at, { x: world.level.exit.x + 0.5, y: world.level.exit.y + 0.5 })
      })
      await page.waitForFunction(() => world.floor === 3, null, { timeout: 20000 })
      await page.evaluate(() => world.entities.forEach((e) => (e.ai ? (e.dead = true) : e.playerCtl && delete e.playerCtl.draft)))
      await page.evaluate(() => plugIn(2))
      await sleep(900)
      await push(page, 0, A)
      await sleep(400)
      await push(page, 1, A)
      await sleep(900)
      const both = await page.evaluate(() => {
        const [a, b] = world.entities.filter((e) => e.playerCtl)
        return { far: b && Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y), gun: b?.loadout.inventory[0]?.mods?.[0].id, aside: world.aside?.length }
      })
      check(both.far < 3 && both.gun === 'rapid' && !both.aside, `${name}: a floor further down she comes in beside him, with her gun`, JSON.stringify(both))
      await shot(page, `one-${name}-both`)
      await page.close()
    }
  },
  async 'links and films'() {
    const { page } = await monday()
    for (const [q, floor] of [['mode=solo&e2e=1', 2], ['mode=solo&seed=3', 1], ['play=quickdraw', undefined], ['world=castle-siege', undefined]]) {
      await page.goto(`${BASE}/?${q}`)
      await runs(page)
      await sleep(700)
      const at = await look(page)
      check(!at.paused && (floor === undefined || at.floor === floor), `?${q}: runs at once`, JSON.stringify([at.paused, at.floor, at.tick]))
    }
    await page.goto(`${BASE}/?mode=solo`)
    await waits(page, '?mode=solo by hand', /^Back in your run/)
    await page.close()
  },
  async 'a room as well'() {
    const r = await room()
    const ctx = r.host.context()
    await sleep(2500)
    await r.host.close()
    // She had one of her own, too: from another day.
    // It is written down when the page goes, so it is read after that.
    const mine = await monday()
    await mine.page.close()
    const after = await mine.again()
    await menu(after)
    const kept = await after.evaluate((key) => localStorage.getItem(key), SAVE)
    await after.close()
    for (const [name, size] of [['phone', undefined], ['small', { width: 568, height: 320 }]]) {
      const next = await ctx.newPage()
      if (size) await next.setViewportSize(size)
      await next.addInitScript(([key, kept, day]) => localStorage.setItem(key, JSON.stringify({ ...JSON.parse(kept), savedAt: Date.now() - 3 * day })), [SAVE, kept, DAY])
      await menu(next)
      const at = await look(next)
      check(/^Back to your game Room \w+, floor 1, with Bram/.test(at.menu[0]) && at.menu[1] === 'Back to your solo run Floor 2, 3 cards, 3 days ago' && at.lit === 2, `${name}: which is which`, JSON.stringify(at.menu.slice(0, 2)))
      await shot(next, `${name}-both`)
      await next.close()
    }
  },
})
