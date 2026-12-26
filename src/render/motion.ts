/**
 * Procedural character MOTION — layer 2 of the animation system. Small,
 * mobile-cheap transform offsets (position/rotation/scale/alpha) composed onto
 * the sprite each frame, so even 2-frame art feels alive: movement lean,
 * walk bob, attack lunge, hurt flinch, post-roll landing squash, death
 * fall+fade, idle breathing.
 *
 * Pure math: everything derives from the animation state (animState.ts), the
 * continuous view-time t (sim tick + interpolation alpha — the same clock the
 * existing juice/bob uses), and the entity's own fields. No pixi, no DOM, no
 * wall clock, no randomness — deterministic and unit-testable.
 *
 * Composition contract (sprites.ts): offsets apply around the character's
 * FEET anchor (0.5, 1), so scale squash compresses the body DOWNWARD onto the
 * planted feet and rotation topples around them. `dx/dy` are world-pixel
 * offsets added after feet anchoring; `sx/sy` multiply the base scale (the
 * facing mirror's sign composes outside); `rot` adds to sprite rotation in
 * parent space (visually identical whether or not the sprite is mirrored);
 * `alpha` multiplies the sprite alpha. Only the deliberate hop components
 * (walk bob, waddle rise, attack lunge) and the slides along the floor (the
 * skid, a committed blow) ever move `dy` — every other state keeps dy = 0 so the feet never leave the
 * ground.
 *
 * That last sentence holds for `stride`, which is every character with legs and
 * the default for anything not listed in LOCOMOTION. It is deliberately NOT true
 * of `hover`, whose whole job is to keep the body off the floor — see
 * LocomotionStyle below. Read "feet never leave the ground" as a statement about
 * bodies that have feet, not as a global invariant of this module.
 *
 * The walk bob, idle breath, hover float and pulse are CYCLES, standing in for
 * frames the art does not have. When a pack draws a state itself (an 8-frame
 * walk cycle, a drone's drawn hover, a drawn death), the frames carry that
 * motion and its procedural twin stays off (`drawn`): two unsynchronised bobs
 * beat against each other, and two falls on one body read as a glitch. So a
 * drawn loop drops its cycle, a drawn death keeps the fade but drops the
 * topple, and a drawn attack keeps only a fraction of the lunge. Lean, the hurt
 * flinch and the landing squash respond to what the sim did and always apply.
 * The drawn-only one-shots (draw, fidget) exist only as frames and add nothing.
 */

import type { AnimStateName } from './animState'
import { STATE_TICKS } from './animState'
import { walkBob } from './anim'
import { SNAP, snapStretch, type Snap } from './alertSnap'
import { WALL_HIT, wallHitPose, type WallHit } from './wallHit'

/** Which way a body topples when it dies: +1 clockwise, fixed per entity. */
export const toppleSide = (id: number): 1 | -1 => (id % 2 === 0 ? 1 : -1)

/** THE tunable table. Amplitudes are deliberately subtle — px are world
 * pixels on the 48px character canvas, rotations radians, times sim ticks. */
