// "Burn it back before it blooms", said the objective, for as long as anyone was
// left to read it, and for some time after the thing had bloomed.

import { describe, expect, it } from 'vitest'
import { emptyInput } from '../game/types'
import { nextFloor } from '../game/systems/missions'
import { runTicks } from '../game/testkit'
import { HostSession } from './hostSession'
import { missionText } from './missionText'

/** Runs walked down to a floor whose job is a Spore Node. */
const containFloors = (): HostSession[] => {
  const found: HostSession[] = []
  for (let seed = 1; seed <= 40 && found.length < 3; seed++) {
    const s = new HostSession(seed, { sample: emptyInput })
    while (s.world.floor < 6) nextFloor(s.world)
    if (s.world.mission.template === 'contain') found.push(s)
  }
  return found
}

describe('the objective once the Spore Node has bloomed', () => {
  it('stops saying "before", on every floor that asks for one, and is still the job', () => {
    const floors = containFloors()
    expect(floors.length).toBeGreaterThan(1)
    for (const s of floors) {
      const w = s.world
      const asked = w.mission.description
      expect(asked).toMatch(/^Burn back the Spore Node in the .+ before it blooms$/)
      expect(s.renderView().missionText).toBe(asked)
      for (const e of w.entities) if (e.ai) e.ai.dormant = true
      w.mission.bloomTick = w.tick + 2
      runTicks(w, new Map(), 5)
      expect(w.mission.bloomed).toBe(true)
      expect(s.renderView().missionText).toBe(asked.replace(' before it blooms', '. It has bloomed'))
      expect(s.renderView().missionComplete).toBe(false)
      expect(w.mission.description, 'the save keeps its words').toBe(asked)
    }
  })

  it('leaves every other objective alone, even one that talks of blooming', () => {
    const say = 'Leave the lab before it blooms again'
    expect(missionText({ description: say })).toBe(say)
    expect(missionText({ description: say, bloomed: true })).toBe(say)
    expect(missionText({ description: '', bloomed: true })).toBe('')
  })
})
