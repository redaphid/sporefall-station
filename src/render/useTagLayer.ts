// Paints the one Use tag: a small dark label by the thing in reach, with the
// button to press if pressing it does anything. ui/useHintModel.ts decides what
// it says, useTag.ts where it hangs. It sits on the stage over the world, not in
// it: the world is drawn at three quarters of a pixel (backbuffer.ts), which is
// mush for print this small, and would swell and shrink it with the zoom.

import { Container, Graphics, Text } from 'pixi.js'
import type { Box } from '../ui/locatorModel'
import type { UseTag } from '../ui/useHintModel'
import { CHAR_FOOT_OFFSET } from './anim'
import { TILE_PX } from './art'
import { FONT_PX, KEY_GAP, KEY_H, keyWidth, PAD_X, TAG_H, tagScale, tagSize, tagSpot, textWidth, type Side } from './useTag'

const INK = 0x0b1016
const PAPER = 0xf3ead2
/** A refusal: the same print, turned down. */
const DIM = 0xb4b9bd

/** The front edge of the keycap, so it reads as a thing to push. */
const KEY_EDGE = 0xa99c7c
const TAIL = 5

/** A plate with its corner pixels nicked off, like the HUD's own art. */
const chip = (g: Graphics, x: number, y: number, w: number, h: number): Graphics => g.rect(x + 1, y, w - 2, h).rect(x, y + 1, 1, h - 2).rect(x + w - 1, y + 1, 1, h - 2)

type Reach = Readonly<{ up: number; down: number; across: number }>
/** Room round the boots of whoever stands at `at`, in tiles, as a box on the glass. */
const roomFor =
  ({ up, down, across }: Reach) =>
  (at: { x: number; y: number }, { scale, position }: Container): Box => {
    const tile = TILE_PX * scale.x
    const [x, y] = [position.x + at.x * tile, position.y + (at.y + CHAR_FOOT_OFFSET) * tile]
    return { left: x - across * tile, top: y - up * tile, right: x + across * tile, bottom: y + down * tile }
  }
/** The player's own sprite. */
const bodyBox = roomFor({ up: 1.55, down: 0, across: 0.35 })
/** A fallen friend, and the call for help drawn round them. */
const fallenBox = roomFor({ up: 2.4, down: 0.25, across: 0.95 })

const printed = (fill: number): Text => {
  const t = new Text({ text: '', style: { fontFamily: 'monospace', fontSize: FONT_PX, fontWeight: 'bold', fill }, resolution: 2 })
  t.anchor.set(0, 0.5)
  return t
}

export class UseTagLayer {
  readonly root = new Container()
  private readonly plate = new Graphics()
  private readonly key = printed(INK)
  private readonly text = printed(0xffffff)
  /** What the plate was last drawn for. */
  private drawn = ''
  private on: { id: number; side: Side } | undefined

  constructor() {
    this.root.eventMode = 'none'
    this.root.visible = false
    this.root.addChild(this.plate, this.key, this.text)
  }

  /** `world` holds this frame's camera. `taken` is the HUD, read only when there
   * is a tag to place. */
  update(tag: UseTag | undefined, key: string | undefined, world: Container, screen: { width: number; height: number }, taken: () => readonly Box[]): void {
    const zoom = world.scale.x
    const at = tag && { x: world.position.x + tag.x * TILE_PX * zoom, y: world.position.y + tag.y * TILE_PX * zoom }
    const cap = tag?.acts ? key : undefined
    const scale = tagScale(zoom)
    const size = tag && tagSize(tag.text, cap)
    const spot =
      at &&
      size &&
      tagSpot({
        at,
        tile: TILE_PX * zoom,
        size: { w: size.w * scale, h: size.h * scale },
        prefer: tag.below ? 'below' : 'above',
        was: this.on?.id === tag.id && this.on.side !== (tag.below ? 'above' : 'below') ? this.on.side : undefined,
        screen: { w: screen.width, h: screen.height },
        taken: [...taken(), bodyBox(tag.self, world), ...tag.fallen.map((at) => fallenBox(at, world))],
      })
    this.root.visible = !!spot
    if (!tag || !at || !size || !spot) {
      this.on = undefined
      return
    }
    this.on = { id: tag.id, side: spot.side }
    // Whole pixels, or the print shimmers as the camera eases.
    this.root.position.set(Math.round(spot.x), Math.round(spot.y))
    this.root.scale.set(scale)
    this.root.alpha = tag.alpha

    const tail = Math.round(Math.min(Math.max((at.x - spot.x) / scale, TAIL + 3), size.w - TAIL - 3))
    const now = `${tag.text}|${cap}|${tag.acts}|${spot.side}|${tail}`
    if (now === this.drawn) return
    this.drawn = now
    const { w } = size
    const g = this.plate.clear()
    chip(g, 0, 0, w, TAG_H).fill({ color: INK, alpha: 0.88 })
    const lit = { color: tag.acts ? PAPER : DIM, alpha: tag.acts ? 0.6 : 0.3 }
    g.rect(1, 0, w - 2, 1).rect(1, TAG_H - 1, w - 2, 1).rect(0, 1, 1, TAG_H - 2).rect(w - 1, 1, 1, TAG_H - 2).fill(lit)
    for (let i = 0; i < TAIL; i++) {
      const [half, mid] = [TAIL - i, TAG_H / 2]
      if (spot.side === 'above') g.rect(tail - half, TAG_H + i, half * 2, 1)
      else if (spot.side === 'below') g.rect(tail - half, -1 - i, half * 2, 1)
      else g.rect(spot.side === 'right' ? -1 - i : w + i, mid - half, 1, half * 2)
    }
    g.fill({ color: INK, alpha: 0.88 })
    let x = PAD_X
    this.key.visible = !!cap
    if (cap) {
      const kw = keyWidth(cap)
      const y = (TAG_H - KEY_H) / 2
      x -= 3
      chip(g, x, y, kw, KEY_H).fill({ color: PAPER })
      g.rect(x + 1, y + KEY_H - 2, kw - 2, 2).fill({ color: KEY_EDGE })
      this.key.text = cap
      this.key.position.set(x + (kw - textWidth(cap)) / 2, TAG_H / 2 - 1)
      x += kw + KEY_GAP
    }
    this.text.text = tag.text
    this.text.style.fill = tag.acts ? PAPER : DIM
    this.text.position.set(x, TAG_H / 2)
  }
}