export const MOTION = {
  /** Vertical walk hop (reuses anim.walkBob): |dy| ≤ amp px. */
  walkBob: { amp: 1.5 },
  /** Lean into horizontal heading while walking: rot = clamp(vx/ref)·rad. */
  lean: { rad: 0.09, refSpeed: 3 },
  /** Idle breathing: sy pulses ±amp around 1, freq in rad/tick. */
  breathe: { amp: 0.012, freq: 0.16 },
  /** Attack: brief forward lunge along facing, peak px at mid-window. A drawn
   * attack clip carries its own strike, so only `drawnScale` of it remains. */
  attackLunge: { px: 3.5, drawnScale: 0.3 },
  /** Hurt: decaying sideways shudder, freq in rad/tick. */
  hurtFlinch: { px: 2.5, freq: 2.4 },
  /** Post-roll landing squash: sy dips −amount, sx bulges +amount, then eases
   * out over `ticks` after the roll window ends. */
  landSquash: { amount: 0.14, ticks: 5 },
  /** Death: topple to ±rot around the feet while fading alpha 1 → 0. */
  deathFall: { rot: Math.PI / 2 },
  /** HOVER locomotion: continuous vertical float, idle and moving alike. Larger
   * than walkBob because it is the character's whole read — a drone that does
   * not visibly hover just looks like a static sprite sliding along the floor. */
  hover: { amp: 2.2, freq: 0.11, movingScale: 1.35 },
  /** PULSE locomotion: volume-ish-preserving radial breath (sx up as sy down).
   * Never touches dy — a sac sitting on the ground stays on the ground. */
  pulse: { amp: 0.06, freq: 0.13, movingScale: 1.6 },
  /** WADDLE locomotion: short legs, so the gait reads as the whole body rocking
   * over each foot in turn (rot ±rad around the feet) and rising up to `rise` px
   * over the planted one. One rock left and right is two steps. */
  waddle: { rad: 0.13, freq: 0.4, rise: 1 },
  /** SKID to a stop (the Flashback in-between): the sim halts dead, but the
   * display body slides on `slide` px past the stop over `slideRise` ticks and
   * eases back onto the sim position by `slideTicks`, while it leans back
   * against the run (up `rise` ticks, held `hold`, settled by `ticks`) and
   * braces. `rad` is the full lean of a profile stop (13.75°, scaled by the
   * sideways part of the run); `squash` the brace of any stop, plus `braceNS`
   * for the up/down-screen part, where a lean cannot show and the knee-bend is
   * the read. A skid cut short (the body moves, swings or is hit) fades over
   * `cutTicks` instead of snapping. `gain` scales the whole move per legged
   * style: a mite's stubby legs skid smaller. */
  skid: {
    rad: 0.24,
    squash: 0.05,
    braceNS: 0.11,
    slide: 2.5,
    slideRise: 2.5,
    slideTicks: 8,
    rise: 2,
    hold: 2,
    ticks: 9,
    cutTicks: 3,
    gain: { stride: 1, waddle: 0.6 },
  },
  /** A COMMITTED BLOW (animState windup, attack with `blow`, recover): weight
   * back and head down, a growing tremble, a last coil; then the spring; then a
   * sag. `*Rad` tips the nose down in profile and `*NS` is the crouch that
   * stands in for it up and down screen, where a tip cannot show. Pixels are
   * world px along the facing. Tuned by eye at 1x and 4x. */
  windup: {
    back: 5,
    backTicks: 6,
    coil: 2.5,
    coilTicks: 5,
    rad: 0.13,
    squash: 0.08,
    squashNS: 0.1,
    coilSquash: 0.07,
    tremble: [0.3, 1.5],
    trembleFreq: 2.8,
    /** Hoof strikes, ticks into the wind-up: the body stamps and throws dust
     * back (windupFx.ts). */
    paws: [4, 10, 16],
    pawTicks: 4,
    pawRad: 0.06,
    pawSquash: 0.05,
  },
  blow: { px: 8, riseTicks: 1.5, stretch: 0.1, settle: 4 },
  recover: { fwd: 4, rad: 0.19, squash: 0.16, squashNS: 0.08, heave: 0.07, heaveFreq: 0.6, riseTicks: 5 },
} as const

/** How a character's body carries itself. The 48px canvas is the reason this
 * exists: a limb is 1–2px there, so articulating legs is mush, while moving the
 * WHOLE sprite reads cleanly. Rather than draw walk frames a body plan does not
 * have, pick the transform that matches how the thing actually moves.
 *
 * - `stride` — feet on the ground: walk bob + lean, idle breathe. The default,
 *   and the only style that assumes legs.
 * - `hover`  — never touches the floor: continuous float in every state. Feet
 *   deliberately DO leave the ground; that is the point.
 * - `pulse`  — grounded but boneless: radial breath, no vertical travel.
 * - `waddle` — a stride on legs too short to read: the body rocks side to side
 *   with each step instead of bobbing. Leans and breathes like `stride`. */
