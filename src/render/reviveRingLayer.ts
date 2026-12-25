// Paints reviveRingLook's marks round each downed player. World-space, so it
// rides the camera. renderer.ts mounts it in the `pick` layer, over every
// sprite, effect and blacked-out wing: a friend bleeding out behind a desk in
// the dark is the one who needs it most (worldLayers.ts tells the old story).

import { Container, Graphics } from 'pixi.js'
import type { RenderView } from '../app/session'
import type { Entity } from '../game/entity'
import { charFootPx } from './anim'
import { TILE_PX } from './art'
import { BEAT_TICKS, createReviveTracker, type ReviveBeat } from './reviveRing'
import { FEET_BELOW_MIDDLE, beatMarks, bodyAt, passBehind, ringMarks, signClearOf, type Body, type Mark } from './reviveRingLook'

const paint = (g: Graphics, cx: number, cy: number, marks: readonly Mark[]): void => {
  for (const m of marks) {
    const { color, alpha } = m
    if (m.kind === 'dot') g.circle(cx + m.x, cy + m.y, m.r).fill({ color, alpha })
    else if (m.kind === 'line') {
      m.points.forEach(([x, y], i) => (i ? g.lineTo(cx + x, cy + y) : g.moveTo(cx + x, cy + y)))
      g.stroke({ color, alpha, width: m.width, cap: 'round', join: 'round' })
    } else {
      const [x, y] = [cx + (m.x ?? 0), cy + (m.y ?? 0)]
      const [a, b] = [(m.from - 0.25) * Math.PI * 2, (m.to - 0.25) * Math.PI * 2]
      g.moveTo(x + Math.cos(a) * m.r, y + Math.sin(a) * m.r)
        .arc(x, y, m.r, a, b)
        .stroke({ color, alpha, width: m.width })
    }
  }
}

export class ReviveRingLayer {
  readonly root = new Container()
  private readonly g = new Graphics()
  private readonly tracker = createReviveTracker()
  private readonly cheered = new WeakSet<ReviveBeat>()

  constructor() {
    this.root.eventMode = 'none'
    this.root.addChild(this.g)
  }

  /** Draw this frame. True when somebody on this storey has just stood up. */
  update(view: RenderView, alpha: number, onStorey: (x: number) => boolean): boolean {
    const { rings, beats } = this.tracker.update(view)
    const t = view.tick + alpha
    this.g.clear()
    const at = ({ pos, prevPos }: Entity): readonly [number, number] => [(prevPos.x + (pos.x - prevPos.x) * alpha) * TILE_PX, charFootPx(prevPos.y + (pos.y - prevPos.y) * alpha, TILE_PX)]
    const crew = view.entities.filter((e) => e.playerCtl && !e.dead)
    const others = (id: number, x: number, foot: number): Body[] => crew.filter((e) => e.id !== id).map(at).map(([ox, of]) => bodyAt(ox - x, of - foot))
    for (const ring of rings) {
      if (!onStorey(ring.body.pos.x)) continue
      const [x, foot] = at(ring.body)
      const bodies = others(ring.body.id, x, foot)
      paint(this.g, x, foot - FEET_BELOW_MIDDLE, passBehind(ringMarks(ring, t, signClearOf(bodies)), bodies))
    }
    let cheer = false
    for (const beat of beats) {
      if (!onStorey(beat.x)) continue
      const [x, foot] = [beat.x * TILE_PX, charFootPx(beat.y, TILE_PX)]
      paint(this.g, x, foot - FEET_BELOW_MIDDLE, passBehind(beatMarks(beat, (t - beat.since) / BEAT_TICKS[beat.kind]), others(beat.id, x, foot)))
      if (beat.kind === 'up' && !this.cheered.has(beat)) cheer = !!this.cheered.add(beat)
    }
    return cheer
  }
}
