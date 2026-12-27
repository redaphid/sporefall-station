// Paints the Use tags: a small dark label by the thing in reach, with the button
// to press if pressing it does anything. There is one, or on a shared screen one for
// everybody who stands at something. ui/useSigns.ts decides what it says, useTag.ts
// where it hangs. It sits on the stage over the world, not in
// it: the world is drawn at three quarters of a pixel (backbuffer.ts), which is
// mush for print this small, and would swell and shrink it with the zoom.

import { Container, Graphics, Text } from 'pixi.js'
import type { Box } from '../ui/locatorModel'
import type { UseSign } from '../ui/useSigns'
import { CHAR_FOOT_OFFSET } from './anim'
import { TILE_PX } from './art'
import { FONT_PX, KEY_GAP, KEY_H, KEYS_APART, keyWidth, PAD_X, stackSpot, TAG_H, tagScale, tagSize, tagSpot, textWidth, type Side, type TagSpot } from './useTag'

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

/** Where a sign hangs: which side of its thing, and the glass it covers. */
export interface Hung {
  side: Side
  box: Box
}

export class UseTagLayer {
  readonly root = new Container()
  private readonly plate = new Graphics()
  private readonly keys: Text[] = []
  private readonly text = printed(0xffffff)
  /** What the plate was last drawn for. */
  private drawn = ''
  private on: { id: number; side: Side; far?: true } | undefined

  constructor() {
    this.root.eventMode = 'none'
    this.root.visible = false
    this.root.addChild(this.plate, this.text)
  }

  /** What it hangs by, while it does. */
  get at(): number | undefined {
    return this.on?.id
  }

  /** `world` holds this frame's camera. `taken` is the HUD, read only when there
   * is a tag to place. `onto`: another sign of the same thing, to lie on. Returns the
   * glass it covers, and which side of the thing that is. */
  update(tag: UseSign | undefined, world: Container, screen: { width: number; height: number }, taken: () => readonly Box[], onto?: Hung): Hung | undefined {
    const zoom = world.scale.x
    const at = tag && { x: world.position.x + tag.x * TILE_PX * zoom, y: world.position.y + tag.y * TILE_PX * zoom }
    const scale = tagScale(zoom)
    const size = tag && tagSize(tag.text, tag.keys)
    let spot: TagSpot | undefined
    let stacked = false
    if (tag && at && size) {
      const [box, glass] = [{ w: size.w * scale, h: size.h * scale }, { w: screen.width, h: screen.height }]
      const inTheWay = [...taken(), ...tag.stand.map((at) => bodyBox(at, world)), ...tag.fallen.map((at) => fallenBox(at, world))]
      spot = onto && stackSpot({ on: onto.box, side: onto.side, size: box, screen: glass, taken: inTheWay })
      stacked = !!spot
      spot ??= tagSpot({
        at,
        tile: TILE_PX * zoom,
        size: box,
        prefer: tag.below ? 'below' : 'above',
        was: this.on?.id === tag.id && this.on.side !== (tag.below ? 'above' : 'below') ? this.on.side : undefined,
        wasFar: this.on?.far,
        screen: glass,
        taken: inTheWay,
      })
    }
    this.root.visible = !!spot
    if (!tag || !at || !size || !spot) {
      this.on = undefined
      return undefined
    }
    this.on = { id: tag.id, side: spot.side, far: spot.far }
    // Whole pixels, or the print shimmers as the camera eases.
    this.root.position.set(Math.round(spot.x), Math.round(spot.y))
    this.root.scale.set(scale)
    this.root.alpha = tag.alpha
    this.print(tag, stacked ? undefined : spot.side, at.x, scale, size.w)
    const { x, y } = this.root.position
    return { side: spot.side, box: { left: x, top: y, right: x + size.w * scale, bottom: y + size.h * scale } }
  }

