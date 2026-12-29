import { describe, expect, it } from 'vitest'
import type { Entity } from '../entity'
import { spawnPlayer } from '../player'
import { populateWorld, spawnNpc } from '../populate'
import { runTicks, walledRoom, worldFromRows } from '../testkit'
import { createWorld, type World } from '../world'
import { detonate, meleeAttack, spawnProjectile } from './combat'
import { setupFloor } from './missions'
import { spawnObject } from './objects'

// Warden Halloran and Brother Moss had not spoken since the business with the airlock.
// Station planning gave them one room, and an egg to look after.

const EAST = 0

/** Halloran at 4, the node at 5, somebody at 6: all on one line, all in reach. */
const room = (template: World['mission']['template'] = 'contain') => {
  const w = worldFromRows(walledRoom(20, 9), { floor: 5 })
  const crew = spawnPlayer(w, 0, 17.5, 4.5)
  const node = spawnObject(w, 'sporeNode', 5, 4)
  w.mission = { template, targetEntityId: node.id, complete: false, exitUnlocked: false, description: 'Burn it back' }
  const halloran = spawnNpc(w, 'warden', 4.5, 4.5)
  const moss = spawnNpc(w, 'acolyte', 6.1, 4.5)
  halloran.facing = EAST
  halloran.ai!.targetId = moss.id
  return { w, crew, node, halloran, moss }
}
const hurtBy = (e: Entity, blow: () => void): number => {
  const had = e.health!.hp
  blow()
  return had - e.health!.hp
}
/** Fired by `from` along its facing; the round has all the time it needs. */
const shot = (w: World, from: Entity): void => {
  spawnProjectile(w, from, 10, 12, 6)
  for (const e of w.entities) if (e.ai) e.ai.thinkAt = Infinity // nobody changes their mind meanwhile
  runTicks(w, new Map(), 12)
}

describe('a blow meant for another creature leaves the goal\'s node be', () => {
  it('a swing goes past it and lands where it was meant', () => {
    const { w, node, halloran, moss } = room()
    let hit: Entity | null = null
    expect(hurtBy(node, () => { hit = meleeAttack(w, halloran, 12, 1.5, 3) })).toBe(0)
    expect(hit).toBe(moss)
    expect(moss.health!.hp).toBeLessThan(moss.health!.max)
  })

  it('a shot stops there, and does it no harm', () => {
    const { w, node, halloran, moss } = room()
    const had = moss.health!.hp
    expect(hurtBy(node, () => shot(w, halloran))).toBe(0)
    expect(moss.health!.hp).toBe(had)
    expect(w.entities.filter((e) => e.kind === 'projectile')).toEqual([])
  })

  it('a blast takes everybody round it, and leaves it standing', () => {
    const { w, node, halloran, moss } = room()
    const had = moss.health!.hp
    expect(hurtBy(node, () => detonate(w, 5.5, 4.5, 2, 10, halloran.id))).toBe(0)
    expect(moss.health!.hp).toBeLessThan(had)
  })
})

describe('what the crew has a hand in still hurts it', () => {
  it('their own swing, shot and blast', () => {
    for (const blow of [
      (w: World, c: Entity) => meleeAttack(w, c, 12, 1.5, 3),
      (w: World, c: Entity) => shot(w, c),
      (w: World, c: Entity) => detonate(w, 5.5, 4.5, 2, 10, c.id),
    ]) {
      const { w, crew, node, halloran } = room()
      halloran.dead = true
      crew.pos.x = crew.prevPos.x = 4.5
      crew.facing = EAST
      expect(hurtBy(node, () => blow(w, crew))).toBeGreaterThan(0)
    }
  })

  it('a swing, a shot and a blast that are meant for them: "Over here, Halloran!"', () => {
    for (const blow of [
      (w: World, h: Entity) => meleeAttack(w, h, 12, 1.5, 3),
      (w: World, h: Entity) => shot(w, h),
      (w: World, h: Entity) => detonate(w, 5.5, 4.5, 2, 10, h.id),
    ]) {
      const { w, crew, node, halloran } = room()
      halloran.ai!.targetId = crew.id
      expect(hurtBy(node, () => blow(w, halloran))).toBeGreaterThan(0)
    }
  })

  it('one meant for nobody, for a thing on the floor, or for somebody long gone', () => {
    for (const whom of ['nobody', 'a thing', 'gone'] as const) {
      const { w, node, halloran } = room()
      halloran.ai!.targetId = whom === 'nobody' ? undefined : whom === 'gone' ? 9999 : spawnObject(w, 'crate', 8, 2).id
      expect(hurtBy(node, () => void meleeAttack(w, halloran, 12, 1.5, 3)), whom).toBeGreaterThan(0)
    }
  })

  it('a round whose shooter has gone, and a barrel nobody owns', () => {
    const { w, node } = room()
    expect(hurtBy(node, () => detonate(w, 5.5, 4.5, 2, 10, 9999))).toBeGreaterThan(0)
  })
})

describe('only the goal, and only that goal', () => {
  it('a crate, a node that seals a hatch, and everybody\'s furniture take it as ever', () => {
    for (const what of ['crate', 'sporeNode'] as const) {
      const { w, node, halloran } = room()
      node.pos.x = node.prevPos.x = 14.5
      const other = spawnObject(w, what, 5, 4)
      expect(hurtBy(other, () => void meleeAttack(w, halloran, 30, 1.5, 3)), what).toBeGreaterThan(0)
    }
  })

  it('an Alpha who is the goal has to look after himself', () => {
    const { w, halloran, moss } = room('assassinate')
    w.mission.targetEntityId = moss.id
    moss.pos.x = moss.prevPos.x = 5.2
    expect(hurtBy(moss, () => void meleeAttack(w, halloran, 12, 1.5, 3))).toBeGreaterThan(0)
  })
})

describe('on the floors where they used to win it for you', () => {
  it('nobody comes, they fight, and the node is as it was', () => {
    for (const [seed, floor] of [[11, 7], [17, 8], [45, 6]]) {
      const w = createWorld(seed, floor)
      populateWorld(w)
      setupFloor(w)
      spawnPlayer(w, 0, w.level.spawn.x, w.level.spawn.y)
      const node = w.byId.get(w.mission.targetEntityId!)!
      const label = `seed ${seed} floor ${floor}`
      let blood = 0
      for (let t = 0; t < 180; t++) {
        runTicks(w, new Map(), 1)
        blood += w.events.filter((e) => e.type === 'hit' && Math.hypot(e.x - node.pos.x, e.y - node.pos.y) < 3).length
      }
      expect(blood, `${label}: they do fight`).toBeGreaterThan(0)
      expect(node.health!.hp, label).toBe(node.health!.max)
      expect(w.mission.complete, label).toBe(false)
    }
  })
})
