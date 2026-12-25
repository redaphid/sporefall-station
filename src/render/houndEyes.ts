// Where a raging pack's lit eyes are drawn: on each hound's own head, which the
// art puts at the end it faces, and only on heads you can see. The pack closes in
// shoulder to shoulder, so eyes painted over a body standing in front of theirs
// would belong to no one. Pure: the pixi layer (tellsLayer.ts) only draws them.

import { facingDir } from './anim'

/** A body as drawn this frame: `x, y` its position in world px, not its feet. */
export interface DrawnBody {
  id: number
  archetype: string
  facing: number
  x: number
  y: number
}

/** The hound's eyes in its picture, from its position: ahead, and up. */
const AHEAD = 16
const UP = 20
/** What a body hides: half its width, a hound's or anyone else's, and how far it
 * reaches above and below its position. */
const HALF_HOUND = 18
const HALF_BODY = 9
const ABOVE = 28
const BELOW = 12

/** Is `a` painted over `b`? Lower on screen is nearer; a dead heat goes one way only. */
const inFront = (a: DrawnBody, b: DrawnBody): boolean => a.y > b.y || (a.y === b.y && a.id > b.id)

/** The spot between a hound's eyes, or undefined while a nearer body hides its head. */
export const houndEyes = (hound: DrawnBody, bodies: Iterable<DrawnBody>): { x: number; y: number } | undefined => {
  const x = hound.x + (facingDir(hound.facing).flip ? -AHEAD : AHEAD)
  const y = hound.y - UP
  for (const b of bodies) {
    const half = b.archetype === hound.archetype ? HALF_HOUND : HALF_BODY
    if (b.id !== hound.id && inFront(b, hound) && Math.abs(b.x - x) < half && y > b.y - ABOVE && y < b.y + BELOW) return undefined
  }
  return { x, y }
}
