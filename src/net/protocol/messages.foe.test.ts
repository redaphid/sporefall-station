// A friend's phone is told of every round in the air, and not who fired it. One
// bit it already had room for says the only part that matters: not one of us.

import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity } from '../../game/entity'
import { spawnPlayer } from '../../game/player'
import { populateWorld, spawnNpc } from '../../game/populate'
import { SnapFlags } from '../../game/snapshot'
import { setupFloor } from '../../game/systems/missions'
import { walledRoom, worldFromRows } from '../../game/testkit'
import { addEntity, createWorld, type World } from '../../game/world'
import { applyWireEntity, ARCHETYPES, decodeSnapshot, encodeSnapshot, toWireEntity, type WireEntity } from './messages'

const bytes = (entities: WireEntity[]): Uint8Array => encodeSnapshot({ tick: 9, epoch: 0, floor: 1, alarm: 0, lastInputSeq: 0, entities })
const seen = (w: World, e: Entity, before?: Entity): Entity => applyWireEntity(before, decodeSnapshot(bytes([toWireEntity(e, 9, w.byId)])).entities[0], 9)
const round = (w: World, ownerId: number, archetype = 'projectile'): Entity => {
  const e = makeEntity('projectile', archetype, 4, 4, 0.15)
  e.projectile = { ownerId, damage: 5, ttl: 30 }
  return addEntity(w, e)
}
const room = () => {
  const w = worldFromRows(walledRoom(12, 8), { seed: 1 })
  return { w, p: spawnPlayer(w, 0, 3, 3), foe: spawnNpc(w, 'drowner', 8, 4) }
}

describe('whose round it is, on a friend\'s phone', () => {
  it('says so of every round and everything thrown, and of nothing else on five floors', () => {
    const { w, p, foe } = room()
    for (const a of ['projectile', 'grenade']) {
      expect(seen(w, round(w, foe.id, a)).foeShown, a).toBe(true)
      expect(seen(w, round(w, p.id, a)).foeShown, a).toBeUndefined()
    }
    for (const [seed, floor] of [[1, 1], [2, 2], [3, 3], [7, 5], [424242, 1]]) {
      const s = createWorld(seed, floor)
      populateWorld(s)
      setupFloor(s)
      for (const e of s.entities) expect(seen(s, e).foeShown, `${seed}: ${e.archetype}`).toBeUndefined()
    }
  })

  it('costs nothing, and moves nothing else in the packet', () => {
    const { w, p, foe } = room()
    const shots = [round(w, p.id), round(w, foe.id), round(w, foe.id)]
    const [told, mute] = [shots.map((e) => toWireEntity(e, 9, w.byId)), shots.map((e) => toWireEntity(e, 9))].map(bytes)
    expect(told.length).toBe(mute.length)
    // Two rounds, two bytes changed, one bit in each.
    const changed = [...told].map((b, i) => b ^ mute[i]).filter((d) => d !== 0)
    expect(changed).toEqual([SnapFlags.DoorLocked, SnapFlags.DoorLocked])
  })

  it('an older host says nothing, and every round looks as it always has', () => {
    const { w, foe } = room()
    const old = decodeSnapshot(bytes([toWireEntity(round(w, foe.id), 9)])).entities[0]
    expect(applyWireEntity(undefined, old, 9).foeShown).toBeUndefined()
  })

  it('an older phone reads the bit on doors, creatures and furnishings only', () => {
    const { w, foe } = room()
    const [told, mute] = [w.byId, undefined].map((byId) => applyWireEntity(undefined, toWireEntity(round(w, foe.id), 9, byId), 9))
    delete told.foeShown
    expect({ ...told, id: 0 }).toEqual({ ...mute, id: 0 })
  })

  it('ADVERSARIAL: an id handed from their round to one of ours forgets it', () => {
    const { w, p, foe } = room()
    const theirs = seen(w, round(w, foe.id))
    expect(seen(w, round(w, p.id), theirs).foeShown).toBeUndefined()
  })

  it('ADVERSARIAL: a flag on anything that does not fly is not believed', () => {
    for (const archetype of ARCHETYPES) {
      const e = applyWireEntity(undefined, { id: 1, archetype, x: 3, y: 3, facing: 0, hpPct: 1, flags: 0xff }, 9)
      expect(e.foeShown === true, archetype).toBe(e.kind === 'projectile')
    }
  })
})
