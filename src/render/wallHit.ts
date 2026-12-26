import type { TickEvents } from '../app/eventLog'
import type { Entity } from '../game/entity'
import { THROWN } from '../game/systems/combat'
import { SIM_DT, type EntityId, type SimEvent } from '../game/types'
import type { HitNews } from '../net/protocol/messages'
import { charFootPx } from './anim'
import { TILE_PX } from './art'
import { bodySeed, type IsSolid } from './displayBody'
import { burstBlocks, dustBlocks, FAN, type Block } from './slamFx'

/**
 * The living half of the wall slam (#173): a body that a blow has thrown at a
 * wall and that is still on its feet when it gets there. The sim stops it dead,
 * as it always has; here it is noticed, and drawn as a thing with some weight.
 *
 * Display only. What it takes to notice is read off the body itself, so a host
 * and a replay see it for themselves; a guest is told how hard a blow threw it, as
 * it is of a kill's, and works out the rest.
 * Pure numbers: motion.ts poses the body, sprites.ts draws the burst.
 */
export const WALL_HITS = true

/** Speeds in tiles a tick, distances in tiles, times in ticks since the contact. */
export const WALL_HIT = {
  /** Nearer the face than this is against it. The resolver leaves 1e-4 and the
   * wire rounds to a hundredth or two. */
  touch: 0.05,
  /** Into the wall slower than this is a touch, not a hit. */
  minSpeed: THROWN * SIM_DT,
  /** From here up there is a burst on the wall and dust at the feet. */
  hardSpeed: 0.2,
  /** The claws' full swing, a tile away: the squash is full here. */
  maxSpeed: 0.4,
  /** Share of its depth along the normal the body loses, at minSpeed .. maxSpeed. */
  squash: [0.12, 0.38],
  /** Share of the squash it spreads by across the normal. */
  spread: 0.4,
  /** Pressed flat for so long, then sprung back over so long. */
  hold: 2,
  spring: 7,
  /** Lean off a side wall at the top of the spring, radians, at a full squash. */
  recoil: 0.2,
  /** Off a wall above or below there is no leaning, seen from here: a step, px. */
  step: 3,
  /** And a body cannot be flattened towards us: it buckles, by so much of it. */
  upright: 0.7,
  /** One wall, one hit: a body pinned and shot does not flutter against it. */
  rearm: 14,
  /** A pose given up for a more important one is gone in this many ticks. */
  cut: 1,
  /** A guest sees a body ease up to a wall long after it hit it. It is there when
   * it is this near, and if it never gets that near in this many ticks, it is not. */
  near: 0.12,
  late: 12,
} as const

export interface WallHit {
  /** The tick it is seen to meet the wall: the one after the sim's step there,
   * for a body is drawn on its way through that step (sprites.ts). */
  at: number
  /** The wall's unit normal: out of the wall, along one axis. */
  nx: number
  ny: number
  /** Speed into the wall, tiles a tick. */
  speed: number
  /** Where the body was, tiles. */
  x: number
  y: number
  /** The tick the body had something more important to show. */
  cutAt?: number
}

export interface WallMemory {
  tick: number
  x: number
  y: number
  /** The sides it was against: bit 0 west, 1 east, 2 north, 3 south. */
  against: number
  /** The wall it is on its way into, by the word of the host (a guest). */
  due?: Due
  hit?: WallHit
}

const SIDES = [
  { bit: 1, nx: 1, ny: 0 },
  { bit: 2, nx: -1, ny: 0 },
  { bit: 4, nx: 0, ny: 1 },
  { bit: 8, nx: 0, ny: -1 },
] as const

/** A blow that threw a body, as the host tells it: from where, and how fast,
 * tiles a tick. */
export interface Shove {
  tick: number
  x: number
  y: number
  dx: number
  dy: number
}

/** A wall a body has been thrown at and is not seen to have reached yet. */
interface Due {
  tick: number
  bit: number
  nx: number
  ny: number
  speed: number
}

/** The throws the host has told of, in the ticks after `after` up to `upTo`: the
 * last of them for each body. On a host there are none, for it can see. */
export const shovesIn = (log: readonly TickEvents[], after: number, upTo: number): Map<EntityId, Shove> => {
  const out = new Map<EntityId, Shove>()
  for (const { tick, events } of log) {
    if (tick <= after || tick > upTo) continue
    for (const ev of events as readonly (SimEvent & HitNews)[]) {
      if (ev.type !== 'hit' || !Array.isArray(ev.shove)) continue
      const [vx, vy] = ev.shove
      if (Number.isFinite(vx) && Number.isFinite(vy)) out.set(ev.targetId, { tick, x: ev.x, y: ev.y, dx: vx * SIM_DT, dy: vy * SIM_DT })
    }
  }
  return out
}

