// THE HOLSTER: how the held weapon gets from the hand to the hip and back. One
// twirl round the trigger finger, muzzle up and over, until it points at the
// floor, then it slides out of sight behind the hip. It comes back without the
// flourish. Pure: a pose per tick since it started.
//
// Weapon art is never rotated freely (weaponPose.ts), and a twirl needs eight
// directions with the grip still on the finger. Quarter turns move pixels
// without resampling them, so the profile drawing and the three-quarter one
// between them reach all eight exactly.
//
// When and why is roomClear.ts's business. A pack that draws its own holster or
// draw clip (#180) replaces this file's poses, not that clock.

import type { Dir5 } from './theme'
import type { HeldPose } from './weaponPose'

/** Ticks of twirl (at most: a shorter way round waits at the bottom) and of the
 * slide behind the hip. 0.4 s in all. */
export const TWIRL_TICKS = 8
export const TUCK_TICKS = 4
export const HOLSTER_TICKS = TWIRL_TICKS + TUCK_TICKS
/** Ticks from the hip to the hand. */
export const UNHOLSTER_TICKS = 3

export interface StowPose extends HeldPose {
  /** Clockwise quarter turns of the drawing about the grip. */
  turns: number
  /** 0 in the hand to 1 at the hip. */
  tuck: number
}

const DOWN = 2
const wrap = (n: number, m: number): number => ((n % m) + m) % m

/** The weapon drawn pointing along a ring sector by quarter turns alone. */
const pointing = (hand: HeldPose, flip: boolean, sector: number, tuck: number): StowPose => {
  const mirror = hand.view === 's' || hand.view === 'n' ? flip : hand.mirror
  // The even sectors turn the profile (east, mirrored west), the odd ones the
  // three-quarter drawing (south-east, mirrored south-west).
  const odd = sector % 2 === 1
  const base = odd ? (mirror ? 3 : 1) : mirror ? 4 : 0
  return {
    sector,
    view: odd ? 'se' : 'e',
    mirror,
    behind: hand.behind || tuck > 0.5,
    cap: !hand.behind && tuck === 0,
    turns: wrap((sector - base) / 2, 4),
    tuck,
  }
}

/** (x, y) after `turns` clockwise quarter turns, exactly. */
export const turned = (x: number, y: number, turns: number): readonly [number, number] =>
  turns === 1 ? [-y, x] : turns === 2 ? [-x, -y] : turns === 3 ? [y, -x] : [x, y]

/** Body pixels from the middle of the body to the middle of the near leg, seen
 * from anywhere but the side, and how far the weapon sinks on its way there. */
const LEG = 3
const TUCK_DROP = 1

/** How far a barrel hanging `at` body pixels from the middle has to come in to
 * end up behind a leg. Behind the body's middle it would show between the two. */
export const tuckIn = (dir: Dir5, at: number): number => at - (dir === 'e' ? 0 : Math.max(-LEG, Math.min(LEG, at)))

/** How far the drawing moves, in art pixels, so the grip PIXEL stays where the
 * fist is (a quarter turn is about the pixel's corner), plus the slide `inward`
 * (tuckIn) to the hip. `res`: art pixels per body pixel. */
export const stowShift = ({ mirror, turns, tuck }: StowPose, inward = 0, res = 1): readonly [number, number] => {
  const cx = mirror ? -0.5 : 0.5
  const [x, y] = turned(cx, 0.5, turns)
  return [cx - x - Math.round(tuck * inward * res), 0.5 - y + Math.round(tuck * TUCK_DROP * res)]
}

/** The weapon `t` ticks into being put away, or undefined once it is gone.
 * `hand` is the pose it leaves. */
export const holsterPose = (hand: HeldPose, flip: boolean, t: number): StowPose | undefined => {
  if (t >= HOLSTER_TICKS) return undefined
  // Muzzle up first and over the back, the long way round to the floor.
  const back = flip ? 1 : -1
  const n = wrap((DOWN - hand.sector) * back, 8) || 8
  const [way, steps] = n < 4 ? [-back, 8 - n] : [back, n]
  const i = Math.min(steps, t + 1)
  return pointing(hand, flip, wrap(hand.sector + way * i, 8), Math.max(0, t + 1 - TWIRL_TICKS) / TUCK_TICKS)
}

/** The weapon `t` ticks into being pulled, or undefined once it is in the hand. */
export const unholsterPose = (hand: HeldPose, flip: boolean, t: number): StowPose | undefined => {
  if (t >= UNHOLSTER_TICKS - 1) return undefined
  return pointing(hand, flip, DOWN, t === 0 ? 0.5 : 0)
}
