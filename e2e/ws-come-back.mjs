// Bram gets off the bus and on again. A friend who closes the game mid-run and
// joins again by the code gets their own body back, with everything on it: by
// the menu, by a closed page, in a new tab over the old one. Two windows side by
// side stay two players, and a place given up is a new body, as for anyone.
//
// Real pages, the real relay, real Web Locks and storage. `node e2e/ws-come-back.mjs`
// boots `wrangler dev` over a built dist/. Env: as in crew.mjs, and OLD_URL, an
// older build's pages, played with this one both ways round.

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, crew, dial, expire, OUT, playAll, pocket, room, seen, settled } from './crew.mjs'

const OLD = process.env.OLD_URL?.replace(/\/$/, '')
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const leaveByMenu = async (page) => {
  await page.locator('[data-role="pause-button"]').tap()
  await page.getByRole('button', { name: 'Main menu' }).tap()
  await page.getByRole('button', { name: /Press again/ }).tap()
  await page.locator('[data-role="start-menu"]').waitFor({ timeout: 20000 })
}

const bury = (host) =>
  host.evaluate(() => {
    world.revivesLeft = 0
    world.entities.find((e) => e.playerCtl?.playerId === 1).dead = true
  })
/** Odile takes the stairs, and the first card that is offered. */
const stairs = async (host) => {
  const next = await host.evaluate(() => {
    const { mission, level, floor } = world
    mission.exitUnlocked = true
    const { pos, prevPos } = world.entities.find((e) => e.playerCtl)
    for (const p of [pos, prevPos]) Object.assign(p, { x: level.exit.x + 0.5, y: level.exit.y + 0.5 })
    return floor + 1
  })
  await host.waitForFunction((next) => world.floor === next, next, { timeout: 20000 })
  await host.evaluate(() => {
    for (const e of world.entities) e.ai ? (e.dead = true) : delete e.playerCtl?.draft
  })
}
/** What Bram's page has on it, each state once, from now on. */
const note = (page) =>
  page.evaluate(() => {
    const up = (el) => !!el && el.getClientRects().length > 0
    const t0 = performance.now()
    window.noted = []
    const look = () => {
      const s = window.__sporefall
      const who = document.querySelector('[data-role=seat-who]')
      const card = document.querySelector('#headline')
      const news = [...document.querySelectorAll('[data-role=banner],[data-role=toast]')].filter((el) => up(el) && Number(getComputedStyle(el).opacity) > 0.5).map((el) => `"${el.textContent}"`)
      const what = [s?.phase, up(card) && card.textContent, up(who) && who.textContent, ...news].filter(Boolean).join(', ')
      if (window.noted.at(-1)?.what !== what) window.noted.push({ t: Math.round(performance.now() - t0), what })
    }
    setInterval(look, 50)
    look()
  })
const watching = (page) =>
  page.waitForFunction(() => /Watching P1/.test(document.querySelector('[data-role=seat-who]')?.textContent ?? '') && document.querySelector('[data-role=seat-who]').getClientRects().length > 0, null, { timeout: 25000 }).then(() => true, () => false)
const inSeat = async (r, name, slot) => {
  const up = await watching(r.page)
  const now = await r.page.evaluate(() => {
    const s = window.__sporefall
    const { self, entities, floor } = s.peekView()
    return { phase: s.phase, slot: s.slot, dead: !!self?.dead, sees: entities.filter((e) => !e.playerCtl).length, floor, noted: window.noted }
  })
  const story = now.noted.map((n) => `${(n.t / 1000).toFixed(1)}s ${n.what}`).join(' > ')
  console.log(`       ${story}`)
  check(up && now.phase === 'playing' && now.slot === slot, `${name}: back in the same seat, watching P1`, story)
  check(now.dead && (await crew(r.host)).length === 1, 'still dead, and nobody new', JSON.stringify(await crew(r.host)))
  check(!now.noted.some((n) => /^(rejected|ended)/.test(n.what)), 'and never shown the door', story)
  await sleep(700)
  const there = await r.page.evaluate(() => window.__sporefall.peekView().entities.filter((e) => !e.playerCtl).length)
  check(there > 3 && now.floor === (await r.host.evaluate(() => world.floor)), 'and they see the room that P1 is in', there)
}

