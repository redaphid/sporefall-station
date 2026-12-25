// The downed player's own copy of the ring round their body, because the
// YOU'RE DOWN overlay hides the real one. Same meanings, same marks
// (render/reviveRingLook.ts), painted on a 2D canvas beside the loadout panel.

import type { RenderView } from '../app/session'
import { BEAT_TICKS, createReviveTracker } from '../render/reviveRing'
import { INSIDE, RING_R, beatMarks, ringMarks, type Mark } from '../render/reviveRingLook'

const SIZE = 104
/** CSS px per world px: the pulse outside the ring still fits the canvas. */
const SCALE = SIZE / 2 / (RING_R + 16)
/** Canvas px per CSS px. */
const SHARP = 2

const css = (color: number): string => `#${color.toString(16).padStart(6, '0')}`

const paint = (c: CanvasRenderingContext2D, marks: readonly Mark[]): void => {
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.clearRect(0, 0, SIZE * SHARP, SIZE * SHARP)
  c.setTransform(SCALE * SHARP, 0, 0, SCALE * SHARP, (SIZE * SHARP) / 2, (SIZE * SHARP) / 2)
  c.lineJoin = 'round'
  for (const m of marks) {
    c.globalAlpha = m.alpha
    c.fillStyle = c.strokeStyle = css(m.color)
    c.beginPath()
    if (m.kind === 'dot') {
      c.arc(m.x, m.y, m.r, 0, Math.PI * 2)
      c.fill()
      continue
    }
    c.lineWidth = m.width
    c.lineCap = m.kind === 'line' ? 'round' : 'butt'
    if (m.kind === 'line') m.points.forEach(([x, y]) => c.lineTo(x, y))
    else c.arc(m.x ?? 0, m.y ?? 0, m.r, (m.from - 0.25) * Math.PI * 2, (m.to - 0.25) * Math.PI * 2)
    c.stroke()
  }
}

export interface ReviveDial {
  readonly el: HTMLCanvasElement
  /** Call every frame, up or down: a guest can only time a fall it has seen. */
  update(view: RenderView): void
}

export const createReviveDial = (): ReviveDial => {
  const el = document.createElement('canvas')
  el.width = el.height = SIZE * SHARP
  el.dataset.role = 'revive-dial'
  el.dataset.hudBox = '' // off-screen arrows keep clear of it (ui/hudRoom.ts)
  // Left of the loadout panel (340 px wide, centred), or as near as a phone allows.
  el.style.cssText = `position:absolute;left:max(8px, calc(50% - ${190 + SIZE}px));top:50%;transform:translateY(-50%);width:${SIZE}px;height:${SIZE}px;pointer-events:none;display:none`
  const c = el.getContext('2d')
  const tracker = createReviveTracker()
  return {
    el,
    update(view) {
      const { rings, beats } = tracker.update(view)
      const ring = rings.find((r) => r.body.id === view.self?.id)
      el.style.display = ring ? 'block' : 'none'
      if (!ring || !c) return
      const broke = beats.filter((b) => b.kind === 'lost' && b.id === ring.body.id)
      paint(c, [...ringMarks(ring, view.tick, INSIDE), ...broke.flatMap((b) => beatMarks(b, (view.tick - b.since) / BEAT_TICKS.lost))])
    },
  }
}
