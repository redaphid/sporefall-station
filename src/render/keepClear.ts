/**
 * A dead body lies on the floor, never over a wall (#182).
 *
 * The sim's corpse is a point and the tumble's footprint a rough box, but the
 * drawn body is what the player sees: lying down, a 48 px body reaches 23 px
 * either way from its middle, and a hound or a pod carrier is nearly as thick
 * as it is long. So this measures the DRAWN body (the convex hull of its
 * opaque pixels), finds the nearest place where the lying body touches no
 * solid tile, and hands sprites.ts the wall faces around that place to hold
 * the body between. Where it fits nowhere (a doorway one tile wide) it gives
 * the least bad place, and sprites.ts clips the body to the floor there.
 *
 * Pure numbers, world px, no pixi: a function of the level, the art and the
 * pose, so every phone and every frame rate draws the same body.
 */

import type { IsSolid } from './displayBody'
import { reachToWall } from './slamFx'

/** Opaque hull of a character frame: x0, y0, x1, y1, … in logical px from the
 * frame's centre. */
export type Hull = readonly number[]

/** How far the drawn body reaches from its frame's centre along the unit
 * screen direction (nx, ny), spun by `rot`, mirrored when `flip`. */
export type Support = (rot: number, flip: boolean, nx: number, ny: number) => number

/** Alpha at or below this is not a body pixel (a soft edge's last fringe). */
const ALPHA_MIN = 8

/** Convex hull of a frame's opaque pixels (RGBA rows, `w` x `h` texels at
 * `res` texels per logical px), or undefined when nothing is opaque. */
export const hullOfPixels = (rgba: ArrayLike<number>, w: number, h: number, res = 1): Hull | undefined => {
  const pts: [number, number][] = []
  for (let y = 0; y < h; y++) {
    let l = -1
    let r = -1
    for (let x = 0; x < w; x++) {
      if (rgba[(y * w + x) * 4 + 3] <= ALPHA_MIN) continue
      if (l < 0) l = x
      r = x + 1
    }
    if (l >= 0) pts.push([l, y], [l, y + 1], [r, y], [r, y + 1])
  }
  if (pts.length === 0) return undefined
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const half = (from: readonly [number, number][]): [number, number][] => {
    const out: [number, number][] = []
    for (const p of from) {
      while (out.length > 1) {
        const [a, b] = [out[out.length - 2], out[out.length - 1]]
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break
        out.pop()
      }
      out.push(p)
    }
    out.pop()
    return out
  }
  return [...half(pts), ...half([...pts].reverse())].flatMap(([x, y]) => [(x - w / 2) / res, (y - h / 2) / res])
}

export const hullSupport =
  (hull: Hull): Support =>
  (rot, flip, nx, ny) => {
    // The direction turned back into the frame, instead of every point out.
    const u = (nx * Math.cos(rot) + ny * Math.sin(rot)) * (flip ? -1 : 1)
    const v = -nx * Math.sin(rot) + ny * Math.cos(rot)
    let best = -Infinity
    for (let i = 0; i < hull.length; i += 2) best = Math.max(best, hull[i] * u + hull[i + 1] * v)
    return best
  }

/** The same body drawn `sx`, `sy` times its size along its own axes, before
 * it is spun: a wreck buckled flat. */
export const scaledSupport =
  (s: Support, sx: number, sy: number): Support =>
  (rot, flip, nx, ny) => {
    const u = (nx * Math.cos(rot) + ny * Math.sin(rot)) * sx
    const v = (-nx * Math.sin(rot) + ny * Math.cos(rot)) * sy
    const len = Math.hypot(u, v)
    return len === 0 ? 0 : len * s(0, flip, u / len, v / len)
  }

/** A frame nobody can measure (procedural art): slamFx's body ellipse. */
export const ellipseSupport =
  (w: number, h: number): Support =>
  (rot, _flip, nx, ny) =>
    reachToWall(rot, w, h, nx, ny)

/** Reach of a posed body left, right, up and down from its centre. */
export interface Extent {
  l: number
  r: number
  u: number
  d: number
}

export const extentOf = (s: Support, rot: number, flip: boolean): Extent => ({
  l: s(rot, flip, -1, 0),
  r: s(rot, flip, 1, 0),
  u: s(rot, flip, 0, -1),
  d: s(rot, flip, 0, 1),
})

/** Where a lying body goes: `dx, dy` from where its track ends, the wall faces
 * around that place in world px (±Infinity: none near), and whether it `fits`
 * there clear of every solid tile. */
