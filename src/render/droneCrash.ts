/**
 * DRONE CRASH: how a HOVERING body goes down (issue 174). Display only, like the
 * tumble next door (displayBody.ts).
 *
 * A body on legs is thrown and lies on its side. A hovering one is kicked up,
 * loses its lift and winds down a tightening spiral that drifts away from the
 * shot, trailing smoke; it hits the floor upside-down in sparks, lies there as
 * a wreck, then fades. It goes down like this however light the last blow was:
 * nothing is left to hold it up.
 *
 * The crash IS a BodyTrack, so poseAt, the walls and `onWall` are the display
 * body's own. The smoke, sparks, bits and shadow are functions of the track and
 * the view time alone, seeded from the throw: every phone, frame rate and
 * replay draws the same crash.
 */

import { BLOW_DIRS, BLOW_FULL, onDeathGrid } from '../game/systems/deathBlow'
import { charFootPx } from './anim'
import { TILE_PX } from './art'
import type { DeathReport } from './blowThrow'
import {
  blocked,
  bodySeed,
  fitFootprint,
  lerp,
  poseAt,
  stopAtWall,
  unit,
  type BodyPose,
  type BodyTrack,
  type IsSolid,
  type OnWall,
  type Throw,
  type Vec,
  type WallContact,
} from './displayBody'

/** THE tunable table. Distances in tiles unless marked px, time in sim ticks. */
export const CRASH = {
  /** From the hit to the floor (0.8 s), and the part of it the kick lasts. */
  fall: 24,
  kick: 6,
  /** Height the hit kicks it to, and how sharply the fall steepens. */
  height: 0.8,
  steepen: 1.7,
  /** Drift away from the shot, tiles/tick, from force 0 to force 1. */
  drift: { min: 0.02, max: 0.07 },
  /** The spiral: widest reach, squash up the screen, turns, and how they
   * quicken. */
  spiral: { reach: 0.55, flat: 0.55, turns: 2, quicken: 1.4 },
  /** Half turns of the body on the way down (odd: it lands on its head). */
  halfTurns: 3,
  spinUp: 1.8,
  /** The one bounce after the crash, then the slide it dies on. */
  hop: { ticks: 6, height: 0.16, keep: 0.45 },
  /** The furthest off dead upside-down it comes to rest, radians. */
  tilt: 0.16,
  /** How flat the landing leaves it, and ticks it takes to buckle. */
  crumple: { by: 0.26, ticks: 3 },
  /** Ticks the wreck lies (2.5 s), and ticks it fades over. */
  wreck: 75,
  fade: 18,
  /** px. `rise` is how far a puff climbs over its life. */
  smoke: { every: 2, ticks: 22, rise: 14, radius: [3, 6], alpha: 0.95, wisps: 48, wispEvery: 6 },
  sparks: { count: 18, ticks: 14, speed: [2.4, 5.6], gravity: 0.4, rim: 8 },
  bits: { count: 6, ticks: 10, reach: [8, 20], hop: 9 },
  shadow: { high: { scale: 1.7, alpha: 0.2 }, low: { scale: 1, alpha: 0.5 } },
} as const

export type CrashThrow = Throw

export interface CrashTrack extends BodyTrack {
  /** Tick (since the hit) it hits the floor. */
  readonly crash: number
  readonly bits: readonly BitPath[]
}

export const isCrash = (b: BodyTrack): b is CrashTrack => 'crash' in b

/** A crash the `death` event tells: any force will do. */
export const crashFromBlow = (id: number, d: DeathReport & { force: number }): CrashThrow => {
  const shoved = d.force > 0
  const a = shoved ? (d.dir! / BLOW_DIRS) * Math.PI * 2 : 0
  const x = onDeathGrid(d.x)
  const y = onDeathGrid(d.y)
  return {
    x,
    y,
    dirX: shoved ? Math.cos(a) : 0,
    dirY: shoved ? Math.sin(a) : 0,
    force: Math.min(1, Math.max(0, d.force / BLOW_FULL)),
    seed: bodySeed(id, x, y),
    source: 'blow',
  }
}

/** The crash of a drone nobody saw hit: straight down where it was. */
export const crashInPlace = (id: number, x: number, y: number): CrashThrow => ({
  x,
  y,
  dirX: 0,
  dirY: 0,
  force: 0,
  seed: bodySeed(id, x, y),
  source: 'facing',
})

