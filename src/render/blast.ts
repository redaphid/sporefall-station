/**
 * A blast. It used to be a pale ball a third of a tile across, whatever had gone
 * off: you were hurt by the other two tiles of it.
 *
 * The first picture reaches exactly as far as the damage, and is held while the
 * blow lands. Then it breaks into lumps that turn to smoke from the middle out,
 * so the first thing you get back is who is still standing. It lies under
 * everybody, for the same reason. Walls do not stop it, because they do not.
 *
 * Procedural, like the fire and the cloud (phosphorFire.ts, sporeCloud.ts), and
 * neither: round and spiked, where fire stands up and spores lie low; amber, where
 * what goes on burning is green.
 */

import { Sprite, type Container } from 'pixi.js'
import { TILE_PX } from './art'
import { bakeClip, ClipBook, hash, screenAt, type ClipFrame, type Half } from './cellClips'

/** The one line to change to have the pack's drawn ball back ('ball'). */
export const BLAST_LOOK = 'burst' as 'burst' | 'ball'

const SMOKE = [0x2b2630, 0x4a424b, 0x6f6464] as const

/** THE tunable table, in tiles, world pixels and sim ticks. */
export const BLAST = {
  /** The radii it is drawn at. Any other is the nearest of these, scaled. */
  sizes: [1.3, 2.2],
  /** The tick each picture starts on, and the one it is all over on. */
  at: [0, 1, 2, 3, 5, 7, 9, 11, 13, 15],
  over: 18,
  /** Side of one of its pixels: the hi-res pack's character pixel. */
  px: 0.5,
  /** 0 is no pixel; three of smoke; red to white-hot; the floor it lights up. */
  tones: [0, ...SMOKE, 0x8f2f1c, 0xd9591c, 0xf59a2e, 0xffd76a, 0xfff6dc, 0xb3471d],
  /** The heat at which each tone gives way to the next. */
  heat: [0.12, 0.26, 0.36, 0.5, 0.66, 0.86, 1.06],
  bedAlpha: 0.5,
  /** Where its burning edge starts, of the radius. */
  rim: 0.94,
  smokeAlpha: 0.82,
  /** Spikes of the first picture, by size. */
  spikes: [13, 17],
  /** Lumps round the edge and nearer the middle, by size. */
  lumps: [
    [13, 6],
    [18, 9],
  ],
  /** How far smoke and fire are pulled out of round, of a lump. */
  ragged: 0.62,
  /** Embers thrown clear, by size. */
  embers: [9, 16],
  /** Bright blasts in any `per` ticks: the ones after that burn low. Ten going off
   * in a row is a fight, not a strobe. */
  bright: 2,
  per: 30,
  low: 0x9c6350,
} as const

const BED = BLAST.tones.length - 1
const [ORANGE, AMBER, YELLOW, WHITE] = [5, 6, 7, 8]
const TAU = Math.PI * 2
/** Lumps with their middles further down than this, of the radius, lap in front. */
const NEAR_SIDE = 0.5

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
/** Half the side of a picture at `level`, in its own pixels: the radius. */
const reachOf = (level: number): number => Math.round((BLAST.sizes[level] * TILE_PX) / BLAST.px)

/** The floor it lights up, by size: BED out to the edge, burning along it. The edge
 * is nibbled, never past the radius and back out to it every few pixels. */
const floors = new Map<number, Uint8Array>()
const floorOf = (level: number, R: number): Uint8Array => {
  const known = floors.get(level)
  if (known) return known
  const out = new Uint8Array((R * 2) ** 2)
  for (let y = 0, i = 0; y < R * 2; y++) {
    const dy = y + 0.5 - R
    for (let x = 0; x < R * 2; x++, i++) {
      const dx = x + 0.5 - R
      const d = Math.sqrt(dx * dx + dy * dy)
      if (d > R) continue
      if (d >= R - 3) {
        const along = (Math.atan2(dy, dx) + Math.PI) * R
        if (d > R - 3 * hash(level, 40_000 + Math.floor(along / 5)) * hash(level, 50_000 + Math.floor(along / 2))) continue
      }
      out[i] = d > BLAST.rim * R ? AMBER : BED
    }
  }
  floors.set(level, out)
  return out
}

/** The bang itself: white at the heart, spikes to the very edge, and the floor lit
 * up between them. */
