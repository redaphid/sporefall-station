/**
 * The throw a `death` event tells us outright.
 *
 * Since issue 179 the sim writes the killing blow into the event: its heading
 * and its force (game/systems/deathBlow.ts). Those two whole numbers, with the
 * body's id and the place it fell, are the whole throw, so the host, a client
 * on 10 Hz snapshots and a replay all throw the body the same way. What the
 * renderer happened to see (displayBody.deriveThrow) is the fallback for events
 * recorded before that.
 */

import { BLOW_DIRS, BLOW_FULL, onDeathGrid } from '../game/systems/deathBlow'
import { bodySeed, forceOf, type Throw } from './displayBody'

/** A `death` event, as far as the throw cares. Off the wire: trust nothing. */
export interface DeathReport {
  x: number
  y: number
  dir?: number
  force?: number
}

/** Does the event say how the body was hit? False for one from before it did,
 * and for a mangled one: then the renderer works it out itself. */
export const tellsBlow = (d: DeathReport): d is DeathReport & { force: number } =>
  Number.isFinite(d.force) && (d.force! <= 0 || Number.isFinite(d.dir))

/** The throw an event tells, or undefined when the blow was too light to throw
 * the body (TUMBLE.threshold) and it topples where it stood. */
export const throwFromBlow = (id: number, d: DeathReport & { force: number }): Throw | undefined => {
  const force = forceOf(Math.min(d.force, BLOW_FULL), BLOW_FULL)
  if (force === undefined) return undefined
  const a = (d.dir! / BLOW_DIRS) * Math.PI * 2
  // The position a client was sent (net/protocol wireEvents), on every phone.
  const x = onDeathGrid(d.x)
  const y = onDeathGrid(d.y)
  return { x, y, dirX: Math.cos(a), dirY: Math.sin(a), force, seed: bodySeed(id, x, y), source: 'blow' }
}