export interface Lie {
  dx: number
  dy: number
  fits: boolean
  w: number
  e: number
  n: number
  s: number
}

/** Furthest a body is moved, px: less than a tile, so never through a wall. */
const REACH = 28

/** Every whole-px move within REACH, nearest first; ties go up the list in a
 * fixed order. */
const MOVES: readonly (readonly [number, number])[] = (() => {
  const out: [number, number][] = []
  for (let y = -REACH; y <= REACH; y++) for (let x = -REACH; x <= REACH; x++) if (x * x + y * y <= REACH * REACH) out.push([x, y])
  return out.sort((a, b) => a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2 || a[1] - b[1] || a[0] - b[0])
})()

/** Height off the floor, px, at which a body in front of a north face starts to
 * come clear of it. */
const LAND = 16

/** Slack against float noise at a face, px. */
const EPS = 1e-6

/** The nearest place for a lying body whose track ends centred at (cx, cy). */
export const placeLying = (solid: IsSolid, cx: number, cy: number, b: Extent, tile: number): Lie => {
  const overlap = (x: number, y: number): number => {
    let area = 0
    for (let ty = Math.floor((y - b.u + EPS) / tile); ty * tile < y + b.d - EPS; ty++) {
      for (let tx = Math.floor((x - b.l + EPS) / tile); tx * tile < x + b.r - EPS; tx++) {
        if (!solid(tx, ty)) continue
        area += (Math.min(x + b.r, (tx + 1) * tile) - Math.max(x - b.l, tx * tile)) * (Math.min(y + b.d, (ty + 1) * tile) - Math.max(y - b.u, ty * tile))
      }
    }
    return area
  }
  let best: readonly [number, number] = MOVES[0]
  let least = Infinity
  for (const m of MOVES) {
    const a = overlap(cx + m[0], cy + m[1])
    if (a < least - EPS) {
      least = a
      best = m
      if (a === 0) break
    }
  }
  const fits = least === 0
  const x = cx + best[0]
  const y = cy + best[1]
  // The nearest face each way, over the rows (columns) the body lies across.
  const tx0 = Math.floor((x - b.l + EPS) / tile)
  const tx1 = Math.ceil((x + b.r - EPS) / tile) - 1
  const ty0 = Math.floor((y - b.u + EPS) / tile)
  const ty1 = Math.ceil((y + b.d - EPS) / tile) - 1
  const col = (tx: number): boolean => {
    for (let ty = ty0; ty <= ty1; ty++) if (solid(tx, ty)) return true
    return false
  }
  const row = (ty: number): boolean => {
    for (let tx = tx0; tx <= tx1; tx++) if (solid(tx, ty)) return true
    return false
  }
  return {
    dx: best[0],
    dy: best[1],
    fits,
    w: fits && col(tx0 - 1) ? tx0 * tile : -Infinity,
    e: fits && col(tx1 + 1) ? (tx1 + 1) * tile : Infinity,
    n: fits && row(ty0 - 1) ? ty0 * tile : -Infinity,
    s: fits && row(ty1 + 1) ? (ty1 + 1) * tile : Infinity,
  }
}

/** The body's centre this frame, held between the faces of its `lie`. `down`
 * is 0 standing to 1 lying: a standing body overlaps the wall behind it, as
 * everyone alive does, and comes clear as it tips. `air` is its height off the
 * floor in px: in the air it passes in front of a north wall's face, and a
 * slam presses it there; it comes clear of that face over the last of the fall. */
export const holdClear = (lie: Lie, x: number, y: number, b: Extent, down: number, air: number): { x: number; y: number } => {
  const k = down * down * (3 - 2 * down)
  if (!lie.fits) return { x: x + lie.dx * k, y: y + lie.dy * k }
  let ox = 0
  if (x - b.l < lie.w) ox = lie.w - (x - b.l)
  // Both at once only while it rocks between two close walls: split it.
  if (x + b.r > lie.e) ox = ox > 0 ? (lie.w + lie.e + b.l - b.r) / 2 - x : lie.e - (x + b.r)
  let oy = 0
  if (y - b.u < lie.n) oy = (lie.n - (y - b.u)) * (1 - Math.min(1, air / LAND))
  if (y + b.d > lie.s) oy = oy > 0 ? (lie.n + lie.s + b.u - b.d) / 2 - y : lie.s - (y + b.d)
  return { x: x + ox * k, y: y + oy * k }
}