/** Which walls a body is up against, squarely: the tile its middle faces is
 * wall. A corner that only clips its shoulder turns it aside, and is no slam. */
export const wallsAt = (solid: IsSolid, x: number, y: number, radius: number, touch: number = WALL_HIT.touch): number => {
  const r = radius + touch
  let out = 0
  for (const s of SIDES) if (solid(Math.floor(x - s.nx * r), Math.floor(y - s.ny * r))) out |= s.bit
  return out
}

/** Knockback fades by this much every tick (systems/movement.ts), after the
 * step it was good for. The speed left on a body is the next step's. */
const FADE = 0.6

/** The step that met the wall: a throw that has `left` tiles a tick in it now, and
 * went `far` tiles in its last `flew` ticks before the wall held it. How fast that
 * step was, and how many ticks ago. */
const replay = (left: number, far: number, flew: number): { speed: number; ago: number } => {
  let speed = left / FADE ** flew
  let gone = speed
  let ago = flew - 1
  for (; ago > 0 && gone < far - WALL_HIT.touch; ago--) {
    speed *= FADE
    gone += speed
  }
  return { speed, ago }
}

/** Nothing in the game throws a body faster than this, tiles a tick. */
const FASTEST = 1

/** The wall a shove ends at, if one stands in its way: the sim's own steps, taken
 * ahead of time. In so short a while nobody walks far enough to change it much. */
export const foresee = (solid: IsSolid, { tick, x, y, dx, dy }: Shove, radius: number): Due | undefined => {
  const from = wallsAt(solid, x, y, radius)
  const held = (v: number, neg: number, pos: number): number => (from & (v < 0 ? neg : pos) ? 0 : Math.max(-FASTEST, Math.min(FASTEST, v)))
  const at = { x, y }
  for (let [vx, vy] = [held(dx, 1, 2), held(dy, 4, 8)]; Math.hypot(vx, vy) >= WALL_HIT.minSpeed; vx *= FADE, vy *= FADE) {
    const n = Math.ceil(Math.max(Math.abs(vx), Math.abs(vy)) / WALL_HIT.touch)
    for (let i = 0; i < n; i++) {
      at.x += vx / n
      at.y += vy / n
      const against = wallsAt(solid, at.x, at.y, radius) & ~from
      let best: Due | undefined
      for (const { bit, nx, ny } of SIDES) {
        const speed = -(vx * nx + vy * ny)
        if (against & bit && speed >= WALL_HIT.minSpeed && speed > (best?.speed ?? 0)) best = { tick, bit, nx, ny, speed }
      }
      if (best) return best
    }
  }
  return undefined
}

/** Is this body doing something a slam must not be drawn over? */
const busy = (e: Entity, committed: boolean, tick: number): boolean => {
  const roll = e.playerCtl?.roll
  return committed || e.fx?.frozen !== undefined || e.playerCtl?.downed !== undefined || (roll !== undefined && tick < roll.untilTick)
}

/**
 * Watch one body for one tick. Call it every update; a second frame of the same
 * tick changes nothing. `committed` is whether it is winding up or landing a blow
 * of its own, `struckAt` the tick of the last blow it took, and `shove` what that
 * did to it, where that has to be told (a guest).
 *
 * A body met a wall if it is against one it was not against before, and a throw
 * was carrying it that way. The sim leaves the speed on a body the wall has
 * stopped, so on a host the throw can be run again from the blow (`replay`),
 * however many ticks a slow frame or a hitstop went by in. A guest is told of
 * the throw, works out where it ends, and waits for the body to be seen there.
 */
