import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity } from '../entity'
import { spawnPlayer } from '../player'
import { deserializeWorld, serializeWorld } from '../serialize'
import { expectWorldEqual, runTicks, worldFromScene } from '../testkit'
import type { InputCmd } from '../types'
import { addEntity, type World } from '../world'
import { applyDamage } from './combat'
import { nearestInteractable, pickTicks } from './interaction'
import { spawnObject } from './objects'

// Somebody on Deck Nine dragged their bunk to the door before they lay down in it.
// It did not keep anything out. For a while it kept everybody in: whoever shoved it
// up against the lock was eased back a hand's breadth too far to work it.

const lockedDoor = (w: World, tx: number, ty: number, lockLevel: number): Entity => {
  const e = addEntity(w, makeEntity('door', 'door', tx + 0.5, ty + 0.5, 0.5))
  e.door = { open: false, locked: true, lockLevel }
  e.interact = { verb: 'open', range: 1.3 }
  return e
}

/** Which way the corridor runs, from whoever is in it to the door at its end. */
const WAYS = { east: [1, 0], west: [-1, 0], south: [0, 1], north: [0, -1] } as const
type Way = keyof typeof WAYS

const LONG = 11
const turn = (way: Way, rows: string[]): string[] => {
  if (way === 'east') return rows
  if (way === 'west') return rows.map((r) => [...r].reverse().join(''))
  const down = Array.from({ length: LONG }, (_, y) => rows.map((r) => r[y]).join(''))
  return way === 'south' ? down : down.reverse()
}

/** A corridor one tile wide: you, a piece of furniture, a locked door, a room. */
const corridor = (way: Way, thing: string, lockLevel: number): { w: World; p: Entity; door: Entity; prop: Entity } => {
  let p!: Entity, door!: Entity, prop!: Entity
  const w = worldFromScene(
    turn(way, ['###########', '#@Y.B..D..#', '###########']),
    {
      Y: (w, x, y) => (p = spawnPlayer(w, 0, x + 0.5, y + 0.5)),
      B: (w, x, y) => (prop = spawnObject(w, thing, x, y)),
      D: (w, x, y) => (door = lockedDoor(w, x, y, lockLevel)),
    },
    { hostile: false },
  )
  return { w, p, door, prop }
}

const held = (cmd: Partial<InputCmd>): Map<number, Partial<InputCmd>> => new Map([[0, cmd]])
const lean = (way: Way): Partial<InputCmd> => ({ moveX: WAYS[way][0], moveY: WAYS[way][1] })
const apart = (a: Entity, b: Entity): number => Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y)

/** Shove the furniture down the corridor until it will go no further, let go of the
 * stick, stand easy for a second, and press Use: what a thumb does. */
const shoveAndPick = (s: ReturnType<typeof corridor>, way: Way): void => {
  runTicks(s.w, held(lean(way)), 90)
  runTicks(s.w, held({}), 30)
  expect(apart(s.prop, s.door), 'it should be hard against the door').toBeLessThan(1)
  runTicks(s.w, held({ interact: true }), 1)
  expect(s.p.playerCtl!.channel?.targetId, 'the pick should have begun').toBe(s.door.id)
}

describe('a lock with something shoved up against its door', () => {
  for (const way of Object.keys(WAYS) as Way[])
    for (const lockLevel of [1, 2, 3])
      it(`picks over a bunk, heading ${way}, lock ${lockLevel}, in the usual time`, () => {
        const s = corridor(way, 'bunk', lockLevel)
        shoveAndPick(s, way)
        runTicks(s.w, held({}), pickTicks(lockLevel) - 1)
        expect(s.door.door!.open).toBe(false)
        runTicks(s.w, held({}), 1)
        expect(s.door.door).toMatchObject({ open: true, locked: false })
      })

  for (const thing of ['crate', 'desk', 'shelf', 'cabinet', 'bench', 'barrel', 'barricade', 'toilet', 'tv'])
    it(`picks over a ${thing}`, () => {
      const s = corridor('east', thing, 2)
      shoveAndPick(s, 'east')
      runTicks(s.w, held({}), pickTicks(2))
      expect(s.door.door!.open).toBe(true)
      expect(s.prop.dead, 'nobody had to break it').toBeFalsy()
    })

  it('says nothing about being interrupted, because nobody was', () => {
    const s = corridor('south', 'bunk', 3)
    shoveAndPick(s, 'south')
    for (let t = 0; t < pickTicks(3); t++) {
      runTicks(s.w, held({}), 1)
      expect(s.w.events.filter((e) => e.type === 'pickCancel')).toEqual([])
    }
  })

  it('and then the way through is open: the bunk goes ahead of you', () => {
    const s = corridor('east', 'bunk', 1)
    shoveAndPick(s, 'east')
    runTicks(s.w, held({}), pickTicks(1))
    runTicks(s.w, held(lean('east')), 60)
    expect(s.p.pos.x).toBeGreaterThan(s.door.pos.x)
  })

  it('works from every spot in the corridor from which the pick can begin at all', () => {
    let began = 0
    for (let back = 0; back <= 60; back++) {
      const s = corridor('east', 'bunk', 1)
      runTicks(s.w, held(lean('east')), 90)
      s.p.pos.x = s.p.prevPos.x = s.p.pos.x - back * 0.01
      runTicks(s.w, held({ interact: true }), 1)
      if (!s.p.playerCtl!.channel) continue
      began++
      runTicks(s.w, held({}), pickTicks(1))
      expect(s.door.door!.open, `${back} hundredths back`).toBe(true)
    }
    expect(began).toBeGreaterThan(5)
  })

  it('works in a room as well, wherever along the wall the bunk ended up', () => {
    let leaning = 0
    for (let off = -0.6; off <= 0.6; off += 0.1) {
      let door!: Entity
      const w = worldFromScene(
        ['#########', '#.......#', '####D####', '#@......#', '#.......#', '#.......#', '#########'],
        { D: (w, x, y) => (door = lockedDoor(w, x, y, 1)) },
        { hostile: false },
      )
      const prop = spawnObject(w, 'bunk', 4 + off, 2.9)
      const p = spawnPlayer(w, 0, 4.5 + off, 4.6)
      runTicks(w, held({ moveY: -1 }), 40)
      runTicks(w, held({}), 30)
      if (apart(prop, door) > 1 || apart(p, door) <= 1.3) continue // it slid off aside, or you did
      leaning++
      runTicks(w, held({ interact: true }), 1)
      runTicks(w, held({}), pickTicks(1))
      expect(door.door!.open, `bunk ${off.toFixed(1)} along`).toBe(true)
    }
    expect(leaning).toBeGreaterThan(3)
  })
})

