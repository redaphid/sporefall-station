// Bram's phone locks in the middle of a corridor, with the crew's only keycard on him and
// three wardens coming round the corner. Odile hosts, and watches what they do about it.
//
//   • his phone goes dark: they were after him, and now he might as well be a pillar
//   • it wakes: still a pillar, until he takes a step, and then he is not
//   • the goal falls right beside him, by somebody else's hand: the station calls for Odile,
//     fourteen steps away, and not for the nearest pillar
//   • his page is gone for five minutes: the body goes, and the card lies where it stood
//
//   E2E_CHROMIUM=... [BASE_URL=https://.../betas/<name>] node e2e/asleep-is-safe.mjs

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, crew, expire, OUT, playAll, pocket, room } from './crew.mjs'

const CARD = 'keycard.wing2.cold_store'
/** Odile well out of the way and safe herself, Bram with three armed people round him. */
const corner = (host) =>
  host.evaluate((card) => {
    const at = (n) => world.entities.find((e) => e.playerCtl?.playerId === n)
    const [odile, bram] = [at(0), at(1)]
    bram.loadout.inventory.push({ itemId: card, qty: 1 })
    bram.health.iframes = 0
    world.hostile = true
    const { solid, w } = world.level
    const free = (x, y) => !solid[Math.floor(y) * w + Math.floor(x)]
    let n = 0
    for (let r = 2; r < 7 && n < 3; r++)
      for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r]])
        if (n < 3 && free(bram.pos.x + dx, bram.pos.y + dy)) {
          sporefall.verb(`spawn npc warden ${bram.pos.x + dx} ${bram.pos.y + dy}`)
          n++
        }
    const far = [[14, 0], [-14, 0], [0, 14], [10, 0], [-10, 0], [8, 0], [-8, 0]].find(([dx, dy]) => free(bram.pos.x + dx, bram.pos.y + dy)) ?? [0, 0]
    sporefall.verb(`teleport ${odile.id} ${bram.pos.x + far[0]} ${bram.pos.y + far[1]}`)
    window.keep = setInterval(() => (odile.health.hp = odile.health.max), 30)
    return n
  }, CARD)
const bram = (host) =>
  host.evaluate(() => {
    const e = world.entities.find((p) => p.playerCtl?.playerId === 1)
    return e && { hp: e.health.hp, max: e.health.max, down: !!e.playerCtl.downed, asleep: e.playerCtl.asleep !== undefined, x: e.pos.x, y: e.pos.y, tick: world.tick }
  })
const lying = (host) => host.evaluate((card) => world.entities.filter((e) => e.pickup?.itemId === card).map((e) => e.pos), CARD)

await playAll({
  pocket: async () => {
    const r = await room({ film: 'asleep' })
    const wake = await pocket(r)
    for (let i = 0; i < 100 && !(await bram(r.host)).asleep; i++) await sleep(100)
    check((await bram(r.host)).asleep, "Bram's phone is dark, and the host knows")
    check((await corner(r.host)) === 3, 'three wardens come round the corner')
    const before = await bram(r.host)
    await sleep(8000)
    await r.host.screenshot({ path: join(OUT, 'asleep-pillar.png') })
    const left = await bram(r.host)
    check(left.hp === left.max && left.tick > before.tick + 100, 'and leave him alone', JSON.stringify([before, left]))
    await wake()
    await sleep(3000)
    const awake = await bram(r.host)
    check(awake.hp === awake.max && awake.asleep, 'he looks at the screen: still a pillar', JSON.stringify(awake))
    await r.page.screenshot({ path: join(OUT, 'asleep-looks.png') })
    let hurt
    for (let i = 0; i < 30; i++) {
      const key = ['KeyD', 'KeyA'][i % 2]
      await r.page.keyboard.down(key)
      await sleep(300)
      await r.page.keyboard.up(key)
      hurt = await bram(r.host)
      if (!hurt.asleep && hurt.hp < hurt.max) break
    }
    check(!hurt.asleep, 'he takes a step, and is there again')
    check(hurt.hp < hurt.max, 'and so are they', JSON.stringify(hurt))
    await r.page.screenshot({ path: join(OUT, 'asleep-awake.png') })
  },

  goal: async () => {
    const r = await room()
    await pocket(r)
    for (let i = 0; i < 100 && !(await bram(r.host)).asleep; i++) await sleep(100)
    await corner(r.host)
    const seen = await r.host.evaluate(async () => {
      const [odile, bram] = [0, 1].map((n) => world.entities.find((e) => e.playerCtl?.playerId === n))
      // One of the three is the goal, whatever this floor was about.
      const goal = world.entities.filter((e) => e.ai && !e.dead).at(-1)
      Object.assign(world.mission, { template: 'assassinate', targetEntityId: goal.id })
      for (const p of [goal.pos, goal.prevPos]) Object.assign(p, { x: bram.pos.x + 1, y: bram.pos.y })
      goal.dead = true
      const after = new Set()
      const from = world.tick
      while (world.tick < from + 90) {
        for (const e of world.entities) if (e.ai && !e.dead && e.ai.targetId === bram.id) after.add(e.id)
        await new Promise((go) => setTimeout(go, 15))
      }
      return { called: { [odile.id]: 'Odile', [bram.id]: 'Bram' }[world.mission.alertFocusId], after: after.size, complete: world.mission.complete }
    })
    check(seen.complete && seen.called === 'Odile' && seen.after === 0, 'the goal falls beside him: nobody turns on the sleeper', JSON.stringify(seen))
    await r.host.screenshot({ path: join(OUT, 'asleep-goal.png') })
    const left = await bram(r.host)
    check(left.hp === left.max && left.asleep, 'and he sleeps on', JSON.stringify(left))
  },

  'five minutes': async () => {
    const r = await room()
    await corner(r.host)
    await r.host.evaluate(() => world.entities.forEach((e) => e.ai && (e.dead = true)))
    const at = await bram(r.host)
    await r.page.close()
    await sleep(6000)
    check((await crew(r.host)).length === 2 && !(await lying(r.host)).length, 'his page is gone: his place is kept, and the card with it')
    await expire(r.host)
    await sleep(1000)
    const cards = await lying(r.host)
    check((await crew(r.host)).length === 1, 'five minutes later his body is gone')
    check(cards.length === 1 && Math.hypot(cards[0].x - at.x, cards[0].y - at.y) < 1.5, 'and the card lies where he stood', JSON.stringify([at, cards]))
    await r.host.evaluate(([c]) => sporefall.verb(`teleport ${world.entities.find((e) => e.playerCtl).id} ${c.x + 2} ${c.y}`), cards)
    await sleep(1500)
    await r.host.screenshot({ path: join(OUT, 'asleep-card.png') })
  },
})
