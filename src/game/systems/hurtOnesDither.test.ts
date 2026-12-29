// A badly hurt one runs from the player, is round the corner, and there it turns: back
// to the corner, sees the player, runs, turns. Every six or seven ticks, for as long as
// it lives. From the player's side it shivers in the doorway.
//
// Real floors, real squads. The player stands next to one, everybody near is brought down
// to a sixth of their health, and the player walks a small square for ten seconds.
import { describe, expect, it } from 'vitest'
import type { Entity } from '../entity'
import { spawnPlayer } from '../player'
import { populateWorld } from '../populate'
import { SIM_RATE, emptyInput } from '../types'
import { createWorld, tickWorld, type World } from '../world'

const TEN_SECONDS = 10 * SIM_RATE
/** Two seconds a leg of the walk. */
const WALK = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const
const LEG = 40

/** What the end of a mission does to those who hunt (missions.raiseStationAlert). */
const alarmed = (w: World, me: Entity): void => {
  Object.assign(w.mission, { bossAggroTriggered: true, alertTick: w.tick, alertFocusId: me.id, alertMark: { ...me.pos } })
}

/** How often each hurt one went from running to something else, or back, in ten seconds. */
const turns = (floor: number, seed: number, alert: boolean): string[] => {
  const w = createWorld(seed, floor)
  spawnPlayer(w, 0, 2, 2)
  populateWorld(w)
  const me = w.entities.find((e) => e.playerCtl)!
  const cannotDie = (): void => void Object.assign(me.health!, { hp: 1e6, max: 1e6 })
  const squads = w.entities.filter((e) => e.ai?.squad)
  const mate = squads[Math.floor(squads.length / 2)]
  if (!mate) return []
  me.pos = { x: mate.pos.x + 1, y: mate.pos.y }
  me.prevPos = { ...me.pos }
  cannotDie()
  if (alert) alarmed(w, me)
  for (let t = 0; t < 2 * SIM_RATE; t++) tickWorld(w, new Map([[0, emptyInput()]]))

  const hurt = w.entities.filter(
    (e) => e.ai?.targetId === me.id && !e.dead && (e.ai.goal === 'battle' || e.ai.goal === 'pursue') && Math.hypot(e.pos.x - me.pos.x, e.pos.y - me.pos.y) < 9,
  )
  for (const e of hurt) e.health!.hp = Math.max(1, Math.round(e.health!.max * 0.15))
  const was = new Map(hurt.map((e) => [e, e.ai!.goal]))
  const n = new Map(hurt.map((e) => [e, 0]))
  for (let t = 0; t < TEN_SECONDS; t++) {
    cannotDie()
    const [moveX, moveY] = WALK[Math.floor(t / LEG) % WALK.length]
    tickWorld(w, new Map([[0, { ...emptyInput(), moveX, moveY }]]))
    for (const e of hurt) {
      const goal = e.ai!.goal
      if (e.dead || goal === was.get(e)) continue
      if (goal === 'flee' || was.get(e) === 'flee') n.set(e, n.get(e)! + 1)
      was.set(e, goal)
    }
  }
  return hurt.filter((e) => n.get(e)! >= 6).map((e) => `floor ${floor} seed ${seed}: ${e.ai!.behavior ?? 'basic'} ${e.archetype} ${e.id} turned ${n.get(e)} times`)
}

const floors = [1, 2, 3]
const seeds = [1, 2, 3, 4, 5, 6]

describe('whoever runs because they are hurt', () => {
  it.each([
    ['on a quiet floor', false],
    ['with the station on alert', true],
  ])('%s: goes, and does not shiver at the corner', { timeout: 120_000 }, (_, alert) => {
    expect(floors.flatMap((f) => seeds.flatMap((s) => turns(f, s, alert)))).toEqual([])
  })
})
