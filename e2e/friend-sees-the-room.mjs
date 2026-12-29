// Odile and Bram stand side by side on the fourth floor, in the thick of it, and each
// says who is there. Same floor, same tile, two lists. His used to be the shorter one:
// the host told a friend of the 48 nearest things, and most of a room is chairs.
//
// Nobody moves for the count. On his phone, then on a laptop, which shows four times as much.
//
// And the doors, the crates and the loot, on the sixth floor, where it is fullest: on phones,
// on a tablet, and from twice as far off. A picture has too little room for them all, so his
// page keeps a book of what stands still. It has to be there, and it has to be right: after
// every way a line can break, after new stairs and a new run, for whoever comes late.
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
  const code = await host.evaluate(() => document.querySelector('#room-code').textContent)
  const bram = await (await phone('Bram', friendSite, undefined, 1, query)).open()
  await dial(bram, code)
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
  return { host, bram, places, full, zoom, code }
}

const go = async ({ host }, place) => {
  await host.evaluate((p) => void (window.stand = p), place)
  await sleep(1500)
}

/** Everybody (`full`: everything) the host has on the part of the floor that Bram's page shows, and which of
 * them his page knows. The host's page is asked last, and in that moment a sporeling may bud:
 * who is not known is looked for once more. */
const count = async (r) => {
  const { there, missing } = await tally(r)
  if (missing.length === 0) return { there, missing }
  await sleep(400)
  const still = new Set((await tally(r)).missing.map(([id]) => id))
  return { there, missing: missing.filter(([id]) => still.has(id)) }
}
const tally = async ({ host, bram, full, zoom }) => {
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

const about = (page, hers) =>
  page.evaluate((hers) => {
    const [all, me] = hers ? [world.entities, null] : [window.__sporefall.peekView().entities, window.__sporefall.peekView().self.pos]
    const still = all.filter((e) => ['interactable', 'door', 'pickup'].includes(e.kind) && !e.dead)
    return { me, things: still.map((e) => [e.id, e.archetype, e.pos.x, e.pos.y, e.door ? (e.door.open ? 'open' : 'shut') : e.kind === 'interactable' && e.used ? 'used' : '']) }
  }, hers)
/** What Bram's page has otherwise than the hall is, and what is wanting of all he could see from
 * anywhere on his widest screen. What puts itself right in a moment was only on its way. */
const wrong = async ({ host, bram }) => {
  const look = async () => {
    const [{ things }, his] = await Promise.all([about(host, true), about(bram, false)])
    const has = new Map(his.things.map((t) => [t[0], t]))
    const out = []
    for (const [id, what, x, y, how] of things) {
      const t = has.get(id)
      has.delete(id)
      if (!t && Math.abs(x - his.me.x) < 23.5 && Math.abs(y - his.me.y) < 15.5) out.push(`${id} lacks ${what} ${how}`)
      if (t && (t[1] !== what || t[4] !== how || Math.hypot(t[2] - x, t[3] - y) > 0.1)) out.push(`${id} has ${t[1]} ${t[4]} for ${what} ${how}`)
    }
    for (const [id, t] of has) out.push(`${id} has ${t[1]} where there is none`)
    return { out, n: things.length }
  }
  const [first, , second] = [await look(), await sleep(700), await look()]
  return { n: second.n, wrong: first.out.filter((l) => second.out.includes(l)) }
}
/** Doors slam, crates are gone, somebody has used things and shoved others. */
const upheaval = (host, round) =>
  host.evaluate((round) => {
    const still = world.entities.filter((e) => ['interactable', 'door', 'pickup'].includes(e.kind) && !e.dead && e.id !== world.mission.targetEntityId)
    still.forEach((e, i) => {
      const what = (i + round) % 7
      if (e.door) e.door.open = what < 3 ? !e.door.open : e.door.open
      else if (what === 0) e.dead = true
      else if (what === 1) e.pos.x += 0.3
      else if (what === 2 && e.kind === 'interactable') e.used = !e.used
    })
  }, round)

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
    for (const [name, width, height] of [['small phone', 740, 360], ['long phone', 915, 412], ['tablet', 1024, 768]]) {
      for (const p of [r.host, r.bram]) await p.setViewportSize({ width, height })
      const { there, missing } = await tour(r, name.replace(' ', '-'))
      check(there > 200 && missing.length === 0, `on a ${name} he has the doors, the crates and the loot`, `${missing.length} of ${there} missing: ${[...new Set(missing)].join()}`)
    }
  },
  'from twice as far off': async () => {
    const r = await party({ deck: 6, full: true, zoom: 0.5 })
    const { there, missing } = await tour(r, 'out')
    check(there > 600 && missing.length === 0, 'and all that is on a small phone then', `${missing.length} of ${there} missing: ${[...new Set(missing)].join()}`)
    const w = await wrong(r)
    check(w.wrong.length === 0, `and of ${w.n} things on this floor none is on his page otherwise than it is`, w.wrong.slice(0, 5).join('; '))
  },
  'after everything that can happen': async () => {
    const road = await startFaultProxy(0, new URL(BASE).origin.replace(/^http/, 'ws'))
    via(`ws://localhost:${road.port}/ws`)
    const r = await party({ deck: 5, full: true })
    const { host, bram } = r
    const back = () => bram.waitForFunction(() => window.__sporefall?.phase === 'playing' && window.__sporefall.peekView().self, null, { timeout: 60_000 })
    let round = 0
    const after = async (what, happens, who = r) => {
      await upheaval(host, round++)
      await happens()
      await upheaval(host, round++)
      await sleep(4_000)
      await back()
      const w = await wrong(who)
      check(w.n > 60 && w.wrong.length === 0, `${what}: ${w.n} things, and all of it is right`, `${w.wrong.length} wrong: ${w.wrong.slice(0, 5).join('; ')}`)
    }
    await go(r, r.places[0])
    await after('nothing yet', () => sleep(100))
    await after('his line to the relay is cut', async () => (road.kill('client'), sleep(2_000)))
    await after('hers is', async () => (road.kill('host'), sleep(2_000)))
    await after('the direct link dies, and the relay carries on', async () => (await bram.evaluate(() => window.cutLines('RTCPeerConnection')), await sleep(3_000)))
    await after('all his lines die at once', async () => (await bram.evaluate(() => window.cutLines()), await sleep(8_000)))
    await after('she was asleep for twelve seconds', async () => {
      await host.evaluate(() => {
        const s = window.__sporefall
        const { tick } = s
        s.tick = () => {}
        setTimeout(() => (s.tick = tick), 12_000)
      })
      await sleep(14_000)
    })
    await after('new stairs', async () => {
      await host.evaluate(() => {
        window.stand = undefined
        world.mission.complete = world.mission.exitUnlocked = true
        const me = world.entities.find((e) => e.playerCtl?.playerId === 0)
        Object.assign(me.pos, { x: world.level.exit.x + 0.5, y: world.level.exit.y + 0.5 })
      })
      await bram.waitForFunction(() => window.__sporefall.peekView().floor === 6, null, { timeout: 20_000 })
    })
    const cleo = await (await phone('Cleo', undefined, undefined, 1)).open()
    await dial(cleo, r.code)
    await cleo.waitForFunction(() => window.__sporefall?.phase === 'playing' && window.__sporefall.peekView().self, null, { timeout: 60_000 })
    await after('somebody comes late', () => sleep(1_000), { host, bram: cleo })
    await after('"Run it back"', async () => {
      await host.evaluate(() => window.__sporefall.restart())
      await bram.waitForFunction(() => window.__sporefall.peekView().floor === 1, null, { timeout: 20_000 })
    })
    via(undefined)
  },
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
    'an old friend and a new one': async () => {
      const r = await party({ friendSite: OLD_SITE, deck: 6, full: true, zoom: 0.5 })
      const cleo = await (await phone('Cleo', undefined, undefined, 1, '&zoom=0.5')).open()
      await dial(cleo, r.code)
      await cleo.waitForFunction(() => window.__sporefall?.phase === 'playing' && window.__sporefall.peekView().self, null, { timeout: 60_000 })
      await go(r, r.places[0])
      await upheaval(r.host, 1)
      await sleep(2_000)
      const [his, hers] = [await wrong(r), await wrong({ host: r.host, bram: cleo })]
      check(hers.wrong.length === 0, `the new one has all of it, and right`, hers.wrong.slice(0, 5).join('; '))
      check(his.wrong.length > 10 && his.wrong.every((l) => l.includes('lacks')), 'the old one lacks what he always lacked, and has nothing wrong', `${his.wrong.length}: ${his.wrong.filter((l) => !l.includes('lacks')).join('; ')}`)
    },
    'an old host, and the furniture': async () => {
      const r = await party({ hostSite: OLD_SITE, deck: 6, full: true })
      await go(r, r.places[0])
      await upheaval(r.host, 1)
      await sleep(2_000)
      const his = await wrong(r)
      check(his.wrong.every((l) => l.includes('lacks')), 'beside a host from before he keeps nothing he was not told of just now', his.wrong.filter((l) => !l.includes('lacks')).join('; '))
    },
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
