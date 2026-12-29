// Three stages are swept clean for their own small cast. The floor's mission used to be left
// standing, and where it was to kill somebody, the broom had killed them: done on the first
// tick, STATION ALERT, every door open, and the squad that was to wait at one walked in.
import { describe, expect, it } from 'vitest'
import { spawnPlayer } from './player'
import { applyScenario } from './scenarios'
import { emptyInput } from './types'
import { createWorld, stationAlerted, tickWorld, type World } from './world'

const SEEDS = Array.from({ length: 24 }, (_, i) => i + 1).concat(20260722)

const staged = (name: string, seed: number): World => {
  const w = createWorld(seed, 1)
  spawnPlayer(w, 0, 2, 2)
  expect(applyScenario(w, name)).toBe(true)
  return w
}

describe.each(['npc-ai', 'npc-deliberate', 'npc-combat'])('%s', (name) => {
  it('has no alarm of its own on any seed', () => {
    const loud = SEEDS.filter((seed) => {
      const w = staged(name, seed)
      for (let t = 0; t < 10; t++) tickWorld(w, new Map([[0, emptyInput()]]))
      return stationAlerted(w)
    })
    expect(loud).toEqual([])
  })
})

it('npc-deliberate: the squad finds its door shut, and its lead waits there, on every seed', () => {
  const never = SEEDS.filter((seed) => {
    const w = staged('npc-deliberate', seed)
    const lead = w.entities.find((e) => e.ai?.squad?.role === 'lead')!
    for (let t = 0; t < 90; t++) {
      tickWorld(w, new Map([[0, emptyInput()]]))
      if (lead.ai!.goal === 'stack') return false
    }
    return true
  })
  expect(never).toEqual([])
})
