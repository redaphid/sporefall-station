// A round the station fired, and so one that can hurt you: a dart, warm as a
// charge's lane and a falling shell's ring are, with a dark rim round it and a hot
// middle. The party's own rounds are a ball on a thin tail and have no rim, so the
// two are told apart by shape, and by light and dark, before they are by colour.
//
// Display only. It is no bigger than what hits you, but for the tail, which lies
// where the round has already been.

import { type Container, Graphics, GraphicsContext } from 'pixi.js'
import type { BulletTraits } from './bulletVisuals'
import { LANE } from './windupFx'

type Px = readonly [number, number]
/** The top edge of each part from the tip back to the tail, in world px: the round
 * flying right, its middle at 0,0. The bottom is the same, turned over. */
export const FOE_ROUND: Record<'rim' | 'body' | 'heart', readonly Px[]> = {
  rim: [[4.8, 0], [1.5, 4.2], [-4, 3.8], [-13, 0]],
  body: [[3.4, 0], [1, 2.9], [-3.8, 2.5], [-10.5, 0]],
  heart: [[2.4, 0], [0.4, 1.4], [-6, 0]],
}

/** How hot its middle is: what its gun was built with, most of the way to white, so
 * that a dull mod still glows and a fiery one does not vanish into the body. */
export const heartTint = ({ power, color }: BulletTraits): number =>
  power > 0 ? [16, 8, 0].reduce((c, at) => c | (Math.round(((color >> at) & 255) * 0.4 + 255 * 0.6) << at), 0) : LANE.hot

const drawn = (edge: readonly Px[]): GraphicsContext =>
  new GraphicsContext().poly([...edge, ...edge.slice(1, -1).reverse().map(([x, y]) => [x, -y])].flat()).fill(0xffffff)
let shapes: GraphicsContext[] | undefined

/** One round's three parts, drawn over one another. */
export class FoeRound {
  readonly parts: readonly Graphics[]

  constructor(layer: Container) {
    shapes ??= [drawn(FOE_ROUND.rim), drawn(FOE_ROUND.body), drawn(FOE_ROUND.heart)]
    this.parts = shapes.map((shape) => new Graphics(shape))
    this.parts[0].tint = LANE.shade
    this.parts[1].tint = LANE.lit
    layer.addChild(...this.parts)
  }

  /** `throb`: an armed round's pulse, 1 at rest. Only its middle beats, so the
   * whole is never drawn wider than it hits. */
  place(x: number, y: number, facing: number, traits: BulletTraits, throb: number): void {
    const { size, length } = traits
    const s = Math.min(1, size)
    // A long round is long behind: its tip stays where a short one has it.
    const back = FOE_ROUND.rim[0][0] * s * (length - 1)
    const [, , heart] = this.parts
    for (const part of this.parts) {
      part.position.set(x - Math.cos(facing) * back, y - Math.sin(facing) * back)
      part.rotation = facing
      part.scale.set(s * length, s)
    }
    // What its gun was built with shows in its middle, its halo and its trail.
    heart.tint = heartTint(traits)
    heart.scale.set(s * length * throb, s * throb)
  }

  destroy(): void {
    for (const part of this.parts) part.destroy()
  }
}
