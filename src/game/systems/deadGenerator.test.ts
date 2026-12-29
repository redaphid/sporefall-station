// A power hatch and the generator that feeds it, usually a room apart and now and
// then a step apart. Both of these stopped a run cold: the spent machine that kept
// answering for the door beside it, and the one somebody shot before anybody
// thought to ask it nicely.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../entity'
import { spawnPlayer } from '../player'
import { populateWorld, spawnNpc } from '../populate'
import { deserializeWorld, serializeWorld } from '../serialize'
import { emptyInput, type InputCmd } from '../types'
import { createWorld, tickWorld, type World } from '../world'
import { applyDamage } from './combat'
import { nearestInteractable } from './interaction'
import { setupFloor } from './missions'
import { spawnObject } from './objects'

/** A floor with nobody left on it but its target. */
const floor = (seed: number, n: number): World => {
  const w = createWorld(seed, n)
  populateWorld(w)
  setupFloor(w)
  w.hostile = false
  for (const e of w.entities) if (e.ai && e.id !== w.mission.targetEntityId) e.dead = true
  tickWorld(w, new Map())
  return w
}

const put = (e: Entity, x: number, y: number): void => {
  Object.assign(e.pos, { x, y })
  Object.assign(e.prevPos, { x, y })
}

const run = (w: World, ticks: number, cmd: Partial<InputCmd> = {}): World['events'] => {
  const seen: World['events'] = []
  for (let i = 0; i < ticks; i++) {
    tickWorld(w, new Map([[0, { ...emptyInput(), ...cmd }]]))
    seen.push(...w.events)
  }
  return seen
}

const press = (w: World): World['events'] => run(w, 1, { interact: true })

const the = (w: World, what: (e: Entity) => unknown): Entity => w.entities.find((e) => what(e) && !e.dead)!
const machineOf = (w: World): Entity => the(w, (e) => e.archetype === 'generator')
const hatchOf = (w: World): Entity => the(w, (e) => e.door?.sealKind === 'power')

describe('a spent machine lets the door answer', () => {
  /** Seed 501, floor 2: the generator is one step from the hatch it feeds, in a
   * passage one tile wide. */
  const tallyHall = (): { w: World; p: Entity; machine: Entity; hatch: Entity } => {
    const w = floor(501, 2)
    const p = spawnPlayer(w, 0, 56.65, 59.5)
    const machine = machineOf(w)
    const hatch = hatchOf(w)
    put(machine, 55.9, 59.6)
    return { w, p, machine, hatch }
  }

  it('cut the power, press again, and the hatch opens', () => {
    const { w, p, machine, hatch } = tallyHall()
    expect(nearestInteractable(w.entities, p)).toBe(machine) // nearer than the hatch, and it stays so
    press(w)
    expect(machine.used).toBe(true)
    run(w, 1)
    expect(hatch.door).toMatchObject({ locked: false, open: false })
    expect(nearestInteractable(w.entities, p)).toBe(hatch)
    press(w)
    expect(hatch.door!.open).toBe(true)
  })

  it('and shuts again, for whoever wants it shut', () => {
    const { w, hatch } = tallyHall()
    press(w)
    run(w, 1)
    press(w)
    press(w)
    expect(hatch.door!.open).toBe(false)
  })

  it('a machine with something left in it still answers first when it is nearer', () => {
    const { w, p, machine, hatch } = tallyHall()
    expect(nearestInteractable([hatch, machine], p)).toBe(machine)
    expect(nearestInteractable([machine, hatch], p)).toBe(machine)
    put(p, 57 - p.radius, 59.5)
    put(machine, 55.4, 59.5)
    expect(nearestInteractable(w.entities, p)).toBe(hatch)
  })

  it('whatever the order, however many are spent, and out of reach stays out of reach', () => {
    const { w, p, machine, hatch } = tallyHall()
    const bin = spawnObject(w, 'vending', 56, 59)
    machine.used = bin.used = true
    for (const order of [[machine, bin, hatch], [hatch, bin, machine], [bin, hatch, machine]]) {
      expect(nearestInteractable(order, p)).toBe(hatch)
    }
    // Nothing better about: the nearest spent one, so its card can say it is empty.
    expect(nearestInteractable([machine, bin], p)).toBe(bin)
    expect(nearestInteractable([bin, machine], p)).toBe(bin)
    put(p, 53, 59.5)
    expect(nearestInteractable([machine, bin, hatch], p)).toBeNull()
  })
})

