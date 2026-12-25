// TURNING ON THE SPOT: the drawn facing on its way to the true one. The sim
// snaps `facing`; the body the player sees passes through the facings in
// between, each of which every pack already draws. Pure, and a function of sim
// ticks alone: a turn is where it started, which way it goes and the tick it
// began, so any frame rate asks the same question and gets the same answer.
//
// Who may turn, and when it must snap instead, is roomClear.ts's business.

/** Ticks each in-between facing is up. The first shows on the very tick the sim
 * turned, so 45 degrees is instant and an about-face is there in 6. */
export const TURN_TICKS = 2

/** A turn in progress or finished. Facings are ring indices (weaponPose.RING):
 * 0 east, then clockwise on screen. */
export interface Turn {
  /** The facing it left. */
  readonly from: number
  /** Facings to pass, the last being the target. 0 = standing at `from`. */
  readonly steps: number
  readonly way: 1 | -1
  /** Tick the first step shows. */
  readonly at: number
}

const wrap = (i: number): number => ((i % 8) + 8) % 8

/** Standing still at a facing. */
export const facingAt = (sector: number): Turn => ({ from: sector, steps: 0, way: 1, at: -Infinity })

const taken = (turn: Turn, tick: number): number =>
  tick < turn.at ? 0 : Math.min(turn.steps, 1 + Math.floor((tick - turn.at) / TURN_TICKS))

/** The facing drawn at `tick`. */
export const shownAt = (turn: Turn, tick: number): number => wrap(turn.from + turn.way * taken(turn, tick))

/** The facing the turn ends at. */
export const target = (turn: Turn): number => wrap(turn.from + turn.way * turn.steps)

/** An about-face could go either way round. It goes past the camera, so the
 * player sees a face turn and not a back; from dead south or north, clockwise. */
const aboutFace = (from: number): 1 | -1 => (from >= 3 && from <= 5 ? -1 : 1)

/** Head for another facing from `tick` on: the short way round, from whatever is
 * drawn by then. A turn already going keeps its rhythm (no step cuts the last
 * one short) and, with the choice open, its way round. */
export const turnTo = (turn: Turn, sector: number, tick: number): Turn => {
  if (target(turn) === sector) return turn
  const done = taken(turn, tick - 1)
  const from = wrap(turn.from + turn.way * done)
  const at = Math.max(tick, turn.at + done * TURN_TICKS)
  const cw = wrap(sector - from)
  const way = cw === 4 ? (done < turn.steps ? turn.way : aboutFace(from)) : cw < 4 ? 1 : -1
  return { from, steps: way === 1 ? cw : wrap(-cw), way, at }
}

interface Step {
  readonly x: number
  readonly y: number
  /** The step that ended here, in tiles. */
  readonly dx: number
  readonly dy: number
}

/** The tick a walking body changed course, somewhere in the `ticks` before `now`
 * (`ticks` of 1: this one). It walked `ticks - n` steps like the last one seen,
 * then `n` like this one, so the ground it covered says what n was. */
export const turnedAt = (before: Step, now: Step, tick: number, ticks: number): number => {
  const ux = now.dx - before.dx
  const uy = now.dy - before.dy
  const len = ux * ux + uy * uy
  if (ticks <= 1 || len < 1e-9) return tick
  const n = ((now.x - before.x - ticks * before.dx) * ux + (now.y - before.y - ticks * before.dy) * uy) / len
  return tick + 1 - Math.min(ticks, Math.max(1, Math.round(n)))
}
