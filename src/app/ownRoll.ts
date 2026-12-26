import type { Entity } from '../game/entity'
import { ROLL_COOLDOWN, ROLL_TICKS } from '../game/systems/roll'
import type { InputCmd } from '../game/types'

export interface Heading {
  readonly x: number
  readonly y: number
}

const along = (x: number, y: number): Heading | undefined => {
  const len = Math.hypot(x, y)
  return len > 0.01 ? { x: x / len, y: y / len } : undefined
}

/**
 * A friend's own dodge roll, begun on their phone the moment they press it. The
 * host still decides; until its word comes back this is a guess, and time is
 * counted in the friend's own inputs, one per tick.
 *
 * Without the guess a friend kept walking on screen while the host rolled them,
 * and was thrown after themselves by up to a tile at every snapshot.
 */
export const createOwnRoll = () => {
  let heading: Heading = { x: 0, y: 0 }
  /** The input it began on. */
  let from = -Infinity
  /** The host has shown us rolling it. */
  let seen = false

  return {
    /** The way this input rolls, if it does: a roll under way, or a new one.
     * `pressed` is a press that this very input carries to the host, so both roll
     * the way this stick points, or this aim, or `facing`. */
    step: (cmd: InputCmd, pressed: boolean, facing: number): Heading | undefined => {
      const since = cmd.seq - from
      if (since < ROLL_TICKS) return heading
      if (!pressed || since < ROLL_TICKS + ROLL_COOLDOWN) return undefined
      heading = along(cmd.moveX, cmd.moveY) ?? along(cmd.aimX, cmd.aimY) ?? { x: Math.cos(facing), y: Math.sin(facing) }
      from = cmd.seq
      seen = false
      return heading
    },

    /** The host's word: having heard our input `acked`, it is `rolling` us or
     * not. Returns whether there is any roll left in it. */
    told: (acked: number, rolling: boolean): boolean => {
      if (acked < from) return true // it has not heard yet
      if (rolling) seen = true
      // Never allowed, not just over: then the legs are ours again at once.
      else if (!seen && acked - from < ROLL_TICKS) from = -Infinity
      return rolling
    },

    /** Draw our own roll by our own clock. The host's flag comes on late and
     * goes off late, and would have us tumble twice. */
    show: (self: Entity, seq: number, tick: number): void => {
      const pc = self.playerCtl
      const since = seq - from
      if (!pc || since >= ROLL_TICKS + ROLL_COOLDOWN) return
      const untilTick = tick + ROLL_TICKS - since
      pc.roll = since < ROLL_TICKS ? { untilTick, cooldownUntilTick: untilTick + ROLL_COOLDOWN, dirX: heading.x, dirY: heading.y } : undefined
    },
  }
}