describe('what still ends a pick', () => {
  const begun = (): ReturnType<typeof corridor> => {
    const s = corridor('east', 'bunk', 2)
    shoveAndPick(s, 'east')
    runTicks(s.w, held({}), 20) // eased back as far as it goes
    return s
  }

  it('walking off', () => {
    const s = begun()
    runTicks(s.w, held(lean('west')), 1)
    expect(s.p.playerCtl!.channel).toBeUndefined()
    expect(s.w.events).toContainEqual({ type: 'pickCancel', entityId: s.door.id, byId: s.p.id, reason: 'moved' })
  })

  it('being hit', () => {
    const s = begun()
    applyDamage(s.w, s.p, 5, s.p.pos.x - 1, s.p.pos.y, 0, 999)
    expect(s.p.playerCtl!.channel).toBeUndefined()
  })

  it('being carried off a little at a time, past where any furniture could have put you', () => {
    const s = begun()
    let far = 0
    for (let t = 0; t < 40 && s.p.playerCtl!.channel; t++) {
      s.p.pos.x -= 0.02
      far = apart(s.p, s.door)
      runTicks(s.w, held({}), 1)
    }
    expect(s.p.playerCtl!.channel).toBeUndefined()
    expect(far).toBeLessThan(1.85)
  })

})

describe('the longer reach is only for leaning over something jammed there', () => {
  /** You 1.6 from the door, at ease, with whatever `lay` puts in the corridor. */
  const reach = (lay: (w: World, door: Entity) => void, shut = true): Entity | null => {
    const s = corridor('east', 'bunk', 1)
    s.w.entities.splice(s.w.entities.indexOf(s.prop), 1)
    s.w.byId.delete(s.prop.id)
    if (!shut) s.door.door = { ...s.door.door!, open: true, locked: false }
    s.p.pos.x = s.p.prevPos.x = s.door.pos.x - 1.6
    lay(s.w, s.door)
    return nearestInteractable(s.w.entities, s.p)
  }
  const at = (w: World, door: Entity, back: number, thing = 'bunk'): Entity => {
    const e = spawnObject(w, thing, 0, 0)
    e.pos = { x: door.pos.x - back, y: door.pos.y }
    e.prevPos = { ...e.pos }
    return e
  }

  it('reaches over a bunk hard against the door', () => {
    expect(reach((w, door) => at(w, door, 0.9))?.archetype).toBe('door')
  })
  it('not across bare floor', () => {
    expect(reach(() => {})).toBeNull()
  })
  it('not over one that has been smashed', () => {
    expect(reach((w, door) => (at(w, door, 0.9).dead = true))).toBeNull()
  })
  it('not over one behind you', () => {
    expect(reach((w, door) => at(w, door, 2.3))).toBeNull()
  })
  it('not over one there is still room to shove', () => {
    expect(reach((w, door) => at(w, door, 1.15))).toBeNull()
  })
  it('not over a creature or a friend, who will move', () => {
    expect(reach((w, door) => (at(w, door, 0.9).kind = 'npc'))).toBeNull()
  })
  it('not to a door that already stands open', () => {
    expect(reach((w, door) => at(w, door, 0.9), false)).toBeNull()
  })
  it('and a machine you can touch still answers before the door behind it', () => {
    expect(reach((w, door) => at(w, door, 0.9, 'vending'))?.archetype).toBe('vending')
  })
  it('until it is empty: then the door does', () => {
    expect(reach((w, door) => (at(w, door, 0.9, 'vending').used = true))?.archetype).toBe('door')
  })
})

it('a run saved with the pick half done, over the bunk, opens on the same tick', () => {
  const s = corridor('north', 'bunk', 3)
  shoveAndPick(s, 'north')
  runTicks(s.w, held({}), 60)
  const later = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(s.w))))
  runTicks(s.w, held({}), 90)
  runTicks(later, held({}), 90)
  expectWorldEqual(later, s.w)
  expect(s.door.door!.open).toBe(true)
})