export type LocomotionStyle = 'stride' | 'hover' | 'pulse' | 'waddle'

/** Locomotion per drawn body, keyed by ART KIND (ArtRegistry.artKind), not by
 * sim archetype: the swampspace `warden` is a spore-drone, the settlement `warden` is a
 * human. Anything absent is `stride`, so adding a character never silently
 * changes how it moves — you opt in. */
export const LOCOMOTION: ReadonlyMap<string, LocomotionStyle> = new Map([
  ['spore-drone', 'hover'],
  ['brood-sac', 'pulse'],
  ['sporeling-mite', 'waddle'],
])

export const locomotionFor = (kind: string | undefined): LocomotionStyle =>
  (kind === undefined ? undefined : LOCOMOTION.get(kind)) ?? 'stride'

export interface MotionInput {
  state: AnimStateName
  /** State start tick (one-shots; loops ignore it). */
  start: number
  /** End tick (exclusive) of a one-shot's window, when the pack's drawn clip
   * runs it past the fixed STATE_TICKS window. Only death reads it: the fade
   * covers the window's last STATE_TICKS.death ticks, so a long drawn death
   * stays visible while it plays. Omitted = start + the fixed window. */
  end?: number
  /** Integer sim tick. */
  tick: number
  /** Continuous view-time (tick + render alpha) — smoothness only. */
  t: number
  /** Entity id — deterministic per-entity variation (breathe phase, fall side). */
  id: number
  /** Heading (radians, screen coords) — attack lunge direction. */
  facing: number
  /** Horizontal velocity (tiles/s) — walk lean direction/amount. */
  vx: number
  /** isMoving(vel) — gates the walk components. */
  moving: boolean
  /** The last roll's `untilTick`, while the sim still carries the roll object
   * (it persists through cooldown) — drives the landing squash after it ends. */
  rollUntil?: number
  /** How this body carries itself. Omitted = `stride`, so every existing caller
   * keeps its current motion exactly. */
  style?: LocomotionStyle
  /** The frames on screen are the pack's own clip for this state (2+ drawn
   * frames), so its procedural twin stays off (see the module comment). */
  drawn?: boolean
  /** The skid this body is in, as observed by animTracker (AnimMemory.skid).
   * Omitted = no skid term at all, so a caller with the feature off keeps its
   * motion exactly. */
  skid?: SkidMotion
  /** The double take this body is in (alertSnap.ts). Omitted = no such term. */
  snap?: Snap
  /** The wall it was thrown at, and when (wallHit.ts), and how far the drawn body
   * reaches from its middle to that wall, px. Omitted = no such term. */
  wall?: WallHit
  half?: number
  /** `attack` is the live part of a committed blow: a full spring out of the
   * wind-up that settles into the `recover` sag, instead of the light lunge. */
  blow?: boolean
  /** Tick the last hit landed: a body in `recover` rocks under it. */
  hitAt?: number
}

/** What the motion layer needs of a skid: when the body stopped, which way it
 * was running, and when (if) something cut the skid short. */
export interface SkidMotion {
  /** Tick the sim position stopped. */
  at: number
  /** Unit direction of the run, screen coords. */
  dirX: number
  dirY: number
  /** Tick the body left idle mid-skid (moved, swung, flinched). */
  cutAt?: number
}

/** Transform offsets to compose onto the sprite (identity = no motion). */
export interface MotionPose {
  dx: number
  dy: number
  rot: number
  sx: number
  sy: number
  alpha: number
}

export const IDENTITY_POSE: MotionPose = { dx: 0, dy: 0, rot: 0, sx: 1, sy: 1, alpha: 1 }

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)
const smooth = (v: number): number => v * v * (3 - 2 * v)

