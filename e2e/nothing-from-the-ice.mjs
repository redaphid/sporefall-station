// Pell has a frost ray, and one by one everybody down here who does their work without
// moving a muscle gets a turn of it: the siege gun, the medic, the diver with the charge,
// the hive spire, the Alpha. Each is first seen to do it, then stands four seconds in the
// ice, and then thaws.
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=spire] node e2e/nothing-from-the-ice.mjs

import { join } from 'node:path'
import { BASE, check, OUT, phone, playAll } from './crew.mjs'

const FROST = 120 // ticks, what a frost ray gives

/** Who, on which stage (src/game/scenarios.ts), what it does, and its clock, wound so
 * that its next turn falls in the middle of the ice. */
const HANDS = {
  'the siege gun': { stage: 'tide-siege', who: 'artillery', act: 'lob', by: 'entityId', clock: 'lobAt' },
  'the medic': { stage: 'tide-medic', who: 'medic', act: 'heal', by: 'byId' },
  'the diver with the charge': { stage: 'tide-sappers', who: 'sapper', act: 'sapperCharge', by: 'entityId' },
  'the hive spire': { stage: 'hive-spread', who: 'hivespire', act: 'hiveSpawn', by: 'byId', clock: 'nextSpawnAt' },
  'the Alpha': { stage: 'hive-spread', who: 'boss', act: 'aiGoal', by: 'entityId', clock: 'summonAt' },
}

const scene = ({ stage, who, act, by, clock }) => async (name) => {
  const pell = await phone('Pell')
  const page = await pell.ctx.newPage()
  await page.goto(`${BASE}/?mode=solo&scenario=${stage}&e2e&debug`)
  await page.waitForFunction(() => window.sporefall && window.world?.entities.some((e) => e.playerCtl), null, { timeout: 30000 })
  await page.evaluate(
    ({ who, act, by, clock }) => {
      const p = world.entities.find((e) => e.playerCtl)
      const solid = (x, y) => world.level.solid[Math.floor(y) * world.level.w + Math.floor(x)]
      const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
      const clear = (a, b) => Array.from({ length: 41 }, (_, i) => i / 40).every((k) => [-0.35, 0.35].every((o) => !solid(a.x + (b.x - a.x) * k + o, a.y + (b.y - a.y) * k + o)))
      const put = (e, at) => {
        e.pos = { ...at }
        e.prevPos = { ...at }
        e.vel = { x: 0, y: 0 }
      }
      if (who === 'boss') {
        const spire = world.entities.find((e) => e.hive)
        spire.dead = true
        world.byId.get(JSON.parse(sporefall.verb(`spawn npc boss ${spire.pos.x} ${spire.pos.y}`)).id).speed = 0
      }
      const actor = world.entities.find((e) => e.archetype === who || e.ai?.group?.role === who)
      const mates = () => world.entities.filter((e) => e !== actor && e.ai && !e.dead)
      const g = actor.ai.group && world.groups.list.find((g) => g.id === actor.ai.group.id)
      const spots = []
      for (let y = 1; y < world.level.h - 1; y++) for (let x = 1; x < world.level.w - 1; x++) if (!solid(x, y)) spots.push({ x: x + 0.5, y: y + 0.5 })
      const home = { ...actor.pos }
      if (who !== 'sapper') {
        // Pell in full view of it, five tiles off, and it stays where it was found.
        const at = spots.filter((s) => clear(s, home)).sort((a, b) => Math.abs(near(a, home) - 5) - Math.abs(near(b, home) - 5))[0]
        put(p, at)
      }
      window.said = []
      let since = world.tick
      window.keep = setInterval(() => {
        p.health.hp = p.health.max = 9000
        if (p.playerCtl.draft) delete p.playerCtl.draft
        if (who === 'artillery' || who === 'medic') put(actor, home)
        if (actor.health && !actor.dead) actor.health.hp = actor.health.max
        // Its patients stand by it, and never get well.
        if (who === 'medic') for (const [i, m] of mates().entries()) {
          m.health.hp = Math.max(4, Math.min(m.health.hp, m.health.max * 0.3))
          put(m, { x: home.x + Math.cos(i * 2.1) * 1.1, y: home.y + Math.sin(i * 2.1) * 1.1 })
        }
        for (const ev of sporefall.events(since)) if (ev.type === act && ev[by] === actor.id && (act !== 'aiGoal' || ev.goal === 'summon')) window.said.push(ev.tick)
        since = world.tick + 1
      }, 8)
      window.actor = actor
      window.freeze = (ticks) => {
        const from = world.tick
        if (clock) (actor.hive ?? actor.ai)[clock] = from + 45
        // The diver gets to its door in the ice, or it would have laid the charge first.
        if (who === 'sapper') put(actor, g.face)
        actor.fx = { ...actor.fx, frozen: { until: from + ticks } }
        return from
      }
    },
    { who, act, by, clock },
  )
  // The charge is laid once and for all, so the diver has no free turn before the ice.
  if (who === 'sapper') await page.waitForFunction(() => world.groups.list.some((g) => g.face), null, { timeout: 15000 })
  else {
    await page.waitForFunction(() => window.said.length > 0, null, { timeout: 20000 }).catch(() => {})
    check(await page.evaluate(() => window.said.length > 0), `${name} does it, left alone`)
  }
  const from = await page.evaluate((n) => window.freeze(n), FROST)
  await page.waitForFunction((t) => world.tick >= t, from + 70, { timeout: 15000 })
  const tag = name.replace(/ /g, '-')
  await page.screenshot({ path: join(OUT, `${tag}.png`) })
  await page.waitForFunction((t) => world.tick >= t, from + FROST + 1, { timeout: 15000 })
  const held = await page.evaluate(([a, b]) => ({ n: window.said.filter((t) => t > a + 1 && t < b).length, dead: !!window.actor.dead }), [from, from + FROST])
  check(!held.dead, `${name} is still there`)
  check(held.n === 0, `${name} does nothing in the ice`, `did it ${held.n} times`)
  await page.waitForFunction((t) => window.said.some((s) => s >= t), from + FROST, { timeout: 15000 }).catch(() => {})
  const after = await page.evaluate((t) => window.said.some((s) => s >= t), from + FROST)
  check(after, `${name} does it once it has thawed`)
  await page.screenshot({ path: join(OUT, `${tag}-thawed.png`) })
}

await playAll(Object.fromEntries(Object.entries(HANDS).map(([name, how]) => [name, scene(how)])))
