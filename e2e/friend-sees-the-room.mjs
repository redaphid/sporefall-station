// Odile and Bram stand side by side on the fourth floor, in the thick of it, and each
// says who is there. Same floor, same tile, two lists. His used to be the shorter one:
// the host told a friend of the 48 nearest things, and most of a room is chairs.
//
// Nobody moves for the count. On his phone, then on a laptop, which shows four times as much.
//
// And the doors, the crates and the loot, on the sixth floor, where it is fullest: on a small
// phone and on a long one. FULL=1 looks from further off as well, where a picture still has
// too little room for them all, and says how much is wanting.
//
// Then the same over a road that is three hundred milliseconds long and stops now and then:
// a longer list must not mean an older one. And, with OLD_SITE, beside a page from before.
//
// Two real pages over the real relay. `node e2e/friend-sees-the-room.mjs`; env as in crew.mjs.

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BASE, check, dial, OUT, phone, playAll, via } from './crew.mjs'
import { startFaultProxy } from './ws-fault-proxy.mjs'

const PLACES = 8
const PX = 32

const party = async ({ hostSite, friendSite, query, deck = 4, full = false, zoom = 1 } = {}) => {
  if (zoom !== 1) query = `${query ?? ''}&zoom=${zoom}`
  const host = await (await phone('Odile', hostSite, undefined, 1, query)).open()
  await host.getByRole('button', { name: 'Host online game' }).tap()
  await host.waitForFunction(() => document.querySelector('#room-code')?.textContent?.length === 4, null, { timeout: 60_000 })
  const bram = await (await phone('Bram', friendSite, undefined, 1, query)).open()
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
  for (let floor = 2; floor <= deck; floor++) {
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
  const places = await host.evaluate(([n, full]) => {
    const folk = world.entities.filter((e) => (full || e.kind === 'npc') && !e.dead && !e.playerCtl)
    const crowd = (at) => folk.filter((e) => Math.abs(e.pos.x - at.pos.x) < 11 && Math.abs(e.pos.y - at.pos.y) < 5).length
    const out = []
    for (const e of folk.map((e) => [crowd(e), e.id, e]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(([, , e]) => e))
      if (out.length < n && out.every((p) => Math.hypot(p.x - e.pos.x, p.y - e.pos.y) > 9)) out.push({ x: e.pos.x, y: e.pos.y })
    return out
  }, [PLACES, full])
  return { host, bram, places, full, zoom }
}

const go = async ({ host }, place) => {
  await host.evaluate((p) => void (window.stand = p), place)
  await sleep(1500)
}

/** Everybody (`full`: everything) the host has on the part of the floor that Bram's page shows, and which of
 * them his page knows. */
const count = async ({ host, bram, full, zoom }) => {
  const { x, y, w, h, has } = await bram.evaluate(() => {
    const v = window.__sporefall.peekView()
    return { x: v.self.pos.x, y: v.self.pos.y, w: innerWidth, h: innerHeight, has: v.entities.map((e) => e.id) }
  })
  const there = await host.evaluate(({ x, y, hw, hh, full }) => world.entities.filter((e) => (full ? !e.playerCtl : e.kind === 'npc') && !e.dead && Math.abs(e.pos.x - x) < hw && Math.abs(e.pos.y - y) < hh).map((e) => [e.id, e.archetype]), {
    x,
    y,
    hw: w / 2 / PX / zoom,
    hh: h / 2 / PX / zoom,
    full,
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

/** How old the newest picture on Bram's page is, in the host's ticks. */
const age = async ({ host, bram }, seconds) => {
  const out = []
  for (let i = 0; i < seconds * 5; i++) {
    const [now, had] = await Promise.all([host.evaluate(() => world.tick), bram.evaluate(() => window.__sporefall.lastSnapTick)])
    out.push(now - had)
    await sleep(200)
  }
  return out.sort((a, b) => a - b)
}

const { OLD_SITE } = process.env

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
  'the furniture': async () => {
    const r = await party({ deck: 6, full: true })
    for (const [name, width, height] of [['small', 740, 360], ['long', 915, 412], ['tablet', 1024, 768]]) {
      for (const p of [r.host, r.bram]) await p.setViewportSize({ width, height })
      const { there, missing } = await tour(r, name)
      const what = `${missing.length} of ${there} missing: ${[...new Set(missing)].join()}`
      if (name === 'tablet') console.log(`       ${name}: ${what}`)
      else check(there > 200 && missing.length <= there * 0.02, `on a ${name} phone he has the doors, the crates and the loot`, what)
    }
  },
  ...(process.env.FULL && {
    'zoomed out': async () => {
      const { there, missing } = await tour(await party({ deck: 6, full: true, zoom: 0.5 }), 'out')
      console.log(`       ${missing.length} of ${there} missing`)
    },
  }),
  'on a bad road': async () => {
    const road = await startFaultProxy(0, new URL(BASE).origin.replace(/^http/, 'ws'))
    via(`ws://localhost:${road.port}/ws`)
    const r = await party({ query: '&p2p=0' })
    await go(r, r.places[0])
    road.delay(75, 40)
    // A piece lost on the way holds up all that is behind it.
    const holes = setInterval(() => {
      const role = Math.random() < 0.5 ? 'host' : 'client'
      road.freeze(role, true)
      setTimeout(() => road.freeze(role, false), 400)
    }, 2500)
    const half = (a) => a[Math.floor(a.length / 2)]
    const [early, late] = [await age(r, 15), await age(r, 15)]
    clearInterval(holes)
    via(undefined)
    console.log(`       the picture is ${half(early)} ticks old, then ${half(late)}; at the worst ${early.at(-1)}, then ${late.at(-1)}`)
    check(half(late) <= half(early) + 3, 'no picture waits behind another', `${half(early)}, ${half(late)}`)
    const { there, missing } = await count(r)
    check(there.length > 5 && missing.length === 0, 'and nobody is missing from it', missing.join())
  },
  ...(OLD_SITE && {
    'an old friend': async () => {
      const { there, missing } = await tour(await party({ friendSite: OLD_SITE }), 'old-friend')
      check(there > 60 && missing.length === 0, 'a page from before knows everybody too, for it is the host who tells', `${missing.length} of ${there} missing`)
    },
    'an old host': async () => {
      const { there, missing } = await tour(await party({ hostSite: OLD_SITE }), 'old-host')
      check(there > 60 && missing.length < there / 4, 'a host from before tells as much as it did', `${missing.length} of ${there} missing`)
    },
  }),
})
