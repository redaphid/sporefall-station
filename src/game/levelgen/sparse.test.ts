// An opening floor is a district with a job in it. Now and then the dice dealt an
// empty one: no buildings, "Reach the Launch Bay", and a long walk over the reeds.
// Every seed named here is a floor somebody could have landed on.

import { describe, expect, it } from 'vitest'
import { populateWorld } from '../populate'
import { setupFloor } from '../systems/missions'
import { createWorld } from '../world'
import { generateLevel } from './generate'
import { levelChecksum } from './level'

/** [seed, floor, buildings it used to have] */
const NEARLY_EMPTY: [number, number, number][] = [
  [2572, 2, 0], // moorings, five lots a side, and not one wide enough to build on
  [2730, 2, 0], // the same in the culture beds
  [1557, 2, 1], // one house, one hatch, and no Spore Node anywhere to clear it
  [2724, 1, 1],
  [3768, 1, 0], // six lots wide enough, and every roll against them
  [4352, 1, 0],
  [195, 2, 2],
  [366, 1, 2],
  [2204, 2, 2],
]

describe('an opening floor always has somewhere to go', () => {
  it.each(NEARLY_EMPTY)('seed %i floor %i had %i buildings: now it has a few, and a job to do', (seed, floor) => {
    const w = createWorld(seed, floor)
    expect(w.level.buildings.length).toBeGreaterThanOrEqual(3)
    populateWorld(w)
    setupFloor(w)
    expect(w.mission).toMatchObject({ complete: false, exitUnlocked: false })
    expect(w.mission.template).not.toBe('reach')
    // Whatever seals the gate, its key is somewhere on the floor.
    for (const { door } of w.entities) {
      if (door?.overgrown) expect(w.byId.get(door.nodeId!)?.archetype).toBe('sporeNode')
      if (door?.sealKind === 'keycard') expect(w.entities.some((e) => e.pickup?.itemId === door.keyId)).toBe(true)
      if (door?.sealKind === 'power') expect(w.entities.some((e) => e.archetype === 'generator' && e.wing === door.wing)).toBe(true)
    }
  })

  it('no floor of a thousand runs is left with fewer than three buildings', () => {
    for (let seed = 1; seed <= 1000; seed++) {
      for (const floor of [1, 2]) expect(generateLevel(seed, floor).buildings.length, `seed ${seed} floor ${floor}`).toBeGreaterThanOrEqual(3)
    }
  }, 60_000)

  it('is built the same every time', () => {
    for (const [seed, floor] of NEARLY_EMPTY) expect(levelChecksum(generateLevel(seed, floor))).toBe(levelChecksum(generateLevel(seed, floor)))
  })

  it('every floor that had enough already is the floor it always was', () => {
    const empties = new Set(NEARLY_EMPTY.map(([seed, floor]) => `${seed}:${floor}`))
    let digest = 0
    for (let seed = 1; seed <= 400; seed++) {
      for (const floor of [1, 2]) if (!empties.has(`${seed}:${floor}`)) digest = (Math.imul(digest, 31) + levelChecksum(generateLevel(seed, floor))) >>> 0
    }
    expect(digest).toBe(3665858752) // pinned on main, before the change
  }, 60_000)
})
