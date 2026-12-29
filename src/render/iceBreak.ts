/**
 * ICE BREAKS LIKE ICE. A frozen body takes the blow five times over, and what dies of
 * that dies as ice (combat.ts, `shatter`): it leaves pieces and no corpse. For a year the
 * screen showed a wet coat falling over.
 *
 * The pieces are cut from the frame the body was frozen in: a big one leaves big ones, a thin one
 * leaves legs. They are ice all through, a light body's a little lighter: nobody finds a
 * face on the floor.
 *
 * Two pure halves, no pixi, display only (the sim swept the body on the tick it died):
 *
 * - `piecesOf` cuts the pixels of a frame along cracks.
 * - `flightOf` throws each piece once, at whole sim ticks, away from the blow, and
 *   `pieceAt` reads that at any moment: the same on every phone, at every frame rate.
 */

import { CHAR_FOOT_OFFSET } from './anim'
import type { IsSolid } from './displayBody'
import { hash } from './skidDust'

/** Distances in tiles unless marked px, time in sim ticks. */
export const ICE = {
  /** How many pieces, and the art pixels that make one more. */
  pieces: { min: 8, max: 12, px: 70 },
  /** What flies off one who only loses the ice: how far a chip reaches, in art pixels, and how many. */
  chips: { reach: 4.6, most: 9 },
  /** It stands there, cracked, for so long: the eye has to see what breaks. */
  cracked: 2,
  /** Then it flies and skids; it lies until `lies`, and is gone at `ends`. */
  flies: 28,
  lies: 54,
  ends: 64,
  /** Tiles a tick, along the blow and out from the middle of the body. */
  push: { min: 0.035, max: 0.09 },
  burst: 0.07,
  lift: { min: 0.02, max: 0.075 },
  gravity: 0.02,
  /** What is left of its way each tick once it lies on the floor. */
  skid: 0.72,
} as const

/** From the dark side of a piece to its light one, then the edge it broke at. Cold, and
 * of no other thing in the game: a round is brighter, and loot does not come in blue-grey. */
export const ICE_TONES = [0x2c5a7c, 0x4d8db3, 0x7dbbd8, 0xb0dff0] as const
export const ICE_EDGE = 0xeafaff
/** Its outline, for a snow-white floor. */
export const ICE_INK = 0x14324a

/** A frame's pixels, `grid` of them to a pixel of the art. */
export interface Pixels {
  data: Uint8Array | Uint8ClampedArray
  w: number
  h: number
}

/** One piece: its own small picture, and where it sat in the body's, in art pixels. */
export interface IcePiece {
  left: number
  top: number
  w: number
  h: number
  /** Tone per art pixel: 0 is nothing, 1-4 `ICE_TONES`, 5 the edge, 6 the ink. */
  tones: Uint8Array
}

/** Cut the frame up. `size` is how many art pixels wide it is drawn; `flip`, that it is
 * drawn looking the other way (the light on the pieces is not to turn with it).
 *
 * A blast in a cold room breaks two dozen in one tick, so this is plain loops over one
 * grid with a rim of nothing round it, and no pixel is looked at in more than a few. */