const cases = {
  'dead for good, and the line goes': async (name) => {
    const r = await room({ film: 'dead-line' })
    await bury(r.host)
    check(await watching(r.page), 'Bram watches Odile')
    const slot = await r.page.evaluate(() => window.__sporefall.slot)
    await note(r.page)
    await r.page.evaluate(() => window.cutLines())
    await r.page.waitForFunction(() => window.__sporefall.phase === 'reconnecting', null, { timeout: 15000 })
    await sleep(600)
    await r.page.screenshot({ path: join(OUT, 'dead-line-away.png') })
    await r.page.waitForFunction(() => window.__sporefall.phase !== 'reconnecting', null, { timeout: 40000 })
    await inSeat(r, name, slot)
    await r.page.screenshot({ path: join(OUT, 'dead-line-back.png') })
  },
  'dead for good, and the phone nods off': async (name) => {
    const r = await room()
    await bury(r.host)
    check(await watching(r.page), 'Bram watches Odile')
    const slot = await r.page.evaluate(() => window.__sporefall.slot)
    await note(r.page)
    const wake = await pocket(r)
    await sleep(30000)
    await wake()
    await sleep(9000)
    await inSeat(r, name, slot)
  },
  'killed while away, and the team two floors on': async (name) => {
    const r = await room({ film: 'dead-stairs' })
    const slot = await r.page.evaluate(() => window.__sporefall.slot)
    await note(r.page)
    const wake = await pocket(r, { cut: true })
    await bury(r.host)
    await sleep(500)
    await stairs(r.host)
    await sleep(500)
    await stairs(r.host)
    await sleep(4000)
    await wake()
    await r.page.waitForFunction(() => window.__sporefall.phase === 'reconnecting', null, { timeout: 20000 }).catch(() => {})
    await r.page.waitForFunction(() => window.__sporefall.phase !== 'reconnecting', null, { timeout: 40000 })
    await sleep(1500)
    await r.page.screenshot({ path: join(OUT, 'dead-stairs-back.png') })
    // The lift let them out (game/out.ts): a new body in the old seat.
    const now = await r.page.evaluate(() => {
      const { phase, slot } = window.__sporefall
      const { self, floor } = window.__sporefall.peekView()
      return { phase, slot, floor, dead: !!self?.dead, hp: self?.health?.hp }
    })
    const down = await r.host.evaluate(() => world.floor)
    check(now.phase === 'playing' && now.slot === slot && now.floor === down && !now.dead && now.hp > 0, `${name}: on their feet in the same seat, down there`, JSON.stringify(now))
    check((await crew(r.host)).length === 2, 'and there is one of them', JSON.stringify(await crew(r.host)))
  },
  'left by the menu, back by the code': async (name) => {
    const r = await room({ film: 'menu' })
    await leaveByMenu(r.page)
    await sleep(3000)
    await r.host.screenshot({ path: join(OUT, 'come-back-away.png') })
    await r.bram.online(r.page)
    await dial(r.page, r.code)
    const now = await settled(r.page)
    await r.host.screenshot({ path: join(OUT, 'come-back-host.png') })
    await r.page.screenshot({ path: join(OUT, 'come-back-friend.png') })
    check(same(now, r.old), `${name}: the same body, scrip and gun`, JSON.stringify([r.old, now]))
    const all = await crew(r.host)
    check(all.length === 2 && all.every((c) => !c.stun), 'one Bram, awake', JSON.stringify(all))
    const { x } = await r.page.evaluate(() => window.__sporefall.peekView().self.pos)
    await r.page.keyboard.down('d')
    await sleep(700)
    await r.page.keyboard.up('d')
    await sleep(500)
    const walked = (await r.host.evaluate((id) => world.byId.get(id).pos.x, now.id)) - x
    check(Math.abs(walked) > 0.5, 'and Bram answers the stick', walked)
  },
  'the page closed, a new one opened': async (name) => {
    const r = await room()
    await r.page.close()
    await sleep(2000)
    const page = await r.bram.open()
    await dial(page, r.code)
    check(same(await settled(page), r.old), `${name}: the same body, scrip and gun`)
    check((await crew(r.host)).length === 2, 'one Bram')
  },
  'a new tab over the old one': async (name) => {
    const r = await room()
    const cdp = await r.bram.ctx.newCDPSession(r.page)
    await r.page.evaluate(() => window.putBehind(true))
    await cdp.send('Debugger.enable')
    await cdp.send('Debugger.pause')
    const page = await r.bram.open()
    await dial(page, r.code)
    check(same(await settled(page), r.old), `${name}: the same body, scrip and gun`)
    check((await crew(r.host)).length === 2, 'one Bram')
    await page.evaluate(() => window.putBehind(true))
    await cdp.send('Debugger.resume')
    await cdp.send('Debugger.disable')
    await r.page.evaluate(() => window.putBehind(false))
    await sleep(8000)
    const said = await r.page.locator('body').innerText()
    await r.page.screenshot({ path: join(OUT, 'come-back-old-tab.png') })
    check(/playing on another screen/.test(said) && /DISCONNECTED/.test(said), 'the old tab says where Bram is', said.replace(/\s+/g, ' ').slice(0, 200))
    check(same(await seen(page), r.old) && (await crew(r.host)).length === 2, 'and does not fight for the place')
  },
  'two windows side by side': async (name) => {
    const r = await room()
    const beside = await r.bram.open()
    await dial(beside, r.code)
    const two = await settled(beside)
    check(two.id !== r.old.id && two.scrip === 0, `${name}: two players`, JSON.stringify(two))
    check(same(await seen(r.page), r.old) && (await crew(r.host)).length === 3, 'the first one untouched')
  },
  'the place given up': async (name) => {
    const r = await room()
    await leaveByMenu(r.page)
    await expire(r.host)
    await sleep(500)
    await r.bram.online(r.page)
    await dial(r.page, r.code)
    const now = await settled(r.page)
    check(now.id !== r.old.id && now.scrip === 0, `${name}: in as anyone else`, JSON.stringify(now))
    check((await crew(r.host)).length === 2, 'one Bram')
  },
  'the page opened anew on the last screen': async (name) => {
    const r = await room()
    await r.host.evaluate(() => {
      world.revivesLeft = 0
      for (const e of world.entities) if (e.playerCtl) e.dead = true
    })
    await r.host.waitForFunction(() => world.gameOver && document.querySelector('#headline')?.checkVisibility(), null, { timeout: 15000 })
    await sleep(1500)
    // Everything the host is told, by banner, message or chip, from here on.
    await r.host.evaluate(() => {
      window.told = []
      setInterval(() => {
        for (const el of document.querySelectorAll('[data-role=banner],[data-role=toast],[data-role=link-chip]')) {
          const text = el.checkVisibility({ opacityProperty: true }) ? el.textContent.replace(/\d+ ms/, 'n ms') : ''
          if (text && !window.told.includes(text)) window.told.push(text)
        }
      }, 50)
    })
    await r.page.close()
    const page = await r.bram.open()
    await dial(page, r.code)
    await page.waitForFunction(() => /waiting for host to start/.test(document.querySelector('#status')?.textContent ?? ''), null, { timeout: 20000 })
    await sleep(9000)
    await r.host.screenshot({ path: join(OUT, 'come-back-last-screen-host.png') })
    await page.screenshot({ path: join(OUT, 'come-back-last-screen-friend.png') })
    const told = await r.host.evaluate(() => window.told.join(' | '))
    // Slow to come back, and it is said that they left: then also that they are back.
    check(!/quiet|weak/i.test(told) && !/left the run(?!.*P2 is back)/.test(told), `${name}: the host never thinks that they are still gone`, told)
    await r.host.getByRole('button', { name: 'Run it back' }).tap()
    const now = await settled(page)
    check((await crew(r.host)).length === 2 && !!now, 'and "Run it back" takes them both', JSON.stringify(now))
  },
  ...(OLD
    ? {
        'an older host': async (name) => {
          const r = await room({ hostSite: OLD })
          const again = async () => {
            await leaveByMenu(r.page)
            await sleep(1000)
          }
          await again()
          await r.bram.online(r.page)
          await dial(r.page, r.code)
          check(same(await settled(r.page), r.old), `${name}: the same body, scrip and gun`)
          await again()
          await expire(r.host)
          await sleep(500)
          await r.bram.online(r.page)
          await dial(r.page, r.code)
          const now = await settled(r.page)
          check(now.id !== r.old.id && now.scrip === 0 && (await crew(r.host)).length === 2, 'place given up: in as anyone else', JSON.stringify(now))
        },
        'an older friend': async (name) => {
          const r = await room({ friendSite: OLD })
          await leaveByMenu(r.page)
          await sleep(1000)
          await r.bram.online(r.page)
          await dial(r.page, r.code)
          const now = await settled(r.page)
          check(now.id !== r.old.id, `${name}: plays on in a new body, as before`, JSON.stringify(now))
        },
      }
    : {}),
}

await playAll(cases)
