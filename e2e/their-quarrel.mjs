// A warden and an acolyte, sworn enemies, both put in the room with the Spore Node. They
// went for each other in the first tick, the node stood between them, and it was dead before
// anybody had taken a step: job done, every door open, the whole station on its way to you.
//
// Nobody: two such floors, and nobody lifts a finger. They fight, the node is as it was.
// Crew: the same quarrel with a friend looking on, who may have an older page (FRIEND_SITE);
// then the warden turns on the host, right across the node, and that does count.
//
// Env as in crew.mjs. `node e2e/their-quarrel.mjs`.

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BASE, check, OUT, phone, playAll, room } from './crew.mjs'

/** What the node has left, how the goal stands, and whether anybody near it has bled. */
const stand = (page) => page.evaluate(() => ({ left: window.goal?.health.hp, of: window.goal?.health.max, done: world.mission.complete, fought: window.near.some((e) => e.dead || e.health.hp < e.health.max) }))

await playAll({
  'nobody lifts a finger': async () => {
    for (const [seed, floor] of [[17, 8], [45, 6]]) {
      const page = await (await phone('Odile')).ctx.newPage()
      await page.addInitScript(() => {
        // From the very first tick on: there was not much time.
        const t = setInterval(() => {
          if (!window.world?.byId?.get(world.mission?.targetEntityId)) return
          const goal = world.byId.get(world.mission.targetEntityId)
          if (goal.archetype !== 'sporeNode') return
          clearInterval(t)
          window.goal = goal
          window.near = world.entities.filter((e) => e.ai && Math.hypot(e.pos.x - goal.pos.x, e.pos.y - goal.pos.y) < 3)
        }, 1)
      })
      await page.goto(`${BASE}/?mode=solo&scenario=armed&draft=off&seed=${seed}&floor=${floor}`)
      await page.waitForFunction((f) => window.world?.floor === f && world.tick > 0, floor, { timeout: 90_000 })
      const from = await page.evaluate(() => world.tick)
      await page.waitForFunction((t) => world.tick > t + 240, from, { timeout: 90_000 })
      const now = await stand(page)
      console.log(`  seed ${seed} floor ${floor}`, JSON.stringify(now))
      check(now.fought, 'they fight')
      check(now.left === now.of && !now.done, 'eight seconds on the node is whole and the job still to do', JSON.stringify(now))
      await page.screenshot({ path: join(OUT, `quarrel-${seed}.png`) })
    }
  },
  'a friend looks on': async () => {
    const r = await room({ scale: 1 })
    await r.host.evaluate(() => {
      const me = window.__sporefall.self
      // A clear stretch of floor, five by three, for the three of them.
      const { w: W, solid, spawn } = world.level
      const full = new Set(world.entities.filter((e) => e.kind === 'interactable').map((e) => Math.floor(e.pos.y) * W + Math.floor(e.pos.x)))
      const free = (x, y) => !solid[y * W + x] && !full.has(y * W + x)
      const spots = []
      for (let y = 2; y < 60; y++) for (let x = 4; x < 60; x++) if ([-3, -2, -1, 0, 1, 2].every((dx) => [-1, 0, 1].every((dy) => free(x + dx, y + dy)))) spots.push([x, y])
      const [x, y] = spots.sort((a, b) => Math.hypot(a[0] - spawn.x, a[1] - spawn.y) - Math.hypot(b[0] - spawn.x, b[1] - spawn.y))[0]
      window.at = [x + 0.5, y + 0.5]
      const put = (kind, what, x, y) => world.byId.get(JSON.parse(sporefall.verb(`spawn ${kind} ${what} ${x} ${y}`)).id)
      window.goal = Object.assign(put('interactable', 'sporeNode', at[0], at[1]), { radius: 0.4, health: { hp: 45, max: 45, iframes: 0 }, flammable: true })
      world.mission = { template: 'contain', targetEntityId: goal.id, complete: false, exitUnlocked: false, description: 'Burn back the Spore Node in the hall' }
      window.warden = put('npc', 'warden', at[0] - 1, at[1])
      window.moss = put('npc', 'acolyte', at[0] + 1, at[1])
      window.near = [warden, moss]
      for (const e of near) e.health.hp = e.health.max = 400
      for (const p of world.entities.filter((e) => e.playerCtl)) for (const q of [p.pos, p.prevPos]) Object.assign(q, { x: at[0] - 3, y: at[1] + (p === me ? 0 : 1) })
      // Out of reach and out of mind, until it is their turn.
      window.quiet = setInterval(() => { for (const p of world.entities) if (p.playerCtl) p.health.hp = p.health.max }, 20)
      for (const [e, foe] of [[warden, moss], [moss, warden]]) {
        window[`mind${e.id}`] = setInterval(() => { if (e.ai) Object.assign(e.ai, { mode: 'aggro', targetId: foe.id }); e.facing = Math.atan2(foe.pos.y - e.pos.y, foe.pos.x - e.pos.x) }, 5)
      }
    })
    await sleep(5000)
    const seenBy = () => r.page.evaluate(() => { const { entities, missionComplete } = window.__sporefall.peekView(); return { left: entities.find((e) => e.archetype === 'sporeNode' && !e.dead)?.health?.hp, done: missionComplete } })
    const now = await stand(r.host), his = await seenBy()
    console.log('  host', JSON.stringify(now), 'friend', JSON.stringify(his))
    await r.page.screenshot({ path: join(OUT, 'quarrel-friend.png') })
    check(now.fought, 'they do fight')
    check(now.left === now.of && !now.done, 'and the node is whole', JSON.stringify(now))
    check(his.left === now.of && his.done === false, 'on the friend\'s screen too', JSON.stringify(his))
    // Now he has had enough of being looked at.
    await r.host.evaluate(() => {
      clearInterval(window[`mind${warden.id}`])
      moss.dead = true
      const me = window.__sporefall.self
      for (const q of [me.pos, me.prevPos]) Object.assign(q, { x: goal.pos.x + 1.3, y: goal.pos.y })
      for (const q of [warden.pos, warden.prevPos]) Object.assign(q, { x: goal.pos.x - 1, y: goal.pos.y })
      setInterval(() => { if (warden.ai) Object.assign(warden.ai, { mode: 'aggro', targetId: me.id }); warden.facing = 0 }, 5)
    })
    const counts = await r.host.waitForFunction(() => goal.dead || goal.health.hp < goal.health.max, null, { timeout: 15_000 }).then(() => true, () => false)
    check(counts, 'a blow meant for the host, across the node, hurts it', JSON.stringify(await stand(r.host)))
    const told = await r.page.waitForFunction(() => { const { entities, missionComplete } = window.__sporefall.peekView(); const n = entities.find((e) => e.archetype === 'sporeNode' && !e.dead); return missionComplete || n?.health?.hp < 45 }, null, { timeout: 8000 }).then(() => true, () => false)
    check(told, 'and the friend sees it', JSON.stringify(await seenBy()))
  },
})
