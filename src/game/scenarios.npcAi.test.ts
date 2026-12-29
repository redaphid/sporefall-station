// The npc-ai stage is a play in four parts, and e2e/ai-behaviors-session.mjs films it.
// The film is seldom played, and for a month the hunter found you behind the wall where
// it was meant to lose you. So the play is rehearsed here, every time.
import { describe, expect, it } from 'vitest'
import { createScriptedInput, scriptTicks, SCRIPTS } from '../input/scripted'
import { spawnPlayer } from './player'
import { applyScenario } from './scenarios'
import { createWorld, tickWorld } from './world'

const play = (seed: number) => {
  const w = createWorld(seed, 1)
  const you = spawnPlayer(w, 0, 2, 2)
  applyScenario(w, 'npc-ai')
  const cast = (behavior: string) => w.entities.find((e) => e.ai?.behavior === behavior)!
  const [hunter, warden, settler, scavenger] = ['hunter', 'patrol', 'skittish', 'scavenger'].map(cast)
  const saw = { legs: new Set<number | undefined>(), chased: false, swept: 0, found: false, told: false, came: false, fought: false }
  const input = createScriptedInput(SCRIPTS['npc-ai'])
  for (let t = scriptTicks(SCRIPTS['npc-ai']); t > 0; t--) {
    tickWorld(w, new Map([[0, input.sample()]]))
    saw.legs.add(warden.ai!.patrolIndex)
    const { goal, search } = hunter.ai!
    if (goal === 'battle' || goal === 'pursue') saw.chased = true
    if (goal === 'search' && search) saw.swept++
    saw.told ||= settler.ai!.alerted === you.id
    saw.came ||= warden.ai!.mode === 'aggro' && warden.ai!.targetId === you.id
    saw.fought ||= hunter.ai!.targetId === warden.id || warden.ai!.targetId === hunter.id
  }
  return { ...saw, legs: saw.legs.size, stash: scavenger.ai!.stash?.length ?? 0 }
}

describe.each([20260718, 1, 2, 5, 11])('the npc-ai stage on seed %i', (seed) => {
  const saw = play(seed)
  it('the hunter chases you, loses you, and sweeps where the trail went cold', () => {
    expect(saw.chased).toBe(true)
    expect(saw.swept).toBeGreaterThan(20)
  })
  it('the warden walks its beat until the settler has told it, and then it comes', () => {
    expect(saw.legs).toBeGreaterThan(1)
    expect(saw.told).toBe(true)
    expect(saw.came).toBe(true)
  })
  it('the scavenger tidies up', () => expect(saw.stash).toBeGreaterThan(1))
  it('hunter and warden leave each other be', () => expect(saw.fought).toBe(false))
})
