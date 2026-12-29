import { BufferImageSource, Rectangle, Sprite, Texture, type Container } from 'pixi.js'
import { onDeathGrid } from '../game/systems/deathBlow'
import { charFootPx, depthKey } from './anim'
import { TILE_PX } from './art'
import { bodySeed, type IsSolid } from './displayBody'
import { flightOf, iceAlpha, ICE_EDGE, ICE_INK, ICE_TONES, piecesOf, type Blow, type Flight, type IcePiece, type Pixels } from './iceBreak'

const PAINT = [0, ...ICE_TONES, ICE_EDGE, ICE_INK]
/** On the floor they are wet and dull, and under everything that stands or lies there to be
 * picked up. */
const LYING = { tint: 0x9fb4c0, below: 1000 } as const

/** A frozen body, scored along its cracks and still in one piece. Worth doing before the
 * blow: it stands there for seconds, and a blast breaks two dozen in one tick. */
export interface Scored {
  frame: Texture
  flip: boolean
  size: number
  high: number
  pieces: IcePiece[]
}

export const score = (id: number, frame: Texture, pixels: Pixels, flip: boolean): Scored => {
  const size = Math.round(frame.orig.width)
  return { frame, flip, size, high: (pixels.h * size) / pixels.w, pieces: piecesOf(pixels, size, bodySeed(id, 0, 0), flip) }
}

/** The pieces of one body (iceBreak.ts), in one picture they all share. */
export class IceView {
  private readonly source: BufferImageSource
  private readonly pieces: { sprite: Sprite; at: Flight }[] = []

  constructor(root: Container, cut: Scored, body: { id: number; x: number; y: number; scale: number; blow: Blow; still: boolean }, solid: IsSolid) {
    const feet = { x: onDeathGrid(body.x), y: onDeathGrid(body.y) }
    const seed = bodySeed(body.id, feet.x, feet.y)
    const width = Math.max(1, cut.pieces.reduce((a, p) => a + p.w, 0))
    const height = Math.max(1, ...cut.pieces.map((p) => p.h))
    const rgba = new Uint8Array(width * height * 4)
    this.source = new BufferImageSource({ resource: rgba, width, height, format: 'rgba8unorm', scaleMode: 'nearest' })
    let from = 0
    cut.pieces.forEach((p, i) => {
      for (let k = 0; k < p.tones.length; k++) {
        if (p.tones[k] === 0) continue
        const c = PAINT[p.tones[k]]
        const o = (Math.floor(k / p.w) * width + from + (k % p.w)) * 4
        rgba[o] = c >> 16
        rgba[o + 1] = (c >> 8) & 255
        rgba[o + 2] = c & 255
        rgba[o + 3] = 255
      }
      const sprite = new Sprite({ texture: new Texture({ source: this.source, frame: new Rectangle(from, 0, p.w, p.h) }), anchor: 0.5, scale: body.scale })
      from += p.w
      root.addChild(sprite)
      const tiles = body.scale / TILE_PX
      const seat = { ox: (p.left + p.w / 2 - cut.size / 2) * tiles, oz: (cut.high - p.top - p.h / 2) * tiles, r: Math.max(p.w, p.h) * 0.5 * tiles }
      this.pieces.push({ sprite, at: flightOf(feet, seat, body.blow, seed, i, solid, body.still) })
    })
  }

  /** `t` ticks after the blow. */
  draw(t: number): void {
    const alpha = iceAlpha(t)
    for (const { sprite, at } of this.pieces) {
      const p = at(t)
      const down = p.z <= 0
      sprite.position.set(p.x * TILE_PX, charFootPx(p.y, TILE_PX) - p.z * TILE_PX)
      sprite.rotation = p.rot
      sprite.alpha = alpha
      sprite.tint = down ? LYING.tint : 0xffffff
      sprite.zIndex = depthKey('npc', p.y) - (down ? LYING.below : 0)
    }
  }

  destroy(): void {
    for (const { sprite } of this.pieces) {
      sprite.removeFromParent()
      sprite.destroy({ texture: true })
    }
    this.source.destroy()
  }
}
