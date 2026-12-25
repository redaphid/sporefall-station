// The quartermaster's rule for shelving: hard against the wall, on every phone.
// A locker that has crept out half a foot is a locker somebody looked behind.

import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity } from '../../game/entity'
import { populateWorld, spawnNpc } from '../../game/populate'
import { spawnPlayer } from '../../game/player'
import { SnapFlags } from '../../game/snapshot'
import { setupFloor } from '../../game/systems/missions'
import { walledRoom, worldFromRows } from '../../game/testkit'
import { createWorld, type World } from '../../game/world'
import { applyWireEntity, decodeSnapshot, encodeSnapshot, toWireEntity, type WireEntity } from './messages'

const station = (seed: number, floor = 1): World => {
  const w = createWorld(seed, floor)
  populateWorld(w)
  setupFloor(w)
  return w
}

const bytes = (entities: WireEntity[]): Uint8Array => encodeSnapshot({ tick: 9, epoch: 0, floor: 1, alarm: 0, lastInputSeq: 0, entities })
/** `e` as a friend's phone has it, on top of whatever that phone had before. */
const seen = (e: Entity, before?: Entity): Entity => applyWireEntity(before, decodeSnapshot(bytes([toWireEntity(e, 9)])).entities[0], 9)

describe('furniture against the wall, on a friend\'s phone', () => {
  it('every piece on five floors stands where the host has it, and nothing else is moved', () => {
    let mounted = 0
    for (const [seed, floor] of [[1, 1], [2, 2], [3, 3], [7, 5], [424242, 1]]) {
      for (const e of station(seed, floor).entities) {
        expect(seen(e).mount, `${seed}: ${e.archetype} ${e.id}`).toBe(e.mount)
        if (e.mount) mounted++
      }
    }
    expect(mounted).toBeGreaterThan(200)
  })

  it('costs nothing', () => {
    const w = station(1)
    const crew = w.entities.slice(0, 60).map((e) => toWireEntity(e, 9))
    expect(crew.some((e) => e.flags & SnapFlags.DoorOpen)).toBe(true)
    expect(bytes(crew).length).toBe(bytes(crew.map((e) => ({ ...e, flags: 0 }))).length)
  })

  it('ADVERSARIAL: an open door, a creature winding up and a player on the floor are not furniture', () => {
    const w = worldFromRows(walledRoom(12, 8), { seed: 1 })
    const p = spawnPlayer(w, 0, 3, 3)
    p.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    const brute = spawnNpc(w, 'brute', 6, 3)
    for (const phase of ['windup', 'active', 'recover'] as const) {
      brute.ai!.attack = { phase, since: 0, until: 20 }
      expect(seen(brute).mount).toBeUndefined()
    }
    for (const e of [p, ...station(1).entities.filter((d) => d.door)]) {
      if (e.door) e.door.open = true
      expect(seen(e).mount, e.archetype).toBeUndefined()
    }
  })

  it('ADVERSARIAL: an id handed to a loose crate forgets the wall', () => {
    const locker = makeEntity('interactable', 'locker', 1.5, 3.5)
    locker.mount = 'wall'
    const loose = makeEntity('interactable', 'locker', 5.5, 3.5)
    expect(seen(locker).mount).toBe('wall')
    expect(seen(loose, seen(locker))).not.toHaveProperty('mount')
  })
})
