/**
 * Player marker MODEL — pure geometry and style for the tiny feet rings that
 * make a co-op crew readable. DOM-free and pixi-free so all of it is
 * unit-tested; `playerMarkerLayer.ts` is a thin pixi draw on top.
 *
 * ── TINY CIRCLES, NOTHING ELSE ───────────────────────────────────────────────
 *
 * Earlier versions of this marker grew a second rim, four cardinal ticks, a
 * breathing pulse and a floating name label — each addition individually
 * justified, but the sum sat on top of the character it was supposed to be
 * labelling. This version is deliberately minimal: a small ring at the feet,
 * colour-coded, nothing that grows, animates, or adds a second shape EXCEPT
 * the downed X below — kept because it is the one shape a bleeding-out
 * teammate's life may depend on reading correctly with no colour vision.
 *
 *   - "who is that?"     → a teammate's own slot colour, thin and quiet.
 *   - "which one is ME?" → white, and very slightly bigger — the only two
 *                          differences from a teammate ring. No second rim,
 *                          no ticks, no motion.
 *   - "and on one TV?"   → there "me" is any of you, so white says nothing. Each
 *                          who plays on this very screen has a full ring in
 *                          their own colour, player one included, with as many
 *                          gaps as their number: mint and orange are one colour
 *                          to some eyes.
 *   - "who is DOWN?"     → the ring turns the alarm red AND gets a struck
 *                          X — the one place this file still pairs colour
 *                          with a shape, because red-on-red-floor is a real,
 *                          measured colourblind failure (see DOWNED_COLOR_INT
 *                          in playerIdentity.ts).
 *
 * ── WHY A RING AT THE FEET ──────────────────────────────────────────────────
 *
 * A marker centred on the body covers the character art it labels. A ring at
 * the FEET is anchored to the thing it marks, scales with the camera, and
 * — as long as it stays small — leaves the sprite fully visible above it.
 */

import { DOWNED_COLOR_INT, playerColorInt, slotIndex } from './playerIdentity'

/** Ground rings are squashed to read as lying ON the floor, not as a halo. */
export const GROUND_SQUASH = 0.52

/** Ring radii in TILES — deliberately tiny: a mark at the shoes, not a halo
 * around the shins. Yours is only slightly bigger than a teammate's. */
export const SELF_RADIUS = 0.22
export const MATE_RADIUS = 0.16
/** On a screen two or more share. Room for four gaps, and still at the shoes. */
export const SOFA_RADIUS = 0.28
/** How wide a gap is, in world pixels: what is left of it on a TV with the camera a step back. */
export const GAP = 4

/** Everything the model needs about one player to style their marker. */
export interface MarkerSubject {
  /** Player slot (`playerCtl.playerId`) — the deterministic identity source. */
  slot: number
  /** Is this the player holding the phone? */
  self: boolean
  /** One of two or more who play on this very screen (`view.sofa`, and `self` with them). */
  sofa?: boolean
  /** Downed and bleeding out (revivable). */
  downed: boolean
}

/** A fully resolved marker, in world tiles / world pixels. */
export interface MarkerStyle {
  color: number
  /** Ring radius in tiles (x); multiply by GROUND_SQUASH for y. */
  radius: number
  /** Stroke width in world pixels. */
  width: number
  alpha: number
  /** Struck-through X — downed only, the one non-colour cue this file keeps. */
  cross: boolean
  /** Gaps in the ring, 0 for a whole one: the number on their plate, for eyes that cannot
   * go by the colour. */
  gaps: number
}

/** A controller each: more than four on one sofa is a party, and they share. */
const MOST_GAPS = 4

/** Resolve one player's marker. Static — nothing here reads the clock or the
 * render tick, so there is nothing to animate and nothing to keep in sync. */
export const markerStyle = (s: MarkerSubject): MarkerStyle => {
  const slotColor = playerColorInt(s.slot)
  if (s.downed) {
    const mine = s.self || !!s.sofa
    return { color: DOWNED_COLOR_INT, radius: mine ? SELF_RADIUS : MATE_RADIUS, width: mine ? 2 : 1.5, alpha: 0.85, cross: true, gaps: 0 }
  }
  if (s.sofa) return { color: slotColor, radius: SOFA_RADIUS, width: 1.75, alpha: 0.95, cross: false, gaps: (slotIndex(s.slot) % MOST_GAPS) + 1 }
  if (s.self) {
    // White, not a saturated hue: it wins on VALUE against the brown/green
    // palette without adding another loud colour to a busy fight.
    return { color: 0xffffff, radius: SELF_RADIUS, width: 1.5, alpha: 0.8, cross: false, gaps: 0 }
  }
  return { color: slotColor, radius: MATE_RADIUS, width: 1.25, alpha: 0.55, cross: false, gaps: 0 }
}

/** What is left of a ring round (0,0) with `gaps` gaps in it, each piece a line of x, y, x, y.
 * The first gap is in front and the rest go evenly round. A ring lying down is seen at
 * a slant, so a gap at its side takes more of a turn to look as wide as one in front. */
export const ringPieces = (gaps: number, rx: number, ry: number, open: number): number[][] => {
  const turn = (2 * Math.PI) / gaps
  const middle = (k: number): number => Math.PI / 2 + k * turn
  const half = (at: number): number => open / 2 / Math.hypot(rx * Math.sin(at), ry * Math.cos(at))
  const steps = Math.ceil(32 / gaps)
  return Array.from({ length: gaps }, (_, k) => {
    const from = middle(k) + half(middle(k))
    const to = middle(k + 1) - half(middle(k + 1))
    return Array.from({ length: steps + 1 }, (_, i) => from + ((to - from) * i) / steps).flatMap((at) => [rx * Math.cos(at), ry * Math.sin(at)])
  })
}

/** Draw order for the markers: downed LAST so the emergency paints on top, then
 * whoever plays on this screen, then teammates by slot (stable — never reorders per frame). */
export const markerOrder = <T extends MarkerSubject>(subjects: readonly T[]): T[] =>
  subjects
    .slice()
    .sort((a, b) => Number(a.downed) - Number(b.downed) || Number(a.self || !!a.sofa) - Number(b.self || !!b.sofa) || a.slot - b.slot)
