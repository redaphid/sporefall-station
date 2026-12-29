/**
 * What a COMMITTED BLOW (game/systems/attackPhases.ts) draws on the floor: the
 * lane it is about to take, and the dust its hooves throw. The pose (motion.ts)
 * says "something is coming"; these say where and when, on art that has only
 * eight facings and a body forty pixels long.
 *
 * Procedural pixels on the world grid, like skidDust.ts, whose puffs it shares.
 * Pure: a function of the blow as observed (animTracker.Blow), the entity id and
 * view-time t.
 */

import type { Graphics } from 'pixi.js'
import type { Blow } from './animTracker'
import { charFootPx } from './anim'
import { TILE_PX } from './art'
import { MOTION } from './motion'
import { DUST, hash, type Puff } from './skidDust'

// ── Dust ────────────────────────────────────────────────────────────────────

/** World px and ticks. Dust starts `start` px behind the feet, clear of a big
 * body, and is thrown BACK along the line the blow will take. */
export const KICK = {
  ticks: 13,
  start: 15,
  rise: 4,
  stamp: { puffs: 4, reach: 17, spread: 0.5, radius: [2, 4] },
  launch: { puffs: 6, reach: 19, spread: 0.95, radius: [2.6, 4.6] },
} as const

interface Kick {
  readonly at: number
  readonly puffs: number
  readonly reach: number
  readonly spread: number
  readonly radius: readonly [number, number]
}

/** Every puff of dust in the air at `t`. A wind-up that was broken settles its
 * last stamp and throws nothing more. */
export const kickDust = (blow: Blow, id: number, t: number): Puff[] => {
  const kicks: Kick[] = MOTION.windup.paws
    .map((at) => ({ at: blow.since + at, ...KICK.stamp }))
    .filter((k) => k.at < (blow.launchedAt ?? blow.brokenAt ?? blow.until))
  if (blow.launchedAt !== undefined) kicks.push({ at: blow.launchedAt, ...KICK.launch })
  const back = Math.atan2(-blow.dirY, -blow.dirX)
  const fx = blow.x * TILE_PX
  const fy = charFootPx(blow.y, TILE_PX)
  const out: Puff[] = []
  for (const kick of kicks) {
    const u = (t - kick.at) / KICK.ticks
    if (u <= 0 || u >= 1) continue
    const ease = 1 - (1 - u) * (1 - u)
    for (let k = 0; k < kick.puffs; k++) {
      const lane = (k / (kick.puffs - 1)) * 2 - 1
      const a = back + (lane + (hash(id, kick.at, k) - 0.5) * 0.6) * kick.spread
      const d = KICK.start + kick.reach * (0.4 + 0.6 * hash(id, kick.at, k + 7)) * ease
      out.push({
        x: Math.round(fx + Math.cos(a) * d),
        y: Math.round(fy + Math.sin(a) * d * 0.7 - KICK.rise * ease),
        r: Math.max(1, Math.round(kick.radius[0] + (kick.radius[1] - kick.radius[0]) * ease)),
        alpha: DUST.alpha * Math.pow(1 - u, 1.2),
      })
    }
  }
  return out
}

// ── The lane ────────────────────────────────────────────────────────────────

/** The floor mark: chevrons as wide as the blow, from the body to as far as it
 * reaches, on a faint strip. They light one by one from the body outward as the
 * wind-up runs, and burn bright for its last ticks: which way, how wide, how
 * long you have. Px and ticks. */
export const LANE = {
  dim: 0x8f3a1c,
  /** As light as it can be before it passes for the gold of the way out: whoever sees no
   * red has only its lightness to go by (dangerColour.test.ts). */
  lit: 0xffa552,
  hot: 0xffecb8,
  /** One px under every mark, so it reads on a tan deck as on dark water; fainter under
   * those not lit yet, which to some eyes are the colour of the deck. */
  shade: 0x2a0f08,
  shadeAlpha: 0.6,
  dimShadeAlpha: 0.42,
  stripAlpha: 0.13,
  dimAlpha: 0.5,
  litAlpha: 0.9,
  /** Where the first chevron's tip sits, the gap between tips (about: the last
   * one lands on the far end), how thick each is along the lane and how far its
   * arms trail its tip. */
  first: 22,
  pitch: 15,
  thick: 3,
  sweep: 9,
  fadeIn: 4,
  hotTicks: 4,
} as const