/** The hurt shudder's sideways px, `s` ticks after the hit; 0 once it settles. */
const flinch = (s: number): number =>
  s < 0 ? 0 : Math.sin(s * MOTION.hurtFlinch.freq * Math.PI) * MOTION.hurtFlinch.px * (1 - clamp01(s / STATE_TICKS.hurt))

/** The tell: rock back off the front feet with the nose down, stamp, tremble
 * harder and harder, then coil for the last few ticks. */
const blowWindup = (p: MotionPose, m: MotionInput): void => {
  const c = MOTION.windup
  const s = m.t - m.start
  const end = Math.max(m.end ?? m.start, m.start + 1)
  const back = smooth(clamp01(s / c.backTicks))
  const coil = clamp01((m.t - (end - c.coilTicks)) / c.coilTicks)
  const stamp = c.paws.reduce((k, at) => (s >= at && s < at + c.pawTicks ? 1 - (s - at) / c.pawTicks : k), 0)
  const amp = c.tremble[0] + (c.tremble[1] - c.tremble[0]) * clamp01(s / (end - m.start))
  const ns = Math.abs(Math.sin(m.facing))
  const squash = (c.squash + c.squashNS * ns) * back + c.coilSquash * coil + c.pawSquash * stamp
  const d = c.back * back + c.coil * coil
  p.dx += Math.sin(s * c.trembleFreq) * amp * back - Math.cos(m.facing) * d
  p.dy -= Math.sin(m.facing) * d
  p.rot += Math.cos(m.facing) * (c.rad * back + c.pawRad * stamp)
  p.sy *= 1 - squash
  p.sx *= 1 + squash * 0.5
}

/** Whole-body locomotion for non-striding bodies, shared by idle and walk (they
 * differ only in gain — these creatures never change gait, they just do more of
 * the same). Phase-shifted per entity id so a cluster does not pulse in unison.
 *
 * `hover` is the ONE place dy moves outside walk bob and attack lunge, and it is
 * deliberate: the feet-stay-planted invariant is a statement about bodies that
 * have feet. A drone that plants itself on the floor reads as a bug. */
const applyLocomotion = (
  p: MotionPose,
  style: 'hover' | 'pulse',
  m: MotionInput,
  moving: boolean,
): void => {
  const cfg = MOTION[style]
  const gain = moving ? cfg.movingScale : 1
  const wave = Math.sin(m.t * cfg.freq + (m.id % 32))
  if (style === 'hover') {
    p.dy += wave * cfg.amp * gain
    return
  }
  // Radial breath: widen as it flattens, so the footprint stays put.
  const q = wave * cfg.amp * gain
  p.sx += q
  p.sy -= q
}

/** Compose every active motion component for this frame. The roll state itself
 * returns identity — the whole-body tumble (anchor swap + spin) stays in
 * sprites.ts, and this layer adds only the LANDING squash after it. */