/** Height at tick k: kicked up, held for a breath, then down ever faster. */
const heightAt = (k: number): number => {
  const { kick, fall, height, steepen } = CRASH
  if (k <= kick) return height * (1 - (1 - k / kick) ** 2)
  return k >= fall ? 0 : height * (1 - ((k - kick) / (fall - kick)) ** steepen)
}

/** Where the spiral has it at tick k, off the line it drifts along. */
const spiralAt = (k: number, from: number, side: number): Vec => {
  const { reach, flat, turns, quicken } = CRASH.spiral
  const u = k / CRASH.fall
  const r = reach * Math.min(1, u * 5) * (1 - u)
  const a = from + side * turns * Math.PI * 2 * u ** quicken
  return { x: r * Math.cos(a), y: r * Math.sin(a) * flat }
}

/** Fly the crash at whole ticks until the wreck lies still. */
export const simulateCrash = (th: CrashThrow, solid: IsSolid, onWall: OnWall = stopAtWall): CrashTrack => {
  const side = th.dirX > 0.2 ? 1 : th.dirX < -0.2 ? -1 : unit(th.seed, 1) < 0.5 ? -1 : 1
  const from = th.dirX === 0 && th.dirY === 0 ? unit(th.seed, 2) * Math.PI * 2 : Math.atan2(th.dirY, th.dirX)
  const speed = lerp(CRASH.drift.min, CRASH.drift.max, th.force)
  const drift: Vec = { x: th.dirX * speed, y: th.dirY * speed }
  const stuck = blocked(solid, th.x, th.y, 0, 0)
  const { rx, ry } = fitFootprint(solid, th.x, th.y)
  const endRot = side * (Math.PI * CRASH.halfTurns + (unit(th.seed, 3) * 2 - 1) * CRASH.tilt)

  const poses: BodyPose[] = [{ x: th.x, y: th.y, z: 0, rot: 0 }]
  const contacts: WallContact[] = []
  const at: Vec = { x: th.x, y: th.y }

  const step = (k: number, axis: 'x' | 'y', swing: number): void => {
    const v = drift[axis] + swing
    if (stuck || v === 0) return
    const to = { ...at, [axis]: at[axis] + v }
    if (!blocked(solid, to.x, to.y, rx, ry)) {
      at[axis] = to[axis]
      return
    }
    // The swing leans on the wall and slides; the drift is what hits it.
    if (drift[axis] * v <= 0) return
    const n = -Math.sign(drift[axis])
    const c: WallContact = { tick: k, ...at, z: heightAt(k), nx: axis === 'x' ? n : 0, ny: axis === 'y' ? n : 0, speed: Math.abs(drift[axis]) }
    contacts.push(c)
    Object.assign(drift, onWall(c, { ...drift }))
  }

  const { fall, hop } = CRASH
  const settle = fall + hop.ticks * 2
  for (let k = 1; k <= settle; k++) {
    if (k <= fall) {
      const a = spiralAt(k - 1, from, side)
      const b = spiralAt(k, from, side)
      step(k, 'x', b.x - a.x)
      step(k, 'y', b.y - a.y)
      poses.push({ ...at, z: heightAt(k), rot: endRot * (k / fall) ** CRASH.spinUp })
      continue
    }
    const u = (k - fall) / hop.ticks
    if (k === fall + 1) Object.assign(drift, { x: drift.x * hop.keep, y: drift.y * hop.keep })
    step(k, 'x', 0)
    step(k, 'y', 0)
    if (u >= 1) Object.assign(drift, { x: drift.x * 0.6, y: drift.y * 0.6 })
    poses.push({ ...at, z: u < 1 ? hop.height * 4 * u * (1 - u) : 0, rot: endRot + (u < 1 ? side * 0.18 * Math.sin(u * Math.PI) : 0) })
  }

  const last = poses[fall]
  return { throw: th, poses, settle, landed: fall + hop.ticks, contacts, crash: fall, bits: scatter(th.seed, last, solid) }
}

/** One bit of casing: where it came off, where it lands (px), its tint. */
interface BitPath {
  x0: number
  y0: number
  x1: number
  y1: number
  tone: number
  big: boolean
}

const scatter = (seed: number, at: Vec, solid: IsSolid): BitPath[] =>
  Array.from({ length: CRASH.bits.count }, (_, i) => {
    const a = ((i + unit(seed, 40 + i)) / CRASH.bits.count) * Math.PI * 2
    const d = lerp(CRASH.bits.reach[0], CRASH.bits.reach[1], unit(seed, 50 + i))
    const x0 = at.x * TILE_PX
    const y0 = charFootPx(at.y, TILE_PX)
    let x1 = x0 + Math.cos(a) * d
    let y1 = y0 + Math.sin(a) * d * 0.5
    if (solid(Math.floor(x1 / TILE_PX), Math.floor(y1 / TILE_PX))) [x1, y1] = [x0, y0]
    return { x0, y0, x1, y1, tone: i % 3, big: i % 2 === 0 }
  })