const star = (tones: Uint8Array, level: number, R: number): void => {
  const n = BLAST.spikes[level]
  const floor = floorOf(level, R)
  for (let y = 0, i = 0; y < R * 2; y++) {
    const dy = y + 0.5 - R
    for (let x = 0; x < R * 2; x++, i++) {
      if (floor[i] === 0) continue
      const dx = x + 0.5 - R
      const angle = Math.atan2(dy, dx)
      const turn = ((angle / TAU + 1) % 1) * n + 0.3 * Math.sin(angle * 3 + level)
      const k = Math.floor(turn + n) % n
      const on = 1 - Math.abs(turn - Math.floor(turn) - 0.5) * 2
      const long = 0.74 + 0.26 * hash(level, 600 + k)
      // A spike is widest at the heart and comes to a point.
      const spike = 0.36 + (long - 0.36) * on ** 1.5
      const u = Math.hypot(dx, dy) / R + (screenAt(x, y) - 0.5) * 0.07
      tones[i] = u < 0.2 ? WHITE : u < spike * 0.62 ? YELLOW : u < spike * 0.85 ? AMBER : u < spike ? ORANGE : floor[i]
    }
  }
}

/** Smooth noise, -1 to 1, over the picture: two sizes of curl. Kept by size: it is
 * the same for every picture of the clip, which drifts across it. */
const curls = new Map<number, Float32Array>()
const curlOf = (level: number, R: number): Float32Array => {
  const known = curls.get(level)
  if (known) return known
  const out = new Float32Array((R * 2) ** 2)
  for (const [cell, amp, salt] of [[R * 0.17, 0.62, 1], [R * 0.075, 0.38, 2]]) {
    const knot = (cx: number, cy: number): number => hash(level * 10 + salt, 70_000 + cy * 257 + cx) * 2 - 1
    const ease = (v: number): number => v * v * (3 - 2 * v)
    for (let y = 0, i = 0; y < R * 2; y++) {
      const [cy, fy] = [Math.floor(y / cell), ease((y / cell) % 1)]
      let last = -1
      let [a, b, c, d] = [0, 0, 0, 0]
      for (let x = 0; x < R * 2; x++, i++) {
        const cx = Math.floor(x / cell)
        if (cx !== last) [a, b, c, d, last] = [knot(cx, cy), knot(cx + 1, cy), knot(cx, cy + 1), knot(cx + 1, cy + 1), cx]
        const fx = ease((x / cell) % 1)
        out[i] += amp * ((a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy)
      }
    }
  }
  curls.set(level, out)
  return out
}

interface Lump {
  x: number
  y: number
  size: number
  heat: number
  /** The share of it that has come apart. */
  gone: number
}

const lumpsAt = (level: number, R: number, t: number): Lump[] => {
  const out: Lump[] = []
  BLAST.lumps[level].forEach((n, ring) => {
    for (let k = 0; k < n; k++) {
      const h = (i: number): number => hash(level * 7 + ring, 100 + k * 8 + i)
      const angle = ((k + (h(0) - 0.5) * 0.6) / n) * TAU + ring
      const size = R * (ring === 0 ? 0.2 + 0.13 * h(1) : 0.24 + 0.1 * h(1))
      // The outer ring is thrown to the edge at once; the inner one follows it out,
      // and cools first: the middle is where you want to see again.
      const flung = 1 - (1 - clamp01((t + 1) / 4)) ** 2
      const far = ring === 0 ? (R - size) * (0.72 + 0.28 * flung) : R * (0.2 + 0.32 * flung)
      const cooled = clamp01((t - (ring === 0 ? 1.2 : 0.2) - h(2) * 1.5) / (ring === 0 ? 8 : 5))
      const old = clamp01((t - (ring === 0 ? 5.5 : 3.5) - h(3) * 5) / (ring === 0 ? 8 : 5))
      out.push({
        x: R + Math.cos(angle) * far,
        y: R + Math.sin(angle) * far - old * R * 0.1,
        size: size * (1 - 0.5 * old),
        heat: 0.8 - 0.8 * cooled,
        gone: old,
      })
    }
  })
  return out
}

/** One lump of fire or smoke, over whatever of the others it stands higher than.
 * A call of its own for every lump, and not one long loop: a browser runs a function
 * slowly until it has been called a few times, and this one is needed in a hurry. */
const rollLump = (l: Lump, R: number, drift: number, curl: Float32Array, top: Float32Array, tones: Uint8Array): void => {
  const w = R * 2
  const [left, right] = [Math.max(0, Math.floor(l.x - l.size)), Math.min(w, l.x + l.size)]
  const hot = Math.min(1, l.heat / 0.3)
  for (let y = Math.max(0, Math.floor(l.y - l.size)); y < Math.min(w, l.y + l.size); y++) {
    const ny = (y + 0.5 - l.y) / l.size
    const across = R * R - (y + 0.5 - R) ** 2
    const swirl = ((y + drift) % w) * w
    for (let x = left; x < right; x++) {
      const nx = (x + 0.5 - l.x) / l.size
      const pull = curl[swirl + x]
      const flat = nx * nx + ny * ny + pull * BLAST.ragged
      if (flat >= 1 || (x + 0.5 - R) * (x + 0.5 - R) >= across) continue
      const round = Math.sqrt(1 - Math.max(0, flat))
      const i = y * w + x
      const near = round * l.size
      if (near <= top[i]) continue
      const dither = screenAt(x, y)
      if (l.gone > 0 && l.gone * 1.1 > dither * 0.8 + round * 0.35) continue
      top[i] = near
      // Fire is hot in the belly; smoke is lit from above, like everyone here.
      const glow = (round - 0.55) * 0.62
      const lamp = 0.04 + round * 0.2 - nx * 0.05 - ny * 0.11 - pull * 0.16
      const v = l.heat + glow * hot + lamp * (1 - hot) + (dither - 0.5) * 0.08
      let tone = 1
      while (tone <= BLAST.heat.length && v > BLAST.heat[tone - 1]) tone++
      tones[i] = tone
    }
  }
}

/** Rasterize picture `f` of one half of a blast of BLAST.sizes[level]. It is as wide
 * as the blast: its edge is where the damage stops. */
export const blastFrame = (level: number, f: number, half: Half): ClipFrame => {
  const R = reachOf(level)
  const [w, t] = [R * 2, BLAST.at[f]]
  const tones = new Uint8Array(w * w)
  const frame = { w, h: w, midX: R, midY: R, tones }
  if (t === 0) {
    if (half === 'behind') star(tones, level, R)
    return frame
  }

  // The lit floor shrinks back to the edge and is out by the time there is smoke.
  const lit = half === 'behind' ? 1 - t / 5 : 0
  if (lit > 0) {
    const floor = floorOf(level, R)
    for (let y = 0, i = 0; y < w; y++) for (let x = 0; x < w; x++, i++) if (lit > screenAt(x, y)) tones[i] = floor[i]
  }

  const top = new Float32Array(w * w).fill(-1)
  const curl = curlOf(level, R)
  const drift = Math.round(t * 1.5)
  for (const l of lumpsAt(level, R, t)) {
    if (l.gone >= 1 || (l.y > R * (1 + NEAR_SIDE)) !== (half === 'front')) continue
    rollLump(l, R, drift, curl, top, tones)
  }

  for (let k = 0; half === 'front' && k < BLAST.embers[level]; k++) {
    const h = (i: number): number => hash(level, 900 + k * 4 + i)
    const u = t / (8 + 7 * h(2))
    if (u >= 1) continue
    const [angle, far] = [((k + h(0)) / BLAST.embers[level]) * TAU, R * (0.3 + 0.62 * (1 - (1 - u) ** 2)) * (0.75 + 0.25 * h(1))]
    const [x, y] = [Math.round(R + Math.cos(angle) * far), Math.round(R + Math.sin(angle) * far)]
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) tones[(y + dy) * w + x + dx] = u < 0.35 ? YELLOW : u < 0.7 ? AMBER : ORANGE
  }
  return frame
}