export interface Lane {
  /** Feet of the body, world px. */
  x: number
  y: number
  facing: number
  /** Px from the feet to the far end, and the half-width. */
  to: number
  half: number
  /** The tip of each chevron, px from the feet, and how many are lit. */
  tips: number[]
  lit: number
  hot: boolean
  alpha: number
}

/** The lane at view-time t of a wind-up. `reach` and `half` are tiles
 * (attackPhases.blowReach, AttackPattern.lane); `blocked` says which tiles stop
 * the blow, and the marks end at the first one. */
export const windupLane = (
  blow: Pick<Blow, 'since' | 'until' | 'x' | 'y'>,
  facing: number,
  reach: number,
  half: number,
  t: number,
  blocked: (tx: number, ty: number) => boolean,
): Lane => {
  const cos = Math.cos(facing)
  const sin = Math.sin(facing)
  let clear = 0
  while (clear < reach && !blocked(Math.floor(blow.x + cos * clear), Math.floor(blow.y + sin * clear))) clear += 1 / 16
  const to = Math.min(clear, reach) * TILE_PX
  // Spread so the last tip is the far end: feet that touch no mark are safe.
  const gaps = Math.max(1, Math.round((to - LANE.first) / LANE.pitch))
  const tips = to < LANE.first ? [] : Array.from({ length: gaps + 1 }, (_, i) => LANE.first + ((to - LANE.first) * i) / gaps)
  const u = Math.max(0, Math.min(1, (t - blow.since) / Math.max(1, blow.until - LANE.hotTicks - blow.since)))
  return {
    x: blow.x * TILE_PX,
    y: charFootPx(blow.y, TILE_PX),
    facing,
    to,
    half: half * TILE_PX,
    tips,
    lit: Math.min(tips.length, Math.floor(u * (tips.length + 1))),
    hot: t >= blow.until - LANE.hotTicks,
    alpha: Math.max(0, Math.min(1, (t - blow.since) / LANE.fadeIn)),
  }
}

export interface Row {
  y: number
  x0: number
  x1: number
}

/** A convex shape in lane space (px along, px across) as one [x0, x1) span per
 * world pixel row, so it sits on the pixel grid at any angle. */
export const laneRows = (l: Pick<Lane, 'x' | 'y' | 'facing'>, shape: readonly (readonly [number, number])[]): Row[] => {
  const cos = Math.cos(l.facing)
  const sin = Math.sin(l.facing)
  const pts = shape.map(([a, s]) => ({ x: l.x + cos * a - sin * s, y: l.y + sin * a + cos * s }))
  const ys = pts.map((p) => p.y)
  const rows: Row[] = []
  for (let y = Math.floor(Math.min(...ys)); y < Math.max(...ys); y++) {
    const mid = y + 0.5
    let x0 = Infinity
    let x1 = -Infinity
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length]
      if (p.y <= mid === q.y <= mid) return
      const x = p.x + ((mid - p.y) / (q.y - p.y)) * (q.x - p.x)
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
    })
    if (Math.round(x1) > Math.round(x0)) rows.push({ y, x0: Math.round(x0), x1: Math.round(x1) })
  }
  return rows
}

/** The two arms of the chevron whose tip is `tip` px down the lane. */
export const chevron = (l: Lane, tip: number): Row[] =>
  [-1, 1].flatMap((side) =>
    laneRows(l, [
      [tip, 0],
      [tip - LANE.sweep, side * l.half],
      [tip - LANE.sweep - LANE.thick, side * l.half],
      [tip - LANE.thick, 0],
    ]),
  )

/** Draw the lane into `g` (cleared first), one rect per pixel row. */
export const drawLane = (g: Graphics, l: Lane): void => {
  const paint = (rows: readonly Row[], color: number, alpha: number): void => {
    for (const r of rows) g.rect(r.x0, r.y, r.x1 - r.x0, 1)
    if (rows.length > 0) g.fill({ color, alpha: alpha * l.alpha })
  }
  g.clear()
  paint(laneRows(l, [[LANE.first / 2, -l.half], [l.to, -l.half], [l.to, l.half], [LANE.first / 2, l.half]]), LANE.dim, LANE.stripAlpha)
  l.tips.forEach((tip, i) => {
    const lit = i < l.lit
    const rows = chevron(l, tip)
    paint(rows.map((r) => ({ ...r, y: r.y + 1 })), LANE.shade, lit ? LANE.shadeAlpha : LANE.dimShadeAlpha)
    paint(rows, lit ? (l.hot ? LANE.hot : LANE.lit) : LANE.dim, lit ? LANE.litAlpha : LANE.dimAlpha)
  })
}
