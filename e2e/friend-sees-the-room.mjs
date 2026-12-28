// Odile and Bram stand side by side on the fourth floor, in the thick of it, and each
// says who is there. Same floor, same tile, two lists. His used to be the shorter one:
// the host told a friend of the 48 nearest things, and most of a room is chairs.
//
// Nobody moves for the count. On his phone, then on a laptop, which shows four times as much.
//
// Two real pages over the real relay. `node e2e/friend-sees-the-room.mjs`; env as in crew.mjs.

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, dial, OUT, phone, playAll } from './crew.mjs'

const FLOOR = 4
const PLACES = 8
const PX = 32

const party = async () => {
  const host = await (await phone('Odile', undefined, undefined, 1)).open()
  await host.getByRole('button', { name: 'Host online game' }).tap()
  await host.waitForFunction(() => document.querySelector('#room-code')?.textContent?.length === 4, null, { timeout: 60_000 })
  const bram = await (await phone('Bram', undefined, undefined, 1)).open()
  await dial(bram, await host.evaluate(() => document.querySelector('#room-code').textContent))
  await host.waitForFunction(() => document.querySelectorAll('#players > *').length === 2, null, { timeout: 60_000 })
  await host.getByRole('button', { name: 'Start game' }).tap()
  await bram.waitForFunction(() => window.__sporefall?.phase === 'playing' && window.__sporefall.peekView().self, null, { timeout: 60_000 })
  await host.evaluate(() => {
    window.hold = () => {
      for (const e of world.entities) {
        // Statues, so that two looks a moment apart can be compared.
        if (e.kind === 'npc') {
          delete e.ai
          e.vel.x = e.vel.y = e.intent.x = e.intent.y = 0
        }
        if (!e.playerCtl) continue
        delete e.playerCtl.draft
        e.health.hp = e.health.max
        if (window.stand) Object.assign(e.pos, { x: window.stand.x + (e.playerCtl.playerId ? 0 : 0.7), y: window.stand.y })
      }
    }
    setInterval(window.hold, 30)
  })
  for (let floor = 2; floor <= FLOOR; floor++) {
    await host.evaluate(() => {
      window.stand = undefined
      world.mission.complete = world.mission.exitUnlocked = true
      const me = world.entities.find((e) => e.playerCtl?.playerId === 0)
      Object.assign(me.pos, { x: world.level.exit.x + 0.5, y: world.level.exit.y + 0.5 })
    })
    await host.waitForFunction((floor) => world.floor === floor, floor, { timeout: 20_000 })
    await bram.waitForFunction((floor) => window.__sporefall.peekView().floor === floor, floor, { timeout: 20_000 })
    await sleep(500)
  }
  // The liveliest places, no two of them in one room.
  const places = await host.evaluate((n) => {
    const folk = world.entities.filter((e) => e.kind === 'npc' && !e.dead)
    const crowd = (at) => folk.filter((e) => Math.abs(e.pos.x - at.pos.x) < 11 && Math.abs(e.pos.y - at.pos.y) < 5).length
    const out = []
    for (const e of folk.map((e) => [crowd(e), e.id, e]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(([, , e]) => e))
      if (out.length < n && out.every((p) => Math.hypot(p.x - e.pos.x, p.y - e.pos.y) > 9)) out.push({ x: e.pos.x, y: e.pos.y })
    return out
  }, PLACES)
  return { host, bram, places }
}

const go = async ({ host }, place) => {
  await host.evaluate((p) => void (window.stand = p), place)
  await sleep(1500)
}

/** Everybody the host has on the part of the floor that Bram's page shows, and which of
 * them his page knows. */
const count = async ({ host, bram }) => {
  const { x, y, w, h, has } = await bram.evaluate(() => {
    const v = window.__sporefall.peekView()
    return { x: v.self.pos.x, y: v.self.pos.y, w: innerWidth, h: innerHeight, has: v.entities.map((e) => e.id) }
  })
  const there = await host.evaluate(({ x, y, hw, hh }) => world.entities.filter((e) => e.kind === 'npc' && !e.dead && Math.abs(e.pos.x - x) < hw && Math.abs(e.pos.y - y) < hh).map((e) => [e.id, e.archetype]), {
    x,
    y,
    hw: w / 2 / PX,
    hh: h / 2 / PX,
  })
  return { there, missing: there.filter(([id]) => !has.includes(id)) }
}

const tour = async (r, name) => {
  let there = 0
  const missing = []
  for (const [i, place] of r.places.entries()) {
    await go(r, place)
    const c = await count(r)
    there += c.there.length
    missing.push(...c.missing.map(([, a]) => a))
    await Promise.all(['host', 'bram'].map((who) => r[who].screenshot({ path: join(OUT, `whole-room-${name}-${i}-${who}.png`) })))
    console.log(`       place ${i}: ${c.there.length} on his screen, ${c.missing.length} he is not told of`)
  }
  return { there, missing }
}

/** Pictures of the world that reach Bram's page in a second. */
const rate = async (page) => {
  const n = await page.evaluate(async () => {
    const s = window.__sporefall
    const seen = new Set()
    const t = setInterval(() => seen.add(s.lastSnapTick), 10)
    await new Promise((r) => setTimeout(r, 4000))
    clearInterval(t)
    return seen.size
  })
  return n / 4
}

await playAll({
  'on a phone': async () => {
    const r = await party()
    const { there, missing } = await tour(r, 'phone')
    check(there > 60, `${there} creatures on his screen in ${r.places.length} lively places`)
    check(missing.length === 0, 'and his phone knows every one', `${missing.length} missing: ${[...new Set(missing)].join()}`)
    const fps = await rate(r.bram)
    check(fps > 8, `with ${fps.toFixed(1)} pictures a second, as ever`)
  },
  'on a laptop': async () => {
    const r = await party()
    for (const p of [r.host, r.bram]) await p.setViewportSize({ width: 1440, height: 900 })
    const { there, missing } = await tour(r, 'laptop')
    check(there > 100, `${there} creatures on their screen`)
    check(missing.length <= there * 0.01, 'and he knows all but one in a hundred', `${missing.length} missing: ${[...new Set(missing)].join()}`)
  },
})