/** The same pictures again in another colour: only the colouring is done twice. */
const drawn = new Map<string, ClipFrame>()
const drawnOnce = (level: number, f: number, half: Half): ClipFrame => {
  const key = `${level} ${f} ${half}`
  const known = drawn.get(key) ?? blastFrame(level, f, half)
  drawn.set(key, known)
  return known
}

/** `a`, `share` of the way to `b`. */
const mix = (a: number, b: number, share: number): number =>
  [16, 8, 0].reduce((out, bit) => out | (Math.round(((a >> bit) & 255) * (1 - share) + ((b >> bit) & 255) * share) << bit), 0)

/** The tones of a blast that carries an element, out of that element's one colour:
 * as hot in the middle as any, and its smoke is stained. */
export const blastTones = (element?: number): readonly number[] => {
  if (element === undefined) return BLAST.tones
  const [dark, light] = [(share: number) => mix(element, 0x120c14, share), (share: number) => mix(element, 0xffffff, share)]
  return [0, ...SMOKE.map((c) => mix(c, element, 0.22)), dark(0.55), dark(0.25), element, light(0.55), light(0.9), dark(0.4)]
}

const SMOKY = { 1: BLAST.smokeAlpha, 2: BLAST.smokeAlpha, 3: BLAST.smokeAlpha, [BED]: BLAST.bedAlpha }
/** A book of pictures to a colour, by element colour: the plain one from the start,
 * the others from the first blast of their kind. */