export const piecesOf = (frame: Pixels, size: number, seed: number, flip = false): IcePiece[] => {
  const g = frame.w / size
  const high = Math.round(frame.h / g)
  const row = size + 2
  const light = new Uint8Array(row * (high + 2))
  /** Whose each pixel is: the number of a piece, from 1. */
  const owner = new Uint8Array(row * (high + 2))
  const solid: number[] = []
  for (let y = 0; y < high; y++)
    for (let x = 0; x < size; x++) {
      const i = (Math.floor((y + 0.5) * g) * frame.w + Math.floor(((flip ? size - 1 - x : x) + 0.5) * g)) * 4
      if (frame.data[i + 3] < 128) continue
      const p = (y + 1) * row + x + 1
      light[p] = frame.data[i] * 0.3 + frame.data[i + 1] * 0.59 + frame.data[i + 2] * 0.11
      solid.push(p)
    }
  if (solid.length === 0) return []
  const { min, max, px } = ICE.pieces
  const n = Math.min(solid.length, Math.max(min, Math.min(max, Math.round(solid.length / px))))

  // Where the cracks run: every pixel belongs to the nearest of `n` middles, and each middle
  // is the one of a few throws that lies farthest from those before it.
  const mx: number[] = []
  const my: number[] = []
  for (let i = 0; i < n; i++) {
    let far = -1
    for (let k = 0; k < 6; k++) {
      const p = solid[Math.floor(hash(seed, i, k) * solid.length)]
      const [x, y] = [p % row, Math.floor(p / row)]
      let d = 1e6
      for (let m = 0; m < i; m++) d = Math.min(d, (mx[m] - x) ** 2 + (my[m] - y) ** 2)
      if (d > far) [far, mx[i], my[i]] = [d, x, y]
    }
  }
  for (const p of solid) {
    const x = p % row
    const y = (p - x) / row
    let near = Infinity
    for (let i = 0; i < n; i++) {
      const d = (mx[i] - x) * (mx[i] - x) + (my[i] - y) * (my[i] - y)
      if (d < near) {
        near = d
        owner[p] = i + 1
      }
    }
  }
  const lumps = lumpsOf(owner, solid, row, n)

  const out: IcePiece[] = []
  lumps.forEach((mine, i) => {
    if (mine.length < 4) return
    let [left, top, right, foot, sum] = [row, high + 2, 0, 0, 0]
    for (const p of mine) {
      const x = p % row
      const y = (p - x) / row
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      foot = Math.max(foot, y)
      sum += light[p]
    }
    const w = right - left + 1
    const tones = new Uint8Array(w * (foot - top + 1))
    const pale = sum / mine.length > 115 ? 1 : 0
    // One facet: light from above on the left, split along a line of its own.
    const turn = (hash(seed, i, 40) - 0.5) * 0.9
    const me = i + 1
    for (const p of mine) {
      const x = p % row
      const y = (p - x) / row
      const side = (x - mx[i]) * (0.7 + turn) + (y - my[i]) * (0.7 - turn)
      const tone = 2 + (side < -1 ? 1 : side > 1.5 ? -1 : 0) + pale
      tones[(y - top) * w + x - left] = owner[p + row] !== me || owner[p + 1] !== me ? 6 : owner[p - row] !== me || owner[p - 1] !== me ? 5 : tone
    }
    out.push({ left: left - 1, top: top - 1, w, h: foot - top + 1, tones })
  })
  return out
}

/** Whoever is too tough to break loses only the ice they stood in: chips off the rim of the
 * same pieces, the farthest out of each, and the body goes on whole. */
export const chipsOf = (pieces: readonly IcePiece[]): IcePiece[] => {
  const { reach, most } = ICE.chips
  const out: IcePiece[] = []
  if (pieces.length === 0) return out
  const left = Math.min(...pieces.map((p) => p.left))
  const right = Math.max(...pieces.map((p) => p.left + p.w))
  const top = Math.min(...pieces.map((p) => p.top))
  const foot = Math.max(...pieces.map((p) => p.top + p.h))
  const [mx, my] = [(left + right) / 2, (top + foot) / 2]
  for (const p of pieces) {
    let far = -1
    let [cx, cy] = [0, 0]
    p.tones.forEach((tone, k) => {
      const [x, y] = [k % p.w, Math.floor(k / p.w)]
      const d = tone ? (p.left + x - mx) ** 2 + (p.top + y - my) ** 2 : -1
      if (d > far) [far, cx, cy] = [d, x, y]
    })
    // As much of it as lies within `reach` of a place a little way in from that tip.
    cx = Math.round(cx + (p.w / 2 - cx) * 0.45)
    cy = Math.round(cy + (p.h / 2 - cy) * 0.45)
    const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= p.w || y >= p.h || Math.hypot(x - cx, y - cy) > reach ? 0 : p.tones[y * p.w + x])
    const [x0, y0] = [Math.max(0, cx - Math.floor(reach)), Math.max(0, cy - Math.floor(reach))]
    const w = Math.min(p.w, cx + Math.floor(reach) + 1) - x0
    const h = Math.min(p.h, cy + Math.floor(reach) + 1) - y0
    const tones = new Uint8Array(w * h)
    let size = 0
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const [px, py] = [x0 + x, y0 + y]
        const tone = at(px, py)
        if (!tone) continue
        size++
        tones[y * w + x] = !at(px, py + 1) || !at(px + 1, py) ? 6 : !at(px, py - 1) || !at(px - 1, py) ? 5 : Math.min(4, Math.max(2, tone))
      }
    if (size >= 6) out.push({ left: p.left + x0, top: p.top + y0, w, h, tones })
  }
  return out.slice(0, most)
}

/** What holds together of each piece: feelers and straps a pixel wide are dust, and so is
 * whatever hangs on by nothing else. The largest lump of each is left, and in `owner` too. */
const lumpsOf = (owner: Uint8Array, solid: readonly number[], row: number, n: number): number[][] => {
  const firm = new Uint8Array(owner.length)
  for (const p of solid) {
    const o = owner[p]
    if (owner[p + 1] === o && owner[p + row] === o && owner[p + row + 1] === o) firm[p] = firm[p + 1] = firm[p + row] = firm[p + row + 1] = o
  }
  const best: number[][] = Array.from({ length: n }, () => [])
  for (const first of solid) {
    const o = firm[first]
    if (!o) continue
    firm[first] = 0
    const got = [first]
    for (let i = 0; i < got.length; i++)
      for (const q of [got[i] - 1, got[i] + 1, got[i] - row, got[i] + row])
        if (firm[q] === o) {
          firm[q] = 0
          got.push(q)
        }
    if (got.length > best[o - 1].length) best[o - 1] = got
  }
  for (const p of solid) owner[p] = 0
  best.forEach((mine, i) => mine.forEach((p) => (owner[p] = i + 1)))
  return best
}