export interface Puff {
  x: number
  y: number
  r: number
  alpha: number
}
export interface Spark {
  x: number
  y: number
  /** Where it was a moment ago: the streak behind it. */
  tx: number
  ty: number
  hot: boolean
}
export interface Bit {
  x: number
  y: number
  tone: number
  big: boolean
}
export interface CrashFx {
  smoke: Puff[]
  sparks: Spark[]
  bits: Bit[]
  shadow: { scale: number; alpha: number }
}

/** Middle of the body on screen, px. */
const bodyMid = (p: BodyPose): Vec => ({ x: p.x * TILE_PX, y: charFootPx(p.y, TILE_PX) - (p.z + 0.7) * TILE_PX })

/** Everything around the body, `t` ticks after the hit. */
export const crashFx = (c: CrashTrack, t: number): CrashFx => {
  const seed = c.throw.seed
  const { smoke: S, sparks: K, bits: B, shadow: H } = CRASH
  const smoke: Puff[] = []
  const puff = (born: number, size: number): void => {
    const u = (t - born) / S.ticks
    if (u <= 0 || u >= 1) return
    const m = bodyMid(poseAt(c, born))
    const ease = 1 - (1 - u) ** 2
    smoke.push({
      x: Math.round(m.x + (unit(seed, born) - 0.5) * 6 + (unit(seed, born + 200) - 0.5) * 8 * ease),
      y: Math.round(m.y - S.rise * ease),
      r: Math.max(1, Math.round(lerp(S.radius[0], S.radius[1], ease) * size)),
      alpha: S.alpha * (1 - u * u),
    })
  }
  for (let k = 1; k <= c.crash; k += S.every) puff(k, 1)
  for (let k = c.crash; k <= c.crash + S.wisps; k += S.wispEvery) puff(k, 0.7)

  const sparks: Spark[] = []
  const s = t - c.crash
  if (s >= 0 && s < K.ticks) {
    const p = c.poses[c.crash]
    const ox = p.x * TILE_PX
    const oy = charFootPx(p.y, TILE_PX) - 3
    for (let i = 0; i < K.count; i++) {
      // Dying one by one, so the burst thins out instead of switching off.
      if (s >= K.ticks * (0.5 + 0.5 * unit(seed, 60 + i))) continue
      const a = -Math.PI * ((i + unit(seed, 70 + i)) / K.count)
      const v = lerp(K.speed[0], K.speed[1], unit(seed, 80 + i))
      const pos = (q: number): Vec => ({ x: ox + Math.cos(a) * (K.rim + v * q), y: Math.min(oy + 4, oy + Math.sin(a) * v * q + (K.gravity * q * q) / 2) })
      const head = pos(s)
      const tail = pos(Math.max(0, s - 1.2))
      sparks.push({ x: Math.round(head.x), y: Math.round(head.y), tx: Math.round(tail.x), ty: Math.round(tail.y), hot: s < 4 })
    }
  }

  const bits: Bit[] = []
  if (s >= 0) {
    const u = Math.min(1, s / B.ticks)
    for (const b of c.bits) {
      bits.push({ x: Math.round(lerp(b.x0, b.x1, u)), y: Math.round(lerp(b.y0, b.y1, u) - B.hop * 4 * u * (1 - u)), tone: b.tone, big: b.big })
    }
  }

  const low = 1 - Math.min(1, poseAt(c, t).z / CRASH.height)
  return { smoke, sparks, bits, shadow: { scale: lerp(H.high.scale, H.low.scale, low), alpha: lerp(H.high.alpha, H.low.alpha, low) } }
}

/** Tick (since the hit) the wreck is gone. */
export const crashEnd = (c: CrashTrack): number => c.settle + CRASH.wreck + CRASH.fade

/** The wreck and its bits: solid while it lies there, then out. */
export const wreckAlpha = (c: CrashTrack, t: number): number => Math.min(1, Math.max(0, (crashEnd(c) - t) / CRASH.fade))

/** How far the body has buckled: 0 whole, CRASH.crumple.by once it has hit. */
export const crumple = (c: CrashTrack, t: number): number => CRASH.crumple.by * Math.min(1, Math.max(0, (t - c.crash) / CRASH.crumple.ticks))
