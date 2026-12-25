/**
 * Draws one drone crash (droneCrash.ts): moves the dead body's sprite along the
 * track and paints the smoke, sparks, bits and shadow around it. Procedural on
 * the world pixel grid, like the skid's dust: placeholders for generated smoke,
 * spark and wreck frames.
 */

import { Graphics, type Container, type Sprite } from 'pixi.js'
import { charFootPx, depthKey } from './anim'
import { TILE_PX } from './art'
import { poseAt, restLift } from './displayBody'
import { crashFx, crumple, wreckAlpha, type CrashTrack } from './droneCrash'
import { disc } from './skidDust'

const SHADOW = { rx: 8, ry: 3 } as const
const SMOKE = { edge: 0x2a2d33, core: 0x6c727a, lit: 0x949aa1 } as const
const SPARK = { hot: 0xfff4c2, cool: 0xffa23a, tail: 0xd9541e } as const
/** Dome, plate and a chip of lamp: the drone's own colours. */
const BIT = [0x8fae5a, 0x8a949c, 0x3fd6b0] as const
const SCORCH = 0xc9c0b4

/** The sprite's scale once the body has buckled by `flat` (crumple). */
export const wreckScale = (flat: number): { sx: number; sy: number } => ({ sx: 1 + flat * 0.5, sy: 1 - flat })

/** The walls around the crash (sprites.ts, keepClear.ts). */
export interface CrashRoom {
  /** Where the body's middle goes, px, given where its track has it, its spin
   * and its height off the floor. */
  hold: (x: number, y: number, rot: number, air: number) => { x: number; y: number }
  /** The top edge of a wall to the south, px: the shadow stays off it. */
  south: number
}

export class CrashView {
  /** Behind the drone, so its smoke never hides it: shadow, bits, smoke. */
  private readonly under = new Graphics()
  /** In front of it: the sparks. */
  private readonly over = new Graphics()

  constructor(
    root: Container,
    private readonly track: CrashTrack,
  ) {
    root.addChild(this.under, this.over)
  }

  /** Pose everything `t` ticks after the hit. `spins` is false when the pack
   * draws the death itself: those frames carry their own fall. `room` keeps
   * the crash and all around it off the walls. */
  draw(sprite: Sprite, flip: boolean, spins: boolean, t: number, room?: CrashRoom): void {
    const c = this.track
    const p = poseAt(c, t)
    const rot = spins ? p.rot : 0
    const flat = spins ? crumple(c, t) : 0
    const alpha = wreckAlpha(c, t)
    const footY = charFootPx(p.y, TILE_PX)
    const { sx, sy } = wreckScale(flat)
    const x = p.x * TILE_PX
    const y = footY - restLift(rot, sprite.texture.height) * sy - p.z * TILE_PX
    const at = room ? room.hold(x, y, rot, p.z * TILE_PX) : { x, y }
    const dy = at.y - y
    sprite.anchor.set(0.5, 0.5)
    sprite.position.set(at.x, at.y)
    sprite.rotation = rot
    sprite.scale.set((flip ? -1 : 1) * sx, sy)
    sprite.alpha = alpha
    sprite.tint = t >= c.crash ? SCORCH : 0xffffff
    sprite.zIndex = depthKey('npc', p.y)

    const fx = crashFx(c, t)
    const { under, over } = this
    under.position.set(at.x - x, dy)
    over.position.set(at.x - x, dy)
    under.clear()
    under
      .ellipse(x, Math.min(footY - SHADOW.ry, (room?.south ?? Infinity) - dy - SHADOW.ry * fx.shadow.scale), SHADOW.rx * fx.shadow.scale, SHADOW.ry * fx.shadow.scale)
      .fill({ color: 0x000000, alpha: fx.shadow.alpha })
    for (const b of fx.bits) {
      const s = b.big ? 3 : 2
      under.rect(b.x, b.y, s, 2).fill({ color: BIT[b.tone] })
      under.rect(b.x, b.y + 2, s, 1).fill({ color: 0x0d1012, alpha: 0.6 })
    }
    for (const s of fx.smoke) {
      disc(under, s.x, s.y, s.r, SMOKE.edge, s.alpha)
      if (s.r > 1) disc(under, s.x, s.y - 1, s.r - 1, SMOKE.core, s.alpha)
      if (s.r > 3) disc(under, s.x - 1, s.y - 2, s.r - 3, SMOKE.lit, s.alpha)
    }
    under.alpha = alpha
    under.zIndex = sprite.zIndex - 0.01

    over.clear()
    for (const s of fx.sparks) {
      over.rect(s.tx, s.ty, 1, 1).fill({ color: SPARK.tail })
      over.rect(Math.round((s.x + s.tx) / 2), Math.round((s.y + s.ty) / 2), 1, 1).fill({ color: SPARK.cool })
      over.rect(s.x, s.y, s.hot ? 2 : 1, s.hot ? 2 : 1).fill({ color: s.hot ? SPARK.hot : SPARK.cool })
    }
    over.zIndex = sprite.zIndex + 0.01
  }

  destroy(): void {
    this.under.destroy()
    this.over.destroy()
  }
}