export const composeMotion = (m: MotionInput): MotionPose => {
  const p: MotionPose = { ...IDENTITY_POSE }
  const style = m.style ?? 'stride'
  const legged = style === 'stride' || style === 'waddle'

  switch (m.state) {
    // Aiming moves the body as walking and standing do: a drawn cycle drops the
    // bob (the lean stays), and a 1-frame aim hold breathes.
    case 'aimwalk':
    case 'walk': {
      if (legged) {
        if (!m.drawn && style === 'waddle') {
          // Phase-shifted per entity so a swarm does not rock in unison.
          const rock = Math.sin(m.t * MOTION.waddle.freq + (m.id % 32))
          p.rot += rock * MOTION.waddle.rad
          p.dy -= Math.abs(rock) * MOTION.waddle.rise
        } else if (!m.drawn) {
          p.dy += walkBob(m.t)
        }
        const lean = Math.max(-1, Math.min(1, m.vx / MOTION.lean.refSpeed))
        p.rot += lean * MOTION.lean.rad
      } else if (!m.drawn) {
        // A hoverer/pulser in motion does MORE of what it already does; it does
        // not acquire a gait. No lean either — leaning implies planted feet to
        // lean against.
        applyLocomotion(p, style, m, true)
      }
      break
    }
    case 'aim':
    case 'idle': {
      if (m.drawn) break
      if (legged) {
        // Slow breathe, phase-shifted per entity so crowds don't sync.
        p.sy += Math.sin(m.t * MOTION.breathe.freq + (m.id % 32)) * MOTION.breathe.amp
      } else {
        applyLocomotion(p, style, m, false)
      }
      break
    }
    case 'alert':
      // Frozen, except what floats or pulses: a drone that stops dead fell.
      if (!m.drawn && !legged) applyLocomotion(p, style, m, false)
      break
    case 'windup': {
      blowWindup(p, m)
      break
    }
    case 'recover': {
      // Sagged over its front feet, heaving, and pulling itself up at the end.
      const c = MOTION.recover
      const end = m.end ?? m.start
      const k = smooth(clamp01((end - m.t) / c.riseTicks))
      const ns = Math.abs(Math.sin(m.facing))
      const squash = (c.squash + c.squashNS * ns + Math.sin((m.t - m.start) * c.heaveFreq) * c.heave) * k
      p.dx += Math.cos(m.facing) * c.fwd * k
      p.dy += Math.sin(m.facing) * c.fwd * k
      p.rot += Math.cos(m.facing) * c.rad * k
      p.sy *= 1 - squash
      p.sx *= 1 + squash * 0.5
      if (m.hitAt !== undefined) p.dx += flinch(m.t - m.hitAt)
      break
    }
    case 'attack': {
      if (m.blow) {
        const c = MOTION.blow
        const s = m.t - m.start
        const k = s < c.riseTicks ? clamp01(s / c.riseTicks) : 1 - smooth(clamp01((s - c.riseTicks) / c.settle))
        // From the wind-up's coil, out to `px`, back to where the sag starts.
        const from = s < c.riseTicks ? -(MOTION.windup.back + MOTION.windup.coil) : MOTION.recover.fwd
        const d = from + (c.px - from) * k
        const side = Math.abs(Math.cos(m.facing))
        p.dx += Math.cos(m.facing) * d
        p.dy += Math.sin(m.facing) * d
        p.sx *= 1 + c.stretch * k * (2 * side - 1)
        p.sy *= 1 - c.stretch * k * (2 * side - 1) * 0.6
        p.rot += Math.cos(m.facing) * MOTION.recover.rad * (1 - k)
        break
      }
      // Out-and-back lunge along facing: sin(π·progress) peaks mid-window and
      // returns exactly to 0 at the end.
      const prog = clamp01((m.t - m.start) / STATE_TICKS.attack)
      const env =
        Math.sin(prog * Math.PI) * MOTION.attackLunge.px * (m.drawn ? MOTION.attackLunge.drawnScale : 1)
      p.dx += Math.cos(m.facing) * env
      p.dy += Math.sin(m.facing) * env
      break
    }
    case 'hurt': {
      // Sideways shudder that decays to zero across the hurt window.
      p.dx += flinch(m.t - m.start)
      break
    }
    case 'death': {
      // Topple around the feet (side chosen deterministically per entity) over
      // the fixed window, and fade out over the window's last STATE_TICKS.death
      // ticks; alpha hits exactly 0 as the window closes.
      const prog = clamp01((m.t - m.start) / STATE_TICKS.death)
      const fadeFrom = (m.end ?? m.start + STATE_TICKS.death) - STATE_TICKS.death
      if (!m.drawn) p.rot += toppleSide(m.id) * MOTION.deathFall.rot * Math.pow(prog, 0.7)
      p.alpha *= 1 - clamp01((m.t - fadeFrom) / STATE_TICKS.death)
      break
    }
    case 'roll':
      break // tumble handled whole-body in sprites.ts
    case 'draw':
    case 'fidget':
      break // drawn-only: the frames are the whole motion
  }

  // Post-roll landing squash: fires once the roll window has just closed,
  // regardless of the state that follows (idle/walk/…), easing out over ticks.
  if (m.state !== 'roll' && m.rollUntil !== undefined && m.tick >= m.rollUntil) {
    const since = m.t - m.rollUntil
    if (since < MOTION.landSquash.ticks) {
      const q = 1 - clamp01(since / MOTION.landSquash.ticks)
      p.sy *= 1 - MOTION.landSquash.amount * q
      p.sx *= 1 + MOTION.landSquash.amount * q
    }
  }

  // The double take, over whatever the body is doing. A drawn alert clip draws
  // its own.
  if (m.snap !== undefined && m.state !== 'roll' && m.state !== 'death' && !(m.state === 'alert' && m.drawn)) {
    const k = snapStretch(m.snap, m.t)
    p.sy *= 1 + k
    p.sx *= 1 - k * SNAP.widen
  }

  // Thrown at a wall and still standing: pressed flat to it, then off it again.
  if (m.wall !== undefined && m.state !== 'roll' && m.state !== 'death' && m.state !== 'windup') {
    const w = wallHitPose(m.wall, m.t)
    if (w !== undefined) {
      const { nx, ny } = m.wall
      const wide = 1 + WALL_HIT.spread * w.q
      p.sx *= nx !== 0 ? 1 - w.q : wide
      p.sy *= nx !== 0 ? wide : 1 - w.q * WALL_HIT.upright
      // It narrows about its middle: the edge on the wall stays on the wall.
      p.dx -= nx * w.q * (m.half ?? 0)
      p.rot += nx * w.off * WALL_HIT.recoil
      p.dy += ny * w.off * WALL_HIT.step
    }
  }

  // Skid to a stop: lean back against the run around the planted feet, braced.
  // Only bodies with legs skid (hover/pulse have nothing to skid on); a roll is
  // a whole-body tumble and death its own topple.
  if (m.skid !== undefined && legged && m.state !== 'roll' && m.state !== 'death') {
    const { rad, squash, braceNS, slide } = MOTION.skid
    const gain = MOTION.skid.gain[style === 'waddle' ? 'waddle' : 'stride']
    const k = skidEnvelope(m.skid, m.t) * gain
    if (k > 0) {
      const brace = (squash + braceNS * Math.abs(m.skid.dirY)) * k
      p.rot -= m.skid.dirX * rad * k
      p.sy *= 1 - brace
      p.sx *= 1 + brace * 0.5
    }
    const q = skidSlide(m.skid, m.t) * gain * slide
    p.dx += m.skid.dirX * q
    p.dy += m.skid.dirY * q
  }

  return p
}