  /** `side`: of the thing, which the tail points at. One that lies on another has none. */
  private print(tag: UseSign, side: Side | undefined, over: number, scale: number, w: number): void {
    const tail = Math.round(Math.min(Math.max((over - this.root.position.x) / scale, TAIL + 3), w - TAIL - 3))
    const now = `${tag.text}|${tag.keys.join()}|${tag.acts}|${tag.color}|${tag.ink}|${side}|${tail}`
    if (now === this.drawn) return
    this.drawn = now
    const g = this.plate.clear()
    chip(g, 0, 0, w, TAG_H).fill({ color: INK, alpha: 0.88 })
    const lit = { color: tag.color ?? (tag.acts ? PAPER : DIM), alpha: tag.color === undefined ? (tag.acts ? 0.6 : 0.3) : 1 }
    // The edge goes round the tail as well: on a dark wall nothing else of it shows.
    const across = side === 'above' || side === 'below'
    const [mid, end] = across ? [tail, w] : [TAG_H / 2, TAG_H]
    /** One px of the outline, or a run of them, `out` px outside that side. */
    const run = (on: Side, out: number, from: number, to: number): void => {
      if (on === 'above') g.rect(from, TAG_H - 1 + out, to - from, 1)
      else if (on === 'below') g.rect(from, -out, to - from, 1)
      else g.rect(on === 'right' ? -out : w - 1 + out, from, 1, to - from)
    }
    for (const on of ['above', 'below', 'left', 'right'] as const) {
      if (on !== side) run(on, 0, 1, (on === 'above' || on === 'below' ? w : TAG_H) - 1)
      else {
        run(on, 0, 1, mid - TAIL + 1)
        run(on, 0, mid + TAIL - 1, end - 1)
      }
    }
    for (let i = 0; side && i < TAIL; i++) {
      run(side, i + 1, mid - TAIL + i, mid - TAIL + i + 1)
      run(side, i + 1, mid + TAIL - i - 1, mid + TAIL - i)
    }
    g.fill(lit)
    if (side) {
      for (let i = 0; i < TAIL - 1; i++) run(side, i + 1, mid - TAIL + i + 1, mid + TAIL - i - 1)
      g.fill({ color: INK, alpha: 0.88 })
    }
    let x = PAD_X
    this.keys.forEach((k) => (k.visible = false))
    tag.keys.forEach((cap, i) => {
      const kw = keyWidth(cap)
      const y = (TAG_H - KEY_H) / 2
      x += i === 0 ? -3 : KEYS_APART - KEY_GAP
      chip(g, x, y, kw, KEY_H).fill({ color: PAPER })
      g.rect(x + 1, y + KEY_H - 2, kw - 2, 2).fill({ color: KEY_EDGE })
      const key = (this.keys[i] ??= this.root.addChildAt(printed(INK), i + 1))
      key.visible = true
      key.text = cap
      key.position.set(x + (kw - textWidth(cap)) / 2, TAG_H / 2 - 1)
      x += kw + KEY_GAP
    })
    this.text.text = tag.text
    this.text.style.fill = tag.ink ?? (tag.acts ? PAPER : DIM)
    this.text.position.set(x, TAG_H / 2)
  }
}

/** All of them. The first of them hangs where it would if it were alone; each of the
 * others keeps off those before it. */
export class UseSignsLayer {
  readonly root = new Container()
  /** What hangs there now, and the glass it covers. */
  shown: readonly (Hung & { sign: UseSign })[] = []
  private readonly tags: UseTagLayer[] = []

  constructor() {
    this.root.eventMode = 'none'
  }

  update(signs: readonly UseSign[], world: Container, screen: { width: number; height: number }, taken: () => readonly Box[]): void {
    const free = [...this.tags]
    const take = (i: number): UseTagLayer | undefined => (i < 0 ? undefined : free.splice(i, 1)[0])
    // Whichever hangs there already goes on hanging there: it knows on which side.
    const there = signs.map((sign) => take(free.findIndex((t) => t.at === sign.id)))
    const shown: (Hung & { sign: UseSign })[] = []
    let hud: readonly Box[] | undefined
    signs.forEach((sign, i) => {
      let tag = there[i] ?? take(free.length - 1)
      if (!tag) {
        tag = new UseTagLayer()
        this.tags.push(tag)
        this.root.addChild(tag.root)
      }
      const others = signs.flatMap((s) => (s === sign ? [] : s.stand)).map((at) => bodyBox(at, world))
      const onto = shown.filter((s) => s.sign.id === sign.id).pop()
      const hung = tag.update(sign, world, screen, () => [...(hud ??= taken()), ...shown.map((s) => s.box), ...others], onto)
      if (hung) shown.push({ sign, ...hung })
    })
    for (const tag of free) tag.update(undefined, world, screen, taken)
    this.shown = shown
  }
}
