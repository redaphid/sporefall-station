// Odile hosts, and Odile's thumb has just found the reload button. The station, the
// crew and everybody's seat were in that page and nowhere else. Now there is a log on
// the phone, and the way back is the first thing on the start menu.
//
// `node e2e/way-back.mjs`; env as in crew.mjs.

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BASE, check, crew, dial, expire, OUT, playAll, room, seen, settled, suspend } from './crew.mjs'

const words = (page) => page.locator('body').innerText().then((t) => t.replace(/\s+/g, ' '))
const shot = (page, name) => page.screenshot({ path: join(OUT, `way-back-${name}.png`) })
const playing = (page) => page.evaluate(() => window.__sporefall?.phase === 'playing' && !!window.__sporefall.peekView().self)
const until = async (what, ms = 20_000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (await what()) return Date.now() - t0
    await sleep(50)
  }
  return null
}
/** The start menu is up. What does its first button say? */
const first = async (page) => {
  await page.locator('[data-role="start-menu"] button').first().waitFor({ timeout: 60_000 })
  return page.evaluate(() => document.querySelector('[data-role="start-menu"] button').textContent)
}
const goBack = async (page) => {
  await page.getByRole('button', { name: /Back to your game/ }).tap()
  await page.waitForFunction(() => window.__sporefall?.started, null, { timeout: 30_000 })
}
/** A beta keeps a log of its own, so it brings nobody back into the wrong game. */
const KEY = ['sporefall.hosting', /\/betas\/([^/]+)/.exec(BASE ?? '')?.[1]].filter(Boolean).join('.')
const log = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), KEY)
const write = (page, j) => page.evaluate(([key, j]) => localStorage.setItem(key, JSON.stringify(j)), [KEY, j])
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
/** The log as somebody would find it who comes later, or with another game. */
const rewrite = async (page, change) => {
  const j = await log(page)
  await write(page, { ...j, ...change(j) })
}
const phases = (page) =>
  page.evaluate(() => {
    const s = window.__sporefall
    const said = s.onPhaseChange
    window.phases = []
    s.onPhaseChange = (p) => (window.phases.push(p), said?.(p))
  })