describe('a doorway lets what is beyond it answer', () => {
  /** Seed 2585, floor 2, and a generator in its lobby one tile long, a door at either
   * end, so whoever comes for it does so from the threshold. That is where it used to
   * stand. None is put there any more, but a kept run may still have it. */
  const lobby = (): { w: World; p: Entity; machine: Entity; door: Entity; hatch: Entity } => {
    const w = floor(2585, 2)
    const door = the(w, (e) => e.door && Math.floor(e.pos.x) === 8 && Math.floor(e.pos.y) === 60)
    door.door!.open = true
    door.door!.locked = false
    const machine = machineOf(w)
    put(machine, 8.5, 59.5)
    return { w, p: spawnPlayer(w, 0, 8.65, 60.15), machine, door, hatch: hatchOf(w) }
  }

  it('Use reaches the generator over the threshold', () => {
    const { w, p, machine, door, hatch } = lobby()
    const far = (e: Entity): number => Math.hypot(e.pos.x - p.pos.x, e.pos.y - p.pos.y)
    expect(far(door)).toBeLessThan(far(machine))
    expect(press(w).some((e) => e.type === 'doorBlocked')).toBe(false)
    expect(machine.used).toBe(true)
    run(w, 1)
    expect(hatch.door!.locked).toBe(false)
  })

  it('with nothing beyond it, the door still says somebody is in the way', () => {
    const { w, p, machine, door } = lobby()
    machine.dead = true
    for (const e of w.entities) if (e.door && e !== door) delete e.interact
    expect(nearestInteractable(w.entities, p)).toBe(door)
    expect(press(w).filter((e) => e.type === 'doorBlocked')).toEqual([{ type: 'doorBlocked', entityId: door.id, byId: p.id }])
    expect(door.door!.open).toBe(true)
  })

  it('step off the threshold and the door is a door again', () => {
    const { w, p, machine, door } = lobby()
    machine.used = true
    put(p, 8.5, 61.5)
    expect(nearestInteractable(w.entities, p)).toBe(door)
    press(w)
    expect(door.door!.open).toBe(false)
  })

  it('ADVERSARIAL: in a doorway beside a spent machine, whichever is nearer names itself, and a shut door is never passed over', () => {
    const { p, machine, door } = lobby()
    machine.used = true
    expect(nearestInteractable([machine, door], p)).toBe(door)
    expect(nearestInteractable([door, machine], p)).toBe(door)
    door.door!.open = false
    machine.used = false
    expect(nearestInteractable([machine, door], p)).toBe(door)
  })
})

describe('a generator that blows up takes the power with it', () => {
  const yard = (): { w: World; machine: Entity; hatch: Entity; p: Entity } => {
    const w = floor(501, 2)
    const p = spawnPlayer(w, 0, w.level.spawn.x, w.level.spawn.y)
    return { w, p, machine: machineOf(w), hatch: hatchOf(w) }
  }
  const blowUp = (w: World, e: Entity, byId: number): void => {
    applyDamage(w, e, 999, 0, 0, 0, byId)
  }

  it('the hatch lets go, the alarm rises and the sleepers wake, as if it were hacked', () => {
    const { w, p, machine, hatch } = yard()
    const sleeper = spawnNpc(w, 'robot', p.pos.x + 8, p.pos.y)
    sleeper.status!.sleep = 300
    const alarm = w.alarm
    w.events.length = 0
    blowUp(w, machine, p.id)
    expect(machine.dead).toBe(true)
    expect(w.powerCut).toEqual({ [machine.wing!]: true })
    expect(w.alarm).toBe(alarm + 1)
    expect(sleeper.status!.sleep).toBe(0)
    expect(w.events.filter((e) => e.type === 'powerCut')).toEqual([{ type: 'powerCut', wing: machine.wing, byId: p.id }])
    expect(run(w, 2).filter((e) => e.type === 'sealOpen')).toEqual([{ type: 'sealOpen', entityId: hatch.id, via: 'power' }])
    expect(hatch.door!.locked).toBe(false)
  })

  it('it does not matter who did it: a stray shot, a fire, the thing in the next room', () => {
    for (const byId of [0, -1, 99999]) {
      const { w, machine, hatch } = yard()
      blowUp(w, machine, byId)
      run(w, 2)
      expect(hatch.door!.locked).toBe(false)
    }
  })

  it('one already hacked is not paid for twice', () => {
    const { w, p, machine } = yard()
    put(p, machine.pos.x, machine.pos.y - 1)
    press(w)
    expect(machine.used).toBe(true)
    const alarm = w.alarm
    w.events.length = 0
    blowUp(w, machine, p.id)
    expect(w.events.some((e) => e.type === 'powerCut')).toBe(false)
    expect(w.alarm).toBe(alarm)
  })

  it('one wired to nothing cuts nothing', () => {
    const { w, p } = yard()
    const spare = spawnObject(w, 'generator', 30, 30)
    const alarm = w.alarm
    blowUp(w, spare, p.id)
    expect(spare.dead).toBe(true)
    expect(w.powerCut).toEqual({})
    expect(w.alarm).toBe(alarm)
  })

  it('only its own wing goes dark', () => {
    const { w, p, hatch } = yard()
    const other = spawnObject(w, 'generator', 30, 30)
    other.wing = 'somewhere-else'
    blowUp(w, other, p.id)
    run(w, 5)
    expect(w.powerCut).toEqual({ 'somewhere-else': true })
    expect(hatch.door!.locked).toBe(true)
  })

  it('a generator caught in another blast counts too, and the save remembers', () => {
    const { w, p, machine, hatch } = yard()
    machine.health!.hp = 1
    const barrel = spawnObject(w, 'barrel', Math.floor(machine.pos.x), Math.floor(machine.pos.y) - 1)
    blowUp(w, barrel, p.id)
    expect(machine.dead).toBe(true)
    const again = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
    run(again, 2)
    expect(again.byId.get(hatch.id)!.door!.locked).toBe(false)
  })
})
