// Pure text-layout math for the annotation overlay — extracted from the DOM so
// legibility is machine-checkable without a browser. The overlay measures real
// element sizes and feeds them here; these functions decide wrapping, on-screen
// clamping, entity-anchor offset, and de-overlap nudging. No DOM, no pixi.

import type { Box } from './locatorModel'

/** A positioned box in screen pixels. */
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** Max width a label line is allowed to reach (px). The overlay's per-line
 * `white-space:nowrap` + this wrap width keep rendered width under it. */
export const MAX_LABEL_WIDTH = 240
/** Hard ceiling on wrapped lines; longer text is truncated with an ellipsis. */
export const MAX_LABEL_LINES = 3
/** Characters per line the wrapper targets — calibrated so a nowrap line stays
 * comfortably under MAX_LABEL_WIDTH at the overlay's 13px system-ui font. */
export const WRAP_CHARS = 22
/** Line box height (px) the overlay renders each wrapped line at. */
export const LABEL_LINE_HEIGHT = 16
/** Minimum legible font size (px). */
export const MIN_FONT_PX = 13

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v)

/** Annotation text scale for a given viewport width: 1× at phone widths (≤760px,
 * where MIN_FONT_PX was calibrated) growing linearly to 2× at ≥1520px, so desktop
 * players can read banners/labels from couch distance. The overlay multiplies
 * font size, line height, and MAX_LABEL_WIDTH by this each frame. */
export const annotationScale = (viewportW: number): number => clamp(viewportW / 760, 1, 2)

/**
 * Word-wrap `text` into at most `maxLines` lines of at most `maxChars` chars,
 * breaking ONLY at word boundaries. A single word longer than `maxChars` is
 * hard-broken (the only case a break lands mid-word). Overflow past `maxLines`
 * is truncated with an ellipsis on the last line, so the box never grows
 * unbounded. Returns at least one line (possibly empty) for stable rendering.
 */
export const wrapLabel = (text: string, maxChars = WRAP_CHARS, maxLines = MAX_LABEL_LINES): string[] => {
  const words = text.split(/\s+/).filter((w) => w.length > 0)
  const lines: string[] = []
  let cur = ''
  const flush = (): void => {
    if (cur) lines.push(cur)
    cur = ''
  }
  for (let w of words) {
    // Hard-break a single oversized word across as many lines as it needs.
    while (w.length > maxChars) {
      flush()
      lines.push(w.slice(0, maxChars))
      w = w.slice(maxChars)
    }
    const candidate = cur ? `${cur} ${w}` : w
    if (candidate.length <= maxChars) cur = candidate
    else {
      flush()
      cur = w
    }
  }
  flush()
  if (lines.length === 0) return ['']
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines)
    const last = kept[maxLines - 1]
    // Trim room for the ellipsis without breaking the ≤ maxChars invariant.
    kept[maxLines - 1] = (last.length >= maxChars ? last.slice(0, maxChars - 1) : last).replace(/\s+$/, '') + '…'
    return kept
  }
  return lines
}

/**
 * Clamp a box's top-left so the WHOLE box stays within the viewport, inset by
 * `margin`. If the box is wider/taller than the viewport it is pinned to the
 * top-left inset (degenerate; real labels are far smaller than the screen).
 */
export const clampToViewport = (r: Rect, vw: number, vh: number, margin = 6): { x: number; y: number } => ({
  x: clamp(r.x, margin, Math.max(margin, vw - margin - r.w)),
  y: clamp(r.y, margin, Math.max(margin, vh - margin - r.h)),
})

/** True iff the box lies fully inside the viewport inset by `margin`. */
export const rectInViewport = (r: Rect, vw: number, vh: number, margin = 0): boolean =>
  r.x >= margin && r.y >= margin && r.x + r.w <= vw - margin && r.y + r.h <= vh - margin

/**
 * Top-left for a label anchored to an entity sprite at screen (sx,sy). Placed
 * horizontally centred on the sprite and lifted so its BOTTOM sits `gap` px above
 * the sprite point — the text never covers the sprite. If that would clip the top
 * of the screen, it flips BELOW the sprite instead.
 */
export const entityLabelAnchor = (
  sx: number,
  sy: number,
  w: number,
  h: number,
  gap = 20,
  topLimit = 6,
): { x: number; y: number } => {
  const above = sy - gap - h
  const y = above < topLimit ? sy + gap : above
  return { x: sx - w / 2, y }
}