const cases = {
  'the reload button': async (name) => {
    for (const query of ['', '&p2p=0']) {
      const how = query ? ' (relay only)' : ''
      const r = await room({ third: 'Cleo', query })
      const [odile, cleo] = [await seen(r.host), await seen(r.third)]
      await phases(r.page)
      await phases(r.third)
      await r.host.reload()
      const line = await first(r.host)
      check(line === `Back to your game Room ${r.code}, floor 1, with Bram and Cleo`, `${name}${how}: the way back is first on the menu, and says where to`, line)
      await until(async () => /The host dropped out/.test(await words(r.page)), 10_000)
      if (!query) await Promise.all([shot(r.host, 'menu'), shot(r.page, 'waits')])
      check(/The host dropped out/.test(await words(r.page)), 'Bram reads whom they wait for', (await words(r.page)).slice(0, 200))
      await goBack(r.host)
      await r.host.getByText(`Back in room ${r.code}`).waitFor({ timeout: 10_000 })
      if (!query) await shot(r.host, 'note')
      const ms = await until(async () => (await playing(r.page)) && (await playing(r.third)))
      check(ms !== null, `everybody is in it again (${ms} ms after Odile's own page was)`)
      const now = [await settled(r.page), await seen(r.host), await seen(r.third)]
      check(same(now, [r.old, odile, cleo]), 'each in their own body, scrip and mods and all', JSON.stringify([r.old, odile, cleo, now]))
      check(!(await r.page.evaluate(() => window.phases)).includes('ended'), 'and nobody was told that the host had left')
      check((await crew(r.host)).every((e) => e.stun === 0), 'nobody stands there stunned', JSON.stringify(await crew(r.host)))
      // The world moves for Bram, not only for Odile. Three seconds of it: where three
      // pages share one small machine, a single second is now and then half a one.
      const tick = () => r.page.evaluate(() => window.__sporefall.peekView().snapshot.tick)
      const before = await tick()
      await sleep(3000)
      const steps = (await tick()) - before
      check(steps > 45, 'and the station runs on under them', `${steps} steps in three seconds`)
      if (!query) await Promise.all([shot(r.host, 'host-again'), shot(r.page, 'friend-again')])
    }
  },
  'a thumb that is not done': async (name) => {
    const r = await room({ third: 'Cleo' })
    const old = [r.old, await seen(r.host), await seen(r.third)]
    await phases(r.page)
    await phases(r.third)
    const together = async (how) => {
      const ms = await until(async () => (await playing(r.page)) && (await playing(r.third)))
      const now = [await settled(r.page), await seen(r.host), await seen(r.third)]
      check(ms !== null && same(now, old), `${name}, ${how}: everybody in their own body`, JSON.stringify([old, now]))
      const all = await crew(r.host)
      check(all.length === 3 && all.every((e) => e.stun === 0), 'three of them, and nobody stands there stunned', JSON.stringify(all))
    }
    const line = `Back to your game Room ${r.code}, floor 1, with Bram and Cleo`
    await r.host.reload()
    await first(r.host)
    await r.host.reload()
    check((await first(r.host)) === line, `${name}: the menu loaded again still knows the way`, await first(r.host))
    await goBack(r.host)
    await together('twice before the button')
    await r.host.reload()
    await first(r.host)
    await goBack(r.host)
    await r.host.reload() // the friends had no time to be met
    check((await first(r.host)) === line, 'gone again on the doorstep: it still knows who was with them', await first(r.host))
    await goBack(r.host)
    await together('and once more before the friends were in')
    await r.host.reload()
    await first(r.host)
    await goBack(r.host)
    await together('and as soon as they were')
    const heard = [await r.page.evaluate(() => window.phases), await r.third.evaluate(() => window.phases)]
    check(!heard.flat().includes('ended'), 'and nobody was told that the host had left', JSON.stringify(heard))
  },
  'the page dies without a word': async (name) => {
    const r = await room()
    await sleep(11_000) // the log is written now and then; this page is out of luck
    const written = (await log(r.host)).world.tick
    const tick = await r.host.evaluate(() => world.tick)
    // Ten seconds, and up to two until there is time between two pictures.
    check(tick - written < 13 * 30 && tick - written >= 0, `${name}: the log was ${((tick - written) / 30).toFixed(1)} s old`)
    const ctx = r.host.context()
    const url = r.host.url()
    const cdp = await ctx.newCDPSession(r.host)
    void cdp.send('Page.crash').catch(() => {})
    await sleep(1500)
    const again = await ctx.newPage()
    await again.goto(url)
    check(/^Back to your game/.test(await first(again)), 'the next page has the way back', await first(again))
    await goBack(again)
    const ms = await until(() => playing(r.page))
    check(ms !== null && same(await settled(r.page), r.old), `Bram is back ${ms} ms after Odile, in the same body`)
  },
  'the page dies on the stairs': async (name) => {
    const r = await room({ third: 'Cleo' })
    const told = (j) => j?.crew.length === 2 && j.world.floor === 1 && j.world.entities.every((e) => !e.playerCtl?.draft)
    check((await until(async () => told(await log(r.host)))) !== null, `${name}: the log knows the crew, on floor 1, the cards put away`)
    const top = await log(r.host)
    await r.host.evaluate(() => {
      world.mission.complete = world.mission.exitUnlocked = true
      const me = world.entities.find((e) => e.playerCtl?.playerId === 0)
      Object.assign(me.pos, { x: world.level.exit.x + 0.5, y: world.level.exit.y + 0.5 })
    })
    const where = (page) =>
      page.evaluate(() => {
        const v = window.__sporefall.peekView()
        return { floor: v.floor, exit: v.level.exit, goal: v.missionText }
      })
    check((await until(async () => (await where(r.page)).floor === 2, 5_000)) !== null, 'down they go')
    const ctx = r.host.context()
    const url = r.host.url()
    void (await ctx.newCDPSession(r.host)).send('Page.crash').catch(() => {})
    await sleep(1500)
    const again = await ctx.newPage()
    await again.goto(url)
    const line = (floor) => `Back to your game Room ${r.code}, floor ${floor}, with Bram and Cleo`
    check((await first(again)) === line(2), 'the page died within a breath, and the log is down there already', await first(again))
    // A phone that had not got round to it would have found the page before.
    await write(again, { ...top, savedAt: Date.now() })
    await again.reload()
    check((await first(again)) === line(1), '(and now it is as if it were not)', await first(again))
    await goBack(again)
    const ms = await until(async () => (await playing(r.page)) && (await playing(r.third)) && (await where(r.page)).floor === 1)
    await sleep(1500)
    const all = [await where(again), await where(r.page), await where(r.third)]
    check(ms !== null && all.every((w) => same(w, all[0])) && all[0].floor === 1, `everybody is upstairs again, and in the same station (${ms} ms)`, JSON.stringify(all))
    const at = (page, slot) => page.evaluate((slot) => window.__sporefall.peekView().entities.find((e) => e.playerCtl?.playerId === slot)?.pos, slot)
    for (const [page, slot] of [[r.page, 1], [r.third, 2]]) {
      const [a, b] = [await at(page, slot), await at(again, slot)]
      check(Math.hypot(a.x - b.x, a.y - b.y) < 0.6, `P${slot + 1} stands where Odile sees them`, JSON.stringify([a, b]))
    }
    await Promise.all([shot(again, 'stairs-host'), shot(r.page, 'stairs-friend')])
  },
  'tea took two minutes': async (name) => {
    const r = await room()
    await r.host.reload()
    await first(r.host)
    const ms = await until(async () => /HOST LEFT/.test(await words(r.page)), 80_000)
    check(ms > 50_000, `${name}: Bram waits ${Math.round(ms / 1000)} s, and then is told`, String(ms))
    await goBack(r.host)
    await r.page.locator('[data-role="pause-main-menu"]').tap() // once: there is no run left to lose
    await first(r.page)
    await r.bram.online(r.page)
    await dial(r.page, r.code)
    const now = await settled(r.page)
    check(same(now, r.old), 'the code still finds Bram in their own body', JSON.stringify([r.old, now]))
    check((await crew(r.host)).length === 2, 'two in the crew, not three')
  },
  // Bram saw the host drop out and put the phone away, to look again in a while. A phone
  // that wakes hears its alarms before it opens its post.
  'the friend sleeps through it': async (name) => {
    for (const query of ['', '&p2p=0']) {
      const how = query ? ' (relay only)' : ''
      const r = await room({ query })
      await r.host.reload()
      await first(r.host)
      check((await until(async () => /The host dropped out/.test(await words(r.page)), 10_000)) !== null, `${name}${how}: Bram reads whom they wait for, and pockets the phone`)
      await phases(r.page)
      const wake = await suspend(r.page)
      await goBack(r.host)
      await sleep(65_000)
      await wake()
      const ms = await until(() => playing(r.page), 10_000)
      check(ms !== null, `a minute later they look again, and are in the run (${ms} ms)`, (await words(r.page)).slice(0, 160))
      const heard = await r.page.evaluate(() => window.phases)
      check(!heard.includes('ended'), 'nobody told them that the host had left', heard.join())
      await shot(r.page, `slept${query && '-relay'}`)
      if (ms !== null) check(same(await settled(r.page), r.old), 'and they are in their own body')
    }
  },
  // Alarm or letter first: that is a toss-up. So the coin is tossed ten times, and the
  // minute is seven seconds long on this phone. Out of sight it draws nothing, as phones do.
  'the friend sleeps ten times': async (name) => {
    const plug = () => {
      const set = window.setTimeout.bind(window)
      window.setTimeout = (f, ms, ...a) => set(f, ms > 50_000 && ms <= 60_000 ? 7_000 : ms, ...a)
      const [raf, held] = [window.requestAnimationFrame.bind(window), []]
      window.requestAnimationFrame = (f) => raf((t) => (document.hidden ? held.push(f) : f(t)))
      document.addEventListener('visibilitychange', () => document.hidden || held.splice(0).forEach((f) => raf(f)))
    }
    const r = await room({ query: '&p2p=0', plug })
    await phases(r.page)
    let naps = 0
    const left = () => r.page.evaluate(() => window.phases.includes('ended'))
    while (naps < 10 && !(await left())) {
      await r.host.reload()
      await first(r.host)
      await until(async () => /The host dropped out/.test(await words(r.page)), 10_000)
      const wake = await suspend(r.page)
      await goBack(r.host)
      await sleep(8_000)
      await wake()
      naps++
      await until(async () => (await playing(r.page)) || (await left()), 10_000)
      if (await left()) await shot(r.page, 'slept-and-lost')
    }
    check(!(await left()), `${name}: and never once wakes to a host who has left`, `after nap ${naps}: ${(await words(r.page)).slice(0, 120)}`)
    if (!(await left())) check(same(await settled(r.page), r.old), 'and they are in their own body still')
  },
  'the friend sleeps, and the host is gone': async (name) => {
    const r = await room()
    await r.host.reload()
    await first(r.host)
    await until(async () => /The host dropped out/.test(await words(r.page)), 10_000)
    const wake = await suspend(r.page)
    await sleep(65_000)
    await wake()
    const ms = await until(async () => /HOST LEFT/.test(await words(r.page)), 10_000)
    check(ms !== null && ms < 3_000, `${name}: they are told as soon as they look (${ms} ms)`)
  },
  'nobody is left after twenty minutes': async (name) => {
    const r = await room()
    const old = await seen(r.host)
    await r.host.reload()
    await first(r.host)
    await r.page.close()
    await rewrite(r.host, (j) => ({ savedAt: j.savedAt - 20 * 60_000 }))
    await r.host.reload()
    check(/^Back to your game.* with Bram, 20 min ago$/.test(await first(r.host)), `${name}: the run is still theirs, and the button says how old it is`, await first(r.host))
    await goBack(r.host)
    await sleep(1000)
    await expire(r.host)
    await sleep(1000)
    const now = await crew(r.host)
    check(now.length === 1 && now[0].id === old.id && (await seen(r.host)).scrip === old.scrip, 'alone, in their own body', JSON.stringify([old, now]))
    const tick = await r.host.evaluate(() => world.tick)
    await sleep(1000)
    check((await r.host.evaluate(() => world.tick)) - tick > 15 && !(await r.host.evaluate(() => world.gameOver)), 'and the run goes on')
  },
  'two menus, two buttons, one run': async (name) => {
    const r = await room()
    await r.host.reload()
    const beside = await r.host.context().newPage()
    await beside.goto(r.host.url())
    check(/^Back to your game/.test(await first(r.host)) && /^Back to your game/.test(await first(beside)), `${name}: both pages offer it`)
    await goBack(beside)
    check((await until(() => playing(r.page))) !== null, 'the quicker one has it, and Bram is in')
    await r.host.getByRole('button', { name: /Back to your game/ }).tap()
    await sleep(1500)
    check(/^Solo run/.test(await first(r.host)), 'the other one is back at the menu, where it is no longer offered', await first(r.host))
    await sleep(3000)
    check((await playing(r.page)) && (await crew(beside)).length === 2, 'and nobody was thrown out of anything', (await words(r.page)).slice(0, 160))
    // What the log knows is for this phone, and goes into nothing that leaves it.
    const { caller, crew: seats } = await log(beside)
    const out = await beside.evaluate(() => [location.href, JSON.stringify(window.sporefall.session()), JSON.stringify(window.sporefall.serialize()), document.body.innerHTML].join())
    check(out.length > 5000 && ![caller, ...seats.map((s) => s.token)].some((secret) => out.includes(secret)), 'no secret of the log in the address, the page, a dump or the session')
  },
  'no room left on the phone': async (name) => {
    const r = await room()
    await r.host.evaluate(() => {
      const set = Storage.prototype.setItem
      Storage.prototype.setItem = function (k, v) {
        if (k.startsWith('sporefall.hosting')) throw new DOMException('full', 'QuotaExceededError')
        return set.call(this, k, v)
      }
    })
    await r.host.reload()
    const ms = await until(async () => /HOST LEFT/.test(await words(r.page)), 10_000)
    check(ms !== null, `${name}: then a reload is the end, and Bram is told at once (${ms} ms)`)
    check(/^Solo run/.test(await first(r.host)), 'and the menu promises nothing', await first(r.host))
  },
  'no way back': async (name) => {
    const r = await room()
    // Somebody opens the game a second time while the first one hosts.
    const beside = await r.host.context().newPage()
    await beside.goto(r.host.url())
    check(/^Solo run/.test(await first(beside)), `${name} for a second page while the first one hosts`, await first(beside))
    await beside.close()
    // An older game wrote it, or it is from yesterday. Or the game was updated between
    // the page going and the button, and would lay this floor out another way by now.
    for (const [what, change] of [
      ['into a run an older game wrote down', (j) => ({ v: j.v - 1 })],
      ['into a station that is built otherwise now', (j) => ({ world: { ...j.world, levelChecksum: j.world.levelChecksum + 1 } })],
      ['after an hour', (j) => ({ savedAt: j.savedAt - 61 * 60_000 })],
    ]) {
      await r.host.reload()
      check(/^Back to your game/.test(await first(r.host)), '(there is one)')
      const whole = await log(r.host)
      await rewrite(r.host, change)
      await r.host.reload()
      check(/^Solo run/.test(await first(r.host)), `${name} ${what}`, await first(r.host))
      check((await log(r.host)) === null, 'and nothing of it is left on the phone')
      await write(r.host, whole)
      await r.host.reload()
      await goBack(r.host)
      await until(() => playing(r.page))
      await sleep(500)
    }
    // Everybody falls.
    await r.host.evaluate(() => void (world.gameOver = true))
    await sleep(500)
    await r.host.reload()
    check(/^Solo run/.test(await first(r.host)), `${name} to a run that is lost`, await first(r.host))
  },
  'the captain walks out': async (name) => {
    const r = await room()
    await sleep(1000)
    await r.host.locator('[data-role="pause-button"]').tap()
    await sleep(400)
    for (const answer of ['Main menu', 'End it for both']) {
      await r.host.locator('.sf-pause__row').getByRole('button', { name: answer, exact: true }).tap()
      await sleep(400)
    }
    const ms = await until(async () => /HOST LEFT/.test(await words(r.page)), 10_000)
    check(ms !== null && ms < 4_000, `${name}: Bram knows at once (${ms} ms)`, (await words(r.page)).slice(0, 160))
    check(/^Solo run/.test(await first(r.host)), 'and the menu offers no way back', await first(r.host))
    check((await log(r.host)) === null, 'the log is closed')
  },
}

if (BASE) await playAll(cases)
