// The lift doors open on the first deck, and nobody has touched anything yet. Whoever
// is out there goes on with what they were doing. They look up at the first step.
//
// Until then nobody makes out a player (goals.perceives), so nobody hunts one, and a
// stray shot from somebody else's quarrel passes by. They still quarrel, walk about and
// go to look at a noise. The first thing any player does ends it for the whole crew and
// for good. It is on the first floor only, and only in a run that began with it: a world
// without `calm`, as every save, replay and test from before, is as it was.

import type { Entity } from '../entity'
import { vlen } from '../simMath'
import { SIM_RATE, type InputCmd, type Vec2 } from '../types'
import type { World } from '../world'

/** Per player (by playerId) whose cards are down: since which tick, and which way they
 * were pointing when their thumb had come off the cards. Absent: pointing nowhere. */
export type Calm = Record<number, { since: number; aim?: Vec2 }>

/** The press that took the card, and the mouse that went to it, are not the first thing
 * done in the run. This long after the cards nothing counts. */
export const OFF_THE_CARDS_TICKS = SIM_RATE / 2

/** Cosine of the turn that counts as aiming, 15 degrees: a mouse at rest points
 * somewhere too, and a sleeve against it is nobody's first shot. */
const TURN = 0.966

/** The run's session calls this once its players stand on floor 1. */
export const startCalm = (w: World): void => {
  if (w.tick === 0 && w.floor === 1) w.calm = {}
}

const pointing = ({ aimX, aimY }: InputCmd): Vec2 | undefined => {
  const len = vlen(aimX, aimY)
  return len > 0.01 ? { x: aimX / len, y: aimY / len } : undefined
}

const acts = (c: InputCmd): boolean =>
  vlen(c.moveX, c.moveY) > 0.01 || c.attack || c.interact || c.special || c.throwItem || c.roll || c.hotbar >= 0 || c.modSwap !== undefined

const turned = (from: Vec2 | undefined, to: Vec2 | undefined): boolean => !!to && (!from || from.x * to.x + from.y * to.y < TURN)

/** One tick of it. `inputs` as the players gave them, before the cards take theirs. */
export const calmSystem = (w: World, inputs: Map<number, InputCmd>): void => {
  if (!w.calm) return
  const crew = w.entities.filter((e): e is Entity & Required<Pick<Entity, 'playerCtl'>> => !!e.playerCtl && !e.dead)
  for (const { playerCtl } of crew) {
    const cmd = inputs.get(playerCtl.playerId)
    if (!cmd || playerCtl.draft) continue
    const hand = (w.calm[playerCtl.playerId] ??= { since: w.tick })
    const aim = pointing(cmd)
    if (w.tick - hand.since < OFF_THE_CARDS_TICKS) {
      if (aim) hand.aim = aim
      else delete hand.aim
    } else if (acts(cmd) || turned(hand.aim, aim)) {
      delete w.calm
      return
    }
  }
  // The same shield as behind the cards (draft.ts).
  for (const { health } of crew) if (health) health.iframes = Math.max(health.iframes, 2)
}