/** A quarter-sine up to 1 at `rise`, held to `rise + hold`, a quarter-cosine
 * back to 0 at `end` (zero slope at the end, so it settles without a pop),
 * times a linear fade from the skid's `cutAt`. */
const skidShape = (s: SkidMotion, t: number, rise: number, hold: number, end: number): number => {
  const e = t - s.at
  if (e <= 0 || e >= end) return 0
  const shape =
    e < rise ? Math.sin((Math.PI / 2) * (e / rise)) : e < rise + hold ? 1 : Math.cos((Math.PI / 2) * ((e - rise - hold) / (end - rise - hold)))
  const cut = s.cutAt === undefined ? 1 : 1 - clamp01((t - s.cutAt) / MOTION.skid.cutTicks)
  return shape * cut
}

/** 0..1 strength of a skid's lean and brace at view-time t. */
export const skidEnvelope = (s: SkidMotion, t: number): number =>
  skidShape(s, t, MOTION.skid.rise, MOTION.skid.hold, MOTION.skid.ticks)

/** 0..1 of the skid's slide past the stop at view-time t (× MOTION.skid.slide px). */
export const skidSlide = (s: SkidMotion, t: number): number =>
  skidShape(s, t, MOTION.skid.slideRise, 0, MOTION.skid.slideTicks)
