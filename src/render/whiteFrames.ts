import { Container, Rectangle, Sprite, Texture, type Renderer } from 'pixi.js'

/** White copies kept ready between fights. A character frame is 96x96 at the
 * hi-res density, so the shelf tops out near 9 MB. */
const KEEP = 256

interface White {
  texture: Texture
  /** The sweep it was last asked for in. */
  used: number
}

/**
 * The hit flash's frames: any frame the pack draws, turned flat white with its
 * own alpha. A tint only darkens, a filter costs every flashing sprite its own
 * pass every frame and does nothing on the canvas renderer, and an additive
 * second sprite leaves black ink black. So the white is made once, the first time a
 * frame is struck, and from then on a flash is a texture swap in the usual batch.
 */
export class WhiteFrames {
  private readonly whites = new Map<Texture, White>()
  private sweeps = 0
  /** What `cut` draws. The sheet is a sprite and not a clear colour because
   * pixi's canvas renderer remembers the blend mode from one canvas to the next,
   * and a new canvas only takes one on when the mode changes. */
  private readonly sheet = new Sprite(Texture.WHITE)
  private readonly shape = new Sprite({ anchor: 0, blendMode: 'erase' })
  private readonly table = new Container({ children: [this.sheet, this.shape] })

  constructor(
    private readonly renderer: Renderer,
    private readonly keep = KEEP,
  ) {}

  get size(): number {
    return this.whites.size
  }

  /** The white copy of `frame`: same canvas, density and sampling, so a sprite
   * can swap to it and back without moving. Ask again every update it stays on
   * screen: that is what keeps `sweep` from freeing it. */
  of(frame: Texture): Texture {
    const had = this.whites.get(frame)
    const white = had ?? { texture: this.whiten(frame), used: 0 }
    white.used = this.sweeps
    // Last in the map is the last one asked for.
    if (had) this.whites.delete(frame)
    this.whites.set(frame, white)
    return white.texture
  }

  /** Free the copies longest unseen, down to `keep`. Call once before each
   * update: whatever the last update asked for may still be on a sprite, and
   * stays however many that is. */
  sweep(): void {
    for (const [frame, white] of this.whites) {
      if (this.whites.size <= this.keep || white.used === this.sweeps) break
      this.whites.delete(frame)
      white.texture.destroy(true)
    }
    this.sweeps++
  }

  /** Free every copy. No sprite may still be wearing one. */
  clear(): void {
    for (const { texture } of this.whites.values()) texture.destroy(true)
    this.whites.clear()
  }

  /** Cut the frame's shape out of a white sheet, then cut what is left out of
   * another: white exactly where the frame is, as solid as the frame is. Two
   * plain blends, so WebGL and canvas agree and no shader compiles mid-fight. */
  private whiten(frame: Texture): Texture {
    const offcut = this.cut(frame)
    const drawn = this.cut(offcut)
    this.shape.texture = Texture.EMPTY
    offcut.destroy(true)
    drawn.source.resolution = frame.source.resolution
    return new Texture({ source: drawn.source, label: `white:${frame.label ?? ''}` })
  }

  /** A white sheet the size of `frame` with its shape cut out, one unit per
   * pixel (generateTexture drops the half unit of an odd-sized hi-res frame). */
  private cut(frame: Texture): Texture {
    const res = frame.source.resolution
    const size = new Rectangle(0, 0, Math.round(frame.orig.width * res), Math.round(frame.orig.height * res))
    this.sheet.setSize(size.width, size.height)
    this.shape.texture = frame
    this.shape.scale.set(res)
    return this.renderer.generateTexture({
      target: this.table,
      frame: size,
      resolution: 1,
      textureSourceOptions: { scaleMode: frame.source.scaleMode },
    })
  }
}