/** Where a piece is: its middle, on the floor (tiles), how high over it, and how far turned. */
export interface PiecePose {
  x: number
  y: number
  z: number
  rot: number
}

export interface Blow {
  /** Which way it shoved, as a unit vector: absent when nothing did. */
  dx?: number
  dy?: number
  /** 0..1 */
  force: number
}

/** Where a piece sat in the body: across from the feet, above them, and how far it reaches. */
export interface Seat {
  ox: number
  oz: number
  r: number
}

/** Where a piece is, `t` ticks after the blow. */
export type Flight = (t: number) => PiecePose

/** One piece's flight. It is worked out tick by tick as somebody asks for it, for on the
 * tick of a blast there is enough to do. No part of it comes to lie over a wall. */
export const flightOf = (feet: { x: number; y: number }, { ox, oz, r: reach }: Seat, blow: Blow, seed: number, i: number, solid: IsSolid, still = false): Flight => {
  const r = (k: number): number => hash(seed, i, 60 + k)
  // Whatever sat low lies nearer, whatever sat high farther up the screen or down it.
  const lane = (r(0) - 0.5) * 0.8
  const wall = (x: number, y: number): boolean => solid(Math.floor(x), Math.floor(y + CHAR_FOOT_OFFSET)) // bodies are drawn so far below where they stand
  const free = (x: number, y: number): boolean => !wall(x - reach, y - reach) && !wall(x + reach, y - reach) && !wall(x - reach, y + reach) && !wall(x + reach, y + reach)
  /** The free place nearest to this one: towards the body, then up or down the floor. */
  const near = (x: number, y: number): { x: number; y: number } => {
    for (let k = 0; k <= 20; k++)
      for (const at of k ? [y - k / 20, y + k / 20] : [y]) for (let j = 0; j <= 4; j++) if (free(x + ((feet.x - x) * j) / 4, at)) return { x: x + ((feet.x - x) * j) / 4, y: at }
    return feet
  }
  if (still) {
    // A steady picture: nothing flies. They lie about the place it stood.
    const there: PiecePose = { ...near(feet.x + ox * 1.6, feet.y + lane), z: 0, rot: Math.round(r(1) * 4 - 2) * (Math.PI / 4) }
    return () => there
  }
  const push = ICE.push.min + (ICE.push.max - ICE.push.min) * blow.force * (0.45 + 0.55 * r(2))
  let vx = (blow.dx ?? 0) * push + (ox * 2.2 + (r(3) - 0.5) * 0.6) * ICE.burst
  let vy = (blow.dy ?? 0) * push + lane * 2 * ICE.burst
  let vz = ICE.lift.min + (ICE.lift.max - ICE.lift.min) * r(4)
  const spin = ((r(5) - 0.5) * 2 * Math.PI) / 9
  const last = ICE.cracked + ICE.flies
  const poses: PiecePose[] = [{ x: feet.x + ox, y: feet.y, z: oz, rot: 0 }]
  const to = (k: number): PiecePose => {
    while (poses.length <= k) {
      const t = poses.length - 1
      let { x, y, z, rot } = poses[t]
      if (t >= ICE.cracked) {
        // Off the wall it was frozen against, before it comes down.
        if (t === ICE.cracked) ({ x, y } = near(x, y))
        // It never enters a wall; it stops there and drops.
        if (free(x + vx, y)) x += vx
        else vx = 0
        if (free(x, y + vy)) y += vy
        else vy = 0
        if (z > 0 || vz > 0) {
          z = Math.max(0, z + vz)
          vz = z > 0 ? vz - ICE.gravity : 0
          rot += spin
        } else {
          vx *= ICE.skid
          vy *= ICE.skid
          rot += spin * 0.25 * (1 - t / last)
        }
      }
      poses.push({ x, y, z, rot })
    }
    return poses[k]
  }
  return (t) => {
    const k = Math.max(0, Math.min(last, Math.floor(t)))
    const f = Math.max(0, Math.min(1, t - k))
    if (f === 0 || k === last) return to(k)
    const [a, b] = [to(k), to(k + 1)]
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f, rot: a.rot + (b.rot - a.rot) * f }
  }
}

/** How much of it is still there: it lies, and then it is water. */
export const iceAlpha = (t: number): number => Math.max(0, Math.min(1, (ICE.ends - t) / (ICE.ends - ICE.lies)))
