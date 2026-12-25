// The killing blow, as the `death` event carries it: which way it shoved the
// body and how hard. Two whole numbers, so they are the same bits on every
// device, cost a few characters on the wire, and let the host, a client and a
// replay throw the same body the same way (render/blowThrow.ts).
//
// Pure reads of the world: no dice, no state. A death nobody shoved (a burn, a
// shock, the debug console) carries `force: 0` and no direction.

import type { Entity } from '../entity'
import { SIM_DT } from '../types'
import type { World } from '../world'
import { vlen } from '../simMath'

/** Directions in a full turn: 0 is east, clockwise on screen (y grows down). */
export const BLOW_DIRS = 64

/** `force` of a blow worth the body's whole max hp, and the most it ever is. */
export const BLOW_FULL = 100

/** Death positions on the wire and under the display body, in steps per tile:
 * half a pixel. Raw positions are 17-digit floats, so rounding one on the wire
 * more than halves it, and that pays for `dir` and `force`. */
const DEATH_GRID = 64
export const onDeathGrid = (v: number): number => Math.round(v * DEATH_GRID) / DEATH_GRID

/** A blast moves the whole body whatever hp was left to take: `force` at its
 * rim, rising to BLOW_FULL at its heart. */
const BLAST_RIM = 68

/** How many more ticks a round may take to arrive and still be part of the
 * volley that killed: the pellets of one pull reach a body a tick apart. */
const VOLLEY_TICKS = 2

export interface DeathBlow {
  /** Heading of the shove, 1/BLOW_DIRS turns. Always there when `force` > 0. */
  dir?: number
  /** 0..BLOW_FULL: the blow as a percentage of the body's max hp. */
  force: number
}

export const NO_BLOW: DeathBlow = { force: 0 }

/** What a damage source knows about its own blow beyond where it came from. */
export interface BlowSource {
  /** The round that hit. The body follows its flight: the line from a round to
   * the body swings wide on a grazing hit. */
  round?: Entity
  /** For a blast, how near its centre the body stood: 1 at the heart, 0 at the
   * rim or past it. */
  blast?: number
}

/** The heading of a vector, or undefined when it has none. The cast to a whole
 * step hides the last-bit differences `Math.atan2` may have between engines. */
const heading = (x: number, y: number): number | undefined => {
  const len = vlen(x, y)
  if (!(len > 1e-6) || len === Infinity) return undefined
  return Math.round((Math.atan2(y, x) / (Math.PI * 2)) * BLOW_DIRS) & (BLOW_DIRS - 1)
}

/** Everything the shooter's volley would have put into the body: a shotgun
 * kills with its first pellet and i-frames void the rest, but the body was hit
 * by all of them. */
const volleyDamage = (w: World, round: Entity, body: Entity): number => {
  let sum = 0
  for (const e of w.entities) {
    const p = e.projectile
    if (!p || p.arc || (e.dead && e !== round) || p.ownerId !== round.projectile?.ownerId) continue
    const reach = e.radius + body.radius
    for (let k = 0; k <= VOLLEY_TICKS; k++) {
      const dx = e.pos.x + e.vel.x * SIM_DT * k - body.pos.x
      const dy = e.pos.y + e.vel.y * SIM_DT * k - body.pos.y
      if (dx * dx + dy * dy >= reach * reach) continue
      sum += p.damage
      break
    }
  }
  return sum
}

/** The blow that just killed `body`: `amount` damage out of (fromX, fromY). */
export const deathBlow = (
  w: World,
  body: Entity,
  amount: number,
  fromX: number,
  fromY: number,
  attackerId: number,
  source: BlowSource = {},
): DeathBlow => {
  const max = body.health?.max ?? 0
  const dealt = source.round ? Math.max(amount, volleyDamage(w, source.round, body)) : amount
  let force = max > 0 && dealt > 0 ? Math.min(BLOW_FULL, Math.round((dealt / max) * BLOW_FULL)) : 0
  if (source.blast !== undefined) {
    const near = Math.min(1, Math.max(0, source.blast))
    force = Math.max(force, Math.round(BLAST_RIM + (BLOW_FULL - BLAST_RIM) * near))
  }
  if (!(force > 0)) return NO_BLOW

  const along = source.round && heading(source.round.vel.x, source.round.vel.y)
  const away = heading(body.pos.x - fromX, body.pos.y - fromY)
  const swing = w.byId.get(attackerId)?.facing
  // Standing exactly where the blow came from leaves no line between the two:
  // follow the attacker's swing, else fall back from where the body faced.
  const lost = (): number => {
    const a = source.blast === undefined && swing !== undefined ? swing : body.facing + Math.PI
    return heading(Math.cos(a), Math.sin(a)) ?? 0
  }
  return { dir: along ?? away ?? lost(), force }
}
