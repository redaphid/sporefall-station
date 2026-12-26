import type { Entity } from '../game/entity'
import { ROLL_COOLDOWN, ROLL_TICKS } from '../game/systems/roll'
import type { InputCmd } from '../game/types'

export interface Heading {
  readonly x: number
  readonly y: number
}

/** A press that rolls us: the roll button, or the throw button with nothing left to
 * throw, when we are sure of that (`flip`) and when only the host can be (`flip?`). */
export type RollPress = 'roll' | 'flip' | 'flip?'

interface Roll {
  /** The input it began on. */
  from: number
  /** A backflip comes off the hands, after the legs have had their tick. */
  lead: 0 | 1
  heading: Heading
  /** The host has shown us rolling it. */
  seen: boolean
  /** The host has shown us done with it. */
  over: boolean
}

/** From one roll to the next, at the least. */
const APART = ROLL_TICKS + ROLL_COOLDOWN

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
  /** The last two: on a slow line the host is still telling of the one before. */
  let rolls: Roll[] = []
  /** Presses we did not roll for but the host may have, oldest first. */
  let asked: Roll[] = []

  const latest = (seq: number): Roll | undefined => rolls.filter((r) => r.from <= seq).at(-1)
  const begin = (roll: Roll): void => {
    // Two rolls are never this close: the host's word on one is a no to the other.
    rolls = [...rolls.filter((r) => Math.abs(r.from - roll.from) >= APART), roll].sort((a, b) => a.from - b.from).slice(-2)
  }
  /** The way this input rolls, if it does. */
  const at = (seq: number): Heading | undefined => {
    const roll = latest(seq)
    const since = seq - (roll?.from ?? -Infinity)
    return roll && !roll.over && since >= roll.lead && since < ROLL_TICKS ? roll.heading : undefined
  }

  return {
    at,

    /** The way this input rolls, if it does: a roll under way, or a new one.
     * `press` is one that this very input carries to the host, so both roll
     * the way this stick points, or this aim, or `facing`. */
    step: (cmd: InputCmd, press: RollPress | undefined, facing: number): Heading | undefined => {
      const since = cmd.seq - (latest(cmd.seq)?.from ?? -Infinity)
      if (press && since >= ROLL_TICKS) {
        const heading = along(cmd.moveX, cmd.moveY) ?? along(cmd.aimX, cmd.aimY) ?? { x: Math.cos(facing), y: Math.sin(facing) }
        const roll: Roll = { from: cmd.seq, lead: press === 'roll' ? 0 : 1, heading, seen: false, over: false }
        if (press === 'flip?' || since < APART) asked.push(roll)
        else begin(roll)
      }
      return at(cmd.seq)
    },

    /** The host's word: having heard our input `acked`, it is `rolling` us or not. */
    told: (acked: number, rolling: boolean): void => {
      const heard = latest(acked)
      const guessed = heard !== undefined && acked - heard.from < ROLL_TICKS
      if (rolling && !guessed) {
        const missed = asked.find((r) => r.from <= acked && acked - r.from < ROLL_TICKS)
        if (missed) begin({ ...missed, seen: true })
      } else if (rolling) heard!.seen = true
      // Never allowed, not just over: then the legs are ours again at once.
      else if (guessed && !heard.seen) rolls = rolls.filter((r) => r !== heard)
      else if (heard) heard.over = true
      asked = asked.filter((r) => r.from > acked)
    },

    /** Draw our own roll by our own clock. The host's flag comes on late and
     * goes off late, and would have us tumble twice. */
    show: (self: Entity, seq: number, tick: number): void => {
      const pc = self.playerCtl
      const roll = latest(seq)
      if (!pc || !roll || seq - roll.from >= APART) return
      const since = seq - roll.from
      const untilTick = tick + ROLL_TICKS - since
      pc.roll = since < ROLL_TICKS ? { untilTick, cooldownUntilTick: untilTick + ROLL_COOLDOWN, dirX: roll.heading.x, dirY: roll.heading.y } : undefined
    },
  }
}