/**
 * Top-left for the INSPECT CARD anchored to an entity at screen (sx,sy).
 * Placed beside the sprite (right of it, vertically centred, `gap` px away) so
 * the card reads like a callout; flips to the LEFT side when the right edge
 * would clip. Finally clamped fully on-screen — a card on an entity at the
 * screen corner slides inward rather than clipping. Same measured-then-clamped
 * discipline as the annotation labels.
 *
 * `keepOff` is print that lies over the card and would cover its name (the
 * objective, in the top centre): the card slides up or down, never across the
 * sprite, to the nearest height where the fewest of them do.
 */
export const cardAnchor = (
  sx: number,
  sy: number,
  w: number,
  h: number,
  vw: number,
  vh: number,
  keepOff: readonly Box[] = [],
  gap = 18,
  margin = 6,
): { x: number; y: number } => {
  const left = sx + gap + w > vw - margin ? sx - gap - w : sx + gap
  const { x, y } = clampToViewport({ x: left, y: sy - h / 2, w, h }, vw, vh, margin)
  const covered = (at: number): number =>
    keepOff.filter((b) => overlaps({ x, y: at, w, h }, { x: b.left, y: b.top, w: b.right - b.left, h: b.bottom - b.top })).length
  const spots = keepOff.flatMap((b) => [b.bottom + margin, b.top - margin - h]).filter((at) => at >= margin && at + h <= vh - margin)
  const [best] = [y, ...spots].map((at) => ({ at, covered: covered(at) })).sort((a, b) => a.covered - b.covered || Math.abs(a.at - y) - Math.abs(b.at - y))
  return { x, y: best.at }
}

/** Overlap in both axes exceeds `thr` px (i.e. the boxes visibly cover). */
export const overlaps = (a: Rect, b: Rect, thr = 2): boolean => {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return ox > thr && oy > thr
}

/** How far a note keeps from the point somebody stands at, in px at zoom 1: from the hair
 * down to the feet, and as wide as the shoulders. */
const BODY = { side: 8, up: 25, down: 14 }

/** The gap to ask {@link entityLabelAnchor} for: a note that stands there is left there. */
export const noteGap = (zoom = 1): number => (BODY.up + 1) * zoom

/** A note stands this much further off, px, rather than on somebody it is not about. */
const FOR_A_NEIGHBOUR = 40

type At = { x: number; y: number }

/** Who stands where on the screen. */
export interface Bystanders {
  /** Whom each box is about, if anybody. */
  about?: readonly (At | undefined)[]
  /** The player who reads all this. */
  you?: At
  /** How large they are drawn. */
  zoom?: number
  /** The highest a box may go: from above it would be pushed back into the picture, onto
   * whatever it had just got out of the way of. */
  top?: number
}

/**
 * Nudge boxes up or down so none overlap, preserving input order: earlier boxes hold
 * their place, later ones go to the nearest free one, below if above is as near.
 * Deterministic and side-effect-free — returns fresh rects. Two boxes at the same
 * point come out stacked with a `gap` between them.
 *
 * A note never hides the one it is about, nor you. It would rather not hide its
 * neighbours either, but it stays near its own: far off, it would seem to be about
 * somebody else.
 */
export const deOverlap = (rects: readonly Rect[], gap = 4, thr = 2, { about = [], you, zoom = 1, top = -Infinity }: Bystanders = {}): Rect[] => {
  const body = ({ x, y }: At): Rect => ({ x: x - BODY.side * zoom, y: y - BODY.up * zoom, w: 2 * BODY.side * zoom, h: (BODY.up + BODY.down) * zoom })
  const everybody = about.flatMap((at) => (at ? [body(at)] : []))
  const placed: Rect[] = []
  for (const [i, r] of rects.entries()) {
    const own = about[i]
    const keepOff = [...placed, ...(own ? [body(own)] : []), ...(you ? [body(you)] : [])]
    const price = (c: Rect): number => Math.abs(c.y - r.y) + FOR_A_NEIGHBOUR * zoom * everybody.filter((b) => overlaps(c, b, thr)).length
    const free = [r.y, ...[...keepOff, ...everybody].flatMap((p) => [p.y + p.h + gap, p.y - gap - r.h])]
      .filter((y) => y === r.y || y >= top)
      .map((y) => ({ ...r, y }))
      .filter((c) => !keepOff.some((p) => overlaps(c, p, thr)))
    placed.push(free.reduce((a, b) => (price(b) < price(a) ? b : a), free[0] ?? { ...r }))
  }
  return placed
}