const books = new Map<number | undefined, ClipBook>()
const bookOf = (element?: number): ClipBook => {
  const known = books.get(element)
  if (known) return known
  const tones = blastTones(element)
  const book = new ClipBook({
    variants: BLAST_LOOK === 'burst' ? 1 : 0,
    frames: BLAST.at.length,
    levels: BLAST.sizes.length,
    once: true,
    bake: (_, f, half, level) => bakeClip(drawnOnce(level, f, half), tones, 'blast', SMOKY),
  })
  book.open()
  // What every picture is cut from, while the floor is loading and not after.
  BLAST.sizes.forEach((_, level) => {
    floorOf(level, reachOf(level))
    curlOf(level, reachOf(level))
  })
  books.set(element, book)
  return book
}

/** Which picture shows `age` ticks in, or -1 once it is over. */
export const blastPicture = (age: number): number => (age >= BLAST.over ? -1 : BLAST.at.filter((t) => t <= Math.max(0, age)).length - 1)

/** Which of BLAST.sizes a blast of `radius` is drawn from: the nearest, as a share. */
export const blastSize = (radius: number): number => {
  const off = (s: number): number => Math.abs(Math.log(radius / s))
  return BLAST.sizes.reduce((best, s, i) => (off(s) < off(BLAST.sizes[best]) ? i : best), 0)
}

interface Live {
  halves: Record<Half, Sprite>
  radius: number
  book: ClipBook
  /** The tick its first picture was shown on, moved on by every tick it was held. */
  start: number
}

/** The blasts going off, among the actors. */
export class BlastLayer {
  private live: Live[] = []
  /** Ticks at which one went off bright. */
  private bright: number[] = []
  private last = 0

  constructor(private readonly root: Container) {
    bookOf()
  }

  /** Its pictures, for whoever bakes them ahead. */
  get books(): ClipBook[] {
    return [...books.values()]
  }

  /** One at (x, y), in tiles, that hurts out to `radius`. `element`: the colour of
   * the element it carries. */
  spawn(x: number, y: number, radius: number, tick: number, element?: number): void {
    if (BLAST_LOOK !== 'burst' || !(radius > 0)) return
    this.bright = this.bright.filter((t) => Math.abs(tick - t) < BLAST.per)
    const low = this.bright.length >= BLAST.bright
    if (!low) this.bright.push(tick)
    const one = (z: number): Sprite => {
      const s = new Sprite()
      s.anchor.set(0.5)
      s.position.set(Math.round(x * TILE_PX), Math.round(y * TILE_PX))
      s.zIndex = z
      if (low) s.tint = BLAST.low
      return this.root.addChild(s)
    }
    const mirror = hash(Math.floor(x) * 97 + Math.floor(y), 77) < 0.5
    const halves = { behind: one(y - radius), front: one(y + radius * NEAR_SIDE) }
    const b: Live = { halves, radius, book: bookOf(element), start: tick }
    this.live.push(b)
    this.show(b, 0, mirror)
    for (const s of Object.values(halves)) if (mirror) s.scale.x *= -1
  }

  /** A frame of the world held still for a heavy blow: the blast is held with it,
   * and goes on from the same picture. */
  hold(tick: number): void {
    for (const b of this.live) b.start += Math.max(0, tick - Math.max(this.last, b.start))
    this.last = tick
  }

  /** `cut`: another world, floor or an earlier tick. */
  update(tick: number, cut: boolean): void {
    if (cut) this.clear()
    this.last = tick
    this.live = this.live.filter((b) => {
      const f = blastPicture(tick - b.start)
      if (f >= 0) this.show(b, f, b.halves.behind.scale.x < 0)
      else this.drop(b)
      return f >= 0
    })
  }

  private show(b: Live, f: number, mirror: boolean): void {
    for (const half of ['behind', 'front'] as const) {
      const s = b.halves[half]
      // This very picture, drawn now if it has to be. A book lends whatever is
      // nearest round the loop, and what comes after the last of a blast is the
      // flash: it would go off twice.
      s.texture = b.book.exact(0, f, half, blastSize(b.radius))
      // By the picture it was lent, whatever size that is: the edge is the reach.
      const k = (b.radius * TILE_PX * 2) / s.texture.orig.width
      s.scale.set(mirror ? -k : k, k)
    }
  }

  private drop(b: Live): void {
    for (const s of Object.values(b.halves)) {
      this.root.removeChild(s)
      s.destroy()
    }
  }

  private clear(): void {
    for (const b of this.live) this.drop(b)
    this.live = []
    this.bright = []
  }
}
