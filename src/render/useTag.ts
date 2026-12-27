// Where the Use tag (ui/useHintModel.ts) goes on the glass, in screen px: beside
// the thing it names, whole, and clear of the HUD. Pure geometry; useTagLayer.ts
// paints it.

import type { Box } from '../ui/locatorModel'

export type Side = 'above' | 'below' | 'left' | 'right'

export interface TagSpot {
  /** Top left corner. */
  x: number
  y: number
  side: Side
  /** Not right by its thing, but past something else that is. */
  far?: true
}

/** Clear glass kept round the tag, at the screen edge and at the HUD. */
export const TAG_MARGIN = 6
/** The clear glass it wants before it moves back to its usual side. */
const AMPLE_MARGIN = 14

/** One monospace character at FONT_PX (0.6 em, on every phone's font). */
export const FONT_PX = 12
const CHAR_W = FONT_PX * 0.61
export const TAG_H = 20
export const PAD_X = 7
export const KEY_H = 14
const KEY_PAD = 4
export const KEY_GAP = 5

export const textWidth = (text: string): number => Math.ceil(text.length * CHAR_W)
/** The keycap: square for one letter, wider for `Button 17`. */
export const keyWidth = (key: string): number => Math.max(KEY_H, textWidth(key) + KEY_PAD * 2)

/** Two keycaps on one tag, for two pairs of hands, stand this far apart. */
export const KEYS_APART = 2

export const tagSize = (text: string, keys: readonly string[]): { w: number; h: number } => ({
  w: PAD_X * 2 + textWidth(text) + (keys.length ? keys.reduce((w, key) => w + keyWidth(key) + KEYS_APART, -KEYS_APART) + KEY_GAP - 3 : 0),
  h: TAG_H,
})

/** The tag rides the world but is read like the HUD: full size however far the
 * camera pulls back, and only so big when it closes in. */
export const tagScale = (zoom: number): number => Math.min(1.5, Math.max(1, zoom))

/** How far the tag stands off the middle of its thing, in tiles. */
const STAND_OFF: Record<Side, number> = { above: 0.85, below: 0.75, left: 0.75, right: 0.75 }

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), Math.max(lo, hi))

/** Two signs to one thing lie one on the other, this close. */
const STACKED = 2

/** On the outer side of a sign that hangs there already. Undefined where the glass ends
 * or something else is in the way. */
export const stackSpot = (q: { on: Box; side: Side; size: { w: number; h: number }; screen: { w: number; h: number }; taken: readonly Box[] }): TagSpot | undefined => {
  const { on, side, size, screen } = q
  const x = clamp((on.left + on.right - size.w) / 2, TAG_MARGIN, screen.w - TAG_MARGIN - size.w)
  const y = side === 'below' ? on.bottom + STACKED : on.top - STACKED - size.h
  if (y < TAG_MARGIN || y + size.h > screen.h - TAG_MARGIN) return undefined
  if (q.taken.some((h) => h.left < x + size.w && h.right > x && h.top < y + size.h && h.bottom > y)) return undefined
  return { side, x, y }
}

export const tagSpot = (q: {
  /** Middle of the thing. */
  at: { x: number; y: number }
  /** Screen px a tile covers. */
  tile: number
  size: { w: number; h: number }
  prefer: Side
  /** The side it is on now, which it leaves only for ample room elsewhere. */
  was?: Side
  wasFar?: boolean
  screen: { w: number; h: number }
  taken: readonly Box[]
}): TagSpot | undefined => {
  const { at, tile, size, screen } = q
  if (!(at.x >= 0 && at.y >= 0 && at.x <= screen.w && at.y <= screen.h)) return undefined

  const spot = (side: Side, further = 0): TagSpot => {
    const off = STAND_OFF[side] * tile + further
    if (side === 'left' || side === 'right') {
      const x = side === 'left' ? at.x - off - size.w : at.x + off
      return { side, x, y: clamp(at.y - size.h / 2, TAG_MARGIN, screen.h - TAG_MARGIN - size.h) }
    }
    const y = side === 'above' ? at.y - off - size.h : at.y + off
    // Slide along the row to the gap over the thing, between the glass's edges
    // and whatever stands in the row.
    let lo = TAG_MARGIN
    let hi = screen.w - TAG_MARGIN - size.w
    for (const h of q.taken) {
      if (!(h.top < y + size.h + TAG_MARGIN && h.bottom > y - TAG_MARGIN)) continue
      if (h.right < at.x) lo = Math.max(lo, h.right + TAG_MARGIN)
      else if (h.left > at.x) hi = Math.min(hi, h.left - TAG_MARGIN - size.w)
    }
    return { side, x: clamp(at.x - size.w / 2, lo, hi), y }
  }
  /** How much of a tag at `s`, and `margin` round it, would be lost, in square px. */
  const lost = (s: TagSpot, margin = TAG_MARGIN): number => {
    const [l, t, r, b] = [s.x - margin, s.y - margin, s.x + size.w + margin, s.y + size.h + margin]
    const on = Math.max(0, Math.min(r, screen.w) - Math.max(l, 0)) * Math.max(0, Math.min(b, screen.h) - Math.max(t, 0))
    let bad = (r - l) * (b - t) - on
    for (const h of q.taken) bad += Math.max(0, Math.min(r, h.right) - Math.max(l, h.left)) * Math.max(0, Math.min(b, h.bottom) - Math.max(t, h.top)) || 0
    return bad
  }

  const other: Side = q.prefer === 'below' ? 'above' : 'below'
  const order: Side[] = [...(q.was ? [q.was] : []), q.prefer, other, 'right', 'left']
  const past = (side: Side): TagSpot => ({ ...spot(side, size.h + TAG_MARGIN), far: true })
  const spots = order.map((side, i) => (i === 0 && q.was && q.wasFar ? past(side) : spot(side)))
  if (q.was) {
    const home = spot(q.prefer)
    if (lost(home, AMPLE_MARGIN) < 0.5) return home
  }
  // With somebody's sign on every side of it: over the top of that one, or under it.
  return [...spots, past(q.prefer), past(other)].find((s) => lost(s) < 0.5) ?? spots.reduce((a, b) => (lost(b) < lost(a) ? b : a))
}