export const observeWallHit = (
  was: WallMemory | undefined,
  e: Entity,
  tick: number,
  solid: IsSolid,
  committed: boolean,
  struckAt?: number,
  shove?: Shove,
): WallMemory => {
  if (was !== undefined && tick === was.tick) return was
  const { x, y } = e.pos
  const against = wallsAt(solid, x, y, e.radius)
  // First seen, rewound, or gone too long to know how it got here.
  if (was === undefined || tick < was.tick || tick - was.tick > WALL_HIT.rearm) return { tick, x, y, against }

  const mem: WallMemory = { ...was, tick, x, y, against }
  const halted = busy(e, committed, tick)
  if (mem.hit) {
    if (tick - mem.hit.at >= WALL_HIT.rearm) delete mem.hit
    else if (halted && mem.hit.cutAt === undefined) mem.hit = { ...mem.hit, cutAt: tick }
  }
  if (shove) mem.due = foresee(solid, shove, e.radius)
  if (halted || mem.hit || (mem.due && tick - mem.due.tick > WALL_HIT.late)) delete mem.due
  if (halted || mem.hit) return mem

  if (mem.due) {
    if (!(wallsAt(solid, x, y, e.radius, WALL_HIT.near) & mem.due.bit)) return mem
    const { nx, ny, speed } = mem.due
    delete mem.due
    mem.hit = { at: tick + 1, nx, ny, speed, x, y }
    return mem
  }
  const n = tick - was.tick
  const flew = Math.min(n, Math.max(1, struckAt === undefined ? n : tick - struckAt))
  for (const s of SIDES) {
    if (!(against & s.bit) || was.against & s.bit) continue
    const into = (vx: number, vy: number): number => -(vx * s.nx + vy * s.ny)
    const { speed, ago } = replay(into(e.vel.x, e.vel.y) * SIM_DT, into(x - was.x, y - was.y), flew)
    if (speed < WALL_HIT.minSpeed || speed <= (mem.hit?.speed ?? 0)) continue
    mem.hit = { at: tick + 1 - ago, nx: s.nx, ny: s.ny, speed, x, y }
  }
  return mem
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

/** The squash at the moment of impact. */
export const wallHitAmp = (h: WallHit): number => {
  const { minSpeed, maxSpeed, squash } = WALL_HIT
  return squash[0] + (squash[1] - squash[0]) * clamp01((h.speed - minSpeed) / (maxSpeed - minSpeed))
}

/** Is this one hard enough to leave a mark on the air? */
export const isHard = (h: WallHit): boolean => h.speed >= WALL_HIT.hardSpeed

/** The hit's pose at view-time `t`: `q`, the share of its depth along the normal
 * the body has lost (below 0 it is stretched, springing back), and `off`, how
 * far it leans away from the wall, 0..1. Undefined before it and once it is over. */
export const wallHitPose = (h: WallHit, t: number): { q: number; off: number } | undefined => {
  const { hold, spring, cut } = WALL_HIT
  const s = t - h.at
  if (!(s >= 0) || s >= hold + spring) return undefined
  const left = h.cutAt === undefined ? 1 : 1 - clamp01((t - h.cutAt) / cut)
  if (left <= 0) return undefined
  const amp = wallHitAmp(h) * left
  if (s < hold) return { q: amp * (1 - (0.2 * s) / hold), off: 0 }
  const u = (s - hold) / spring
  return { q: 0.8 * amp * Math.cos(1.5 * Math.PI * u) * (1 - u), off: (amp / WALL_HIT.squash[1]) * Math.sin(Math.PI * Math.sqrt(u)) * (1 - u) }
}

/** A body as it is drawn, world px: from its middle to the edge that met the
 * wall, and from its feet to the top of it. */
export interface Drawn {
  half: number
  tall: number
}

/** Was the wall behind it, as we see it? Then so is what comes off the wall. */
export const isBehind = (h: WallHit): boolean => h.ny > 0

/** What a hard hit leaves on the air by tick `tick`, in world px: the dead slam's
 * own burst, on the wall where the body met it, and its dust at the feet. Empty
 * before the hit, after it, and for a hit that was not a hard one. */
export const wallHitBlocks = (h: WallHit, tick: number, id: number, { half, tall }: Drawn): Block[] => {
  const s = tick - h.at
  if (!isHard(h) || h.cutAt !== undefined || !(s >= 0)) return []
  const seed = bodySeed(id, h.x, h.y)
  const feetX = h.x * TILE_PX
  const feetY = charFootPx(h.y, TILE_PX)
  // Beside it, its edge; in front of it, the line its feet are at; behind it, its
  // outline from the shoulders up, for below that is floor.
  const x = feetX - h.nx * half
  const y = feetY - (h.ny < 0 ? 0 : tall / 2)
  const dust = dustBlocks(s, seed, feetX, feetY)
  if (!isBehind(h)) return [...dust, ...burstBlocks(s, seed, x, y, h.nx, h.ny, FAN.profile)]
  for (const b of burstBlocks(s, seed, x, y, h.nx, h.ny, FAN.ring)) {
    const dx = b.x + b.w / 2 - x
    const dy = b.y + b.h / 2 - y
    const far = Math.hypot(dx, dy)
    if (far >= 2 && dy <= far * 0.15) dust.push({ ...b, x: b.x + Math.round((dx / far) * half), y: b.y + Math.round((dy / far) * (tall / 2)) })
  }
  return dust
}
