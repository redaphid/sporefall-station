import { ARCHETYPE_SCALE, TILE_PX } from '../render/art'
import { storeyBadge } from '../game/stairs'
import { appliedCenter } from '../render/cameraModel'

/**
 * Co-op teammate locator (issue #34). Pure geometry so it's fully unit-tested:
 * screens.ts feeds it the camera/screen state each frame and renders the DOM
 * overlays it returns (atan2 on the world delta, rounded distance) — no pixi
 * involvement, DOM markers only. ALL objective/teammate indicators route
 * through here; there is deliberately no other projection or compass path.
 */

// Identity colour/label is ONE table for the whole game (render/playerIdentity.ts)
// — the off-screen arrow here and the feet ring drawn in world space must agree,
// or "follow the teal arrow" leads you to the wrong body. Re-exported so the
// existing DOM call sites keep importing it from the locator.
export { DOWNED_COLOR, playerColor, playerLabel } from '../render/playerIdentity'
import { DOWNED_COLOR, playerColor, playerLabel } from '../render/playerIdentity'

/** A teammate as the locator sees them — a player entity that is not `self`. */
export interface Teammate {
  playerId: number
  x: number
  y: number
  downed: boolean
  /** Still holding a hand of cards. */
  choosing?: boolean
  /** Storeys above (+) or below (-) the viewer; x/y are then the teammate's
   * position re-expressed on the viewer's storey. Absent = same storey. */
  dz?: number
}

/** Everything screens.ts must know to project world → screen, mirroring Camera.apply. */
export interface CameraState {
  /** Camera centre in world tiles (unclamped, as the follow target left it). */
  x: number
  y: number
  zoom: number
  screenW: number
  screenH: number
  levelW: number
  levelH: number
  /** Origin of the clamp rect — the viewer's storey on a multi-storey floor
   * (stairs.ts storeyBounds). Absent = 0, the whole level. */
  levelX0?: number
  levelY0?: number
}

/** One teammate's on-screen marker (visible) or off-screen edge arrow (radar). */
export interface LocatorMarker {
  playerId: number
  color: string
  label: string
  downed: boolean
  choosing: boolean
  /** Visible on-screen → name caret at (sx,sy); off-screen → edge arrow at (sx,sy). */
  onScreen: boolean
  /** Screen px: the caret anchor when on-screen, the edge-pinned arrow when off. */
  sx: number
  sy: number
  /** Off-screen only: glyph rotation (rad) and rounded world distance for the label. */
  angle: number
  dist: number
  /** Storey offset (see Teammate.dz); 0 on the viewer's storey. */
  dz: number
}

/** Pixels the marker anchor is inset from the raw screen edge so carets/arrows don't clip. */
const EDGE_MARGIN = 28

/**
 * Project a world tile coord to a screen pixel, replicating Camera.apply's edge
 * clamp exactly (read-only — the renderer is untouched). Shake is intentionally
 * ignored: it's sub-pixel jitter that would only make markers twitch.
 */
export const projectToScreen = (wx: number, wy: number, cam: CameraState): { x: number; y: number } => {
  const T = TILE_PX * cam.zoom
  // The APPLIED camera centre — the shared soft-edge clamp (cameraModel.ts),
  // identical to what Camera.apply renders with. Never re-derive it here: a
  // divergent clamp misplaces every marker precisely in map corners.
  const c = appliedCenter(cam.x, cam.y, T, cam.screenW, cam.screenH, cam.levelW, cam.levelH, cam.levelX0, cam.levelY0)
  return { x: cam.screenW / 2 + (wx - c.x) * T, y: cam.screenH / 2 + (wy - c.y) * T }
}

/**
 * Inverse of {@link projectToScreen}: a screen pixel back to a world tile coord,
 * replicating Camera.apply's edge clamp exactly (read-only — the renderer is
 * untouched). Used to turn a tap/click into the world point under it so the
 * nearest entity can be picked. `projectToScreen(screenToWorld(p)) === p`.
 */
export const screenToWorld = (sx: number, sy: number, cam: CameraState): { x: number; y: number } => {
  const T = TILE_PX * cam.zoom
  const c = appliedCenter(cam.x, cam.y, T, cam.screenW, cam.screenH, cam.levelW, cam.levelH, cam.levelX0, cam.levelY0)
  return { x: c.x + (sx - cam.screenW / 2) / T, y: c.y + (sy - cam.screenH / 2) / T }
}

/**
 * Locate ONE world point relative to the viewer: on-screen → its projected
 * screen position; off-screen → an edge-pinned anchor with the glyph rotation
 * to point at it. `angle`/`dist` are measured from `from` (usually the player)
 * so the readout means "that way, N tiles". Returns undefined on any non-finite
 * input (never emit a NaN-transformed DOM node). Shared by the co-op teammate
 * locator and the mission-objective indicator.
 */
export interface PointMarker {
  onScreen: boolean
  /** Screen px: the projected point when on-screen, the edge-pinned anchor when off. */
  sx: number
  sy: number
  /** Rotation (rad) of a ➤ glyph pointing from `from` toward the target. */
  angle: number
  /** Rounded world-tile distance from `from` to the target. */
  dist: number
}

export const pointMarker = (
  from: { x: number; y: number },
  target: { x: number; y: number },
  cam: CameraState,
): PointMarker | undefined => {
  if (!Number.isFinite(from.x) || !Number.isFinite(from.y)) return undefined
  if (!Number.isFinite(target.x) || !Number.isFinite(target.y)) return undefined
  const dx = target.x - from.x
  const dy = target.y - from.y
  // ➤ points east at 0°, matching world +x; +y is screen-down.
  const angle = Math.atan2(dy, dx)
  const dist = Math.round(Math.hypot(dx, dy))
  const p = projectToScreen(target.x, target.y, cam)
  const onScreen =
    p.x >= EDGE_MARGIN && p.x <= cam.screenW - EDGE_MARGIN && p.y >= EDGE_MARGIN && p.y <= cam.screenH - EDGE_MARGIN
  if (onScreen) return { onScreen: true, sx: p.x, sy: p.y, angle, dist }
  const edge = edgePoint(angle, cam.screenW, cam.screenH, EDGE_MARGIN, EDGE_MARGIN)
  return { onScreen: false, sx: edge.x, sy: edge.y, angle, dist }
}

/**
 * Build the render list for the co-op locator. Off-screen teammates become an
 * edge-pinned arrow (rotated toward them, world distance readout); visible ones
 * become an on-screen caret at their projected position. Downed teammates sort
 * last so their red marker paints on top. Skips any teammate with a non-finite
 * position (never emit a NaN-transformed DOM node).
 */
export const locatorMarkers = (self: { x: number; y: number }, teammates: readonly Teammate[], cam: CameraState): LocatorMarker[] => {
  const markers: LocatorMarker[] = []
  for (const t of teammates) {
    const m = pointMarker(self, t, cam)
    if (!m) continue
    const color = t.downed ? DOWNED_COLOR : playerColor(t.playerId)
    const dz = t.dz ?? 0
    // Off-storey: the storey badge rides the label ("P2 ▲1").
    const label = dz === 0 ? playerLabel(t.playerId) : `${playerLabel(t.playerId)} ${storeyBadge(dz)}`
    markers.push({ playerId: t.playerId, color, label, downed: t.downed, choosing: !!t.choosing, ...m, dz })
  }
  // Alive first, downed last → downed carets/arrows render on top (higher priority).
  markers.sort((a, b) => Number(a.downed) - Number(b.downed))
  return markers
}

/** A rectangle on the stage, in stage px. */
export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/** Do two boxes share any room? Side by side is not sharing. */
export const meets = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/** The box of half-size `half` around `at`. */
export const boxAround = (at: { x: number; y: number }, half: { w: number; h: number }): Box => ({
  left: at.x - half.w,
  top: at.y - half.h,
  right: at.x + half.w,
  bottom: at.y + half.h,
})

/** Clear space kept between an arrow and the HUD element it stops at. */
const HUD_GAP = 6
/** The same between its words and the end of the glass, where a bezel, a rounded
 * corner or a TV that shows a little less would eat the last letter. */
const GLASS_GAP = 8

/**
 * Where an off-screen arrow of half-size `half` sits: at the screen edge like
 * {@link pointMarker}'s anchor, but pulled in along its own bearing until it
 * touches none of `boxes` (the HUD, as drawn this frame). Staying on the bearing
 * keeps the arrow pointing the right way. A box over the screen centre (the
 * run-over screen) leaves nothing to back into, so there the arrow takes the
 * nearest clear spot along the edge, if any; a box along a whole side (what a phone
 * keeps for its camera) moves the edge in. Empty and non-finite boxes are ignored.
 * `from` starts it there instead of at the edge: at something in view, under the HUD.
 */
export const arrowAnchor = (
  angle: number,
  screenW: number,
  screenH: number,
  half: { w: number; h: number },
  boxes: readonly Box[],
  from?: { x: number; y: number },
): { x: number; y: number } => {
  const hw = Number.isFinite(half.w) ? half.w : 0
  const hh = Number.isFinite(half.h) ? half.h : 0
  const cx = screenW / 2
  const cy = screenH / 2
  // A label wider than the usual inset gets a wider one, so it stays whole.
  const edgeAt = (a: number): { x: number; y: number } =>
    edgePoint(a, screenW, screenH, Math.max(EDGE_MARGIN, hw + GLASS_GAP), Math.max(EDGE_MARGIN, hh + GLASS_GAP))
  const edge = from ?? edgeAt(angle)
  const inside = (b: Box, x: number, y: number): boolean => x > b.left && x < b.right && y > b.top && y < b.bottom
  const all = boxes
    .filter((b) => [b.left, b.top, b.right, b.bottom].every(Number.isFinite) && b.right > b.left && b.bottom > b.top)
    .map((b) => ({
      left: b.left - hw - HUD_GAP,
      right: b.right + hw + HUD_GAP,
      top: b.top - hh - HUD_GAP,
      bottom: b.bottom + hh + HUD_GAP,
    }))
  const grown = all.filter((b) => !inside(b, cx, cy))
  const outOf = (these: readonly Box[], p: { x: number; y: number }): { x: number; y: number } => {
    const dx = p.x - cx
    const dy = p.y - cy
    // `s` runs from the screen centre (0) to `p` (1). Backing out of one box can
    // land in another, so repeat; every step moves inward, so each box acts once.
    let s = 1
    for (let pass = 0; pass <= these.length; pass++) {
      const before = s
      for (const b of these) {
        const x = cx + dx * s
        const y = cy + dy * s
        if (!inside(b, x, y)) continue
        const enterX = dx === 0 ? 0 : ((dx > 0 ? b.left : b.right) - cx) / dx
        const enterY = dy === 0 ? 0 : ((dy > 0 ? b.top : b.bottom) - cy) / dy
        s = Math.min(s, Math.max(enterX, enterY, 0))
      }
      if (s === before) break
    }
    return { x: cx + dx * s, y: cy + dy * s }
  }
  const at = outOf(grown, edge)
  const blocked = (p: { x: number; y: number }): boolean => all.some((b) => inside(b, p.x, p.y))
  if (grown.length === all.length || !blocked(at)) return at
  const sides = grown.filter((b) => (b.left <= 0 && b.right >= screenW) || (b.top <= 0 && b.bottom >= screenH))
  for (let deg = 1; deg <= 180; deg++)
    for (const turn of [deg, -deg]) {
      const p = outOf(sides, edgeAt(angle + (turn * Math.PI) / 180))
      if (!blocked(p)) return p
    }
  return at
}

/** How far a mark must come out from under the HUD before it stands on its target
 * again. Whoever hugs a wall there would otherwise see it blink. */
const OUT_BY = 10

/** Is a mark in `box` under any of `hud`? `was`: it was, a frame ago. */
export const underHud = (box: Box, hud: readonly Box[], was: boolean): boolean => {
  const by = was ? OUT_BY : 0
  const wide = { left: box.left - by, top: box.top - by, right: box.right + by, bottom: box.bottom + by }
  return hud.some((b) => meets(wide, b))
}

/** The player's own body, standing at `self` in the world. No arrow stands on it. */
export const ownBody = (self: { x: number; y: number }, cam: CameraState): Box => {
  const { x, y } = projectToScreen(self.x, self.y, cam)
  return { left: x - 20, top: y - 44, right: x + 20, bottom: y + 16 }
}

/** The boss's: as much bigger as he is drawn, from the feet up. */
export const bossBody = (at: { x: number; y: number }, cam: CameraState): Box => {
  const { left, top, right, bottom } = ownBody(at, cam)
  const [middle, big] = [(left + right) / 2, ARCHETYPE_SCALE.boss]
  return { left: middle - (middle - left) * big, top: bottom - (bottom - top) * big, right: middle + (right - middle) * big, bottom }
}

/** Clear space between two arrows that stand side by side. */
const ARROW_GAP = 4
/** A step along the bearing, toward the player, counts for this many steps to the side. */
const INWARD_COST = 3
/** How many px nearer the other side must be before an arrow crosses over to it.
 * Two friends walking abreast trade bearings all the time; their arrows should not. */
const CROSS_OVER = 40

/**
 * Two arrows that want the same spot stand side by side. `at` is an arrow's own
 * place ({@link arrowAnchor}), `taken` where others already stand, `hud` what it
 * has to keep clear of. It moves the least it can, along the screen edge rather
 * than in toward the player. `was` is the step it took last frame: it stays on
 * that side until the other is clearly nearer. Undefined with no room at all: an
 * arrow left out is better than one on top of something.
 */
export const stepAside = (
  at: { x: number; y: number },
  angle: number,
  screenW: number,
  screenH: number,
  half: { w: number; h: number },
  taken: readonly Box[],
  hud: readonly Box[],
  was?: { x: number; y: number },
): { x: number; y: number } | undefined => {
  const grown = (gap: number) => (b: Box): Box => ({
    left: b.left - half.w - gap,
    top: b.top - half.h - gap,
    right: b.right + half.w + gap,
    bottom: b.bottom + half.h + gap,
  })
  const inside = (b: Box, x: number, y: number): boolean => x > b.left && x < b.right && y > b.top && y < b.bottom
  const others = taken.map(grown(ARROW_GAP))
  if (!others.some((b) => inside(b, at.x, at.y))) return at
  const all = [...others, ...hud.map(grown(1))] // it is put down on a whole px
  const [mx, my] = [half.w + GLASS_GAP, half.h + GLASS_GAP]
  const fits = (x: number, y: number): boolean => x >= mx && x <= screenW - mx && y >= my && y <= screenH - my && !all.some((b) => inside(b, x, y))
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
  let best: { x: number; y: number } | undefined
  let least = Infinity
  // The nearest clear spot touches the side of something: try every such pair.
  const xs = [at.x, ...all.flatMap((b) => [b.left, b.right])]
  const ys = [at.y, ...all.flatMap((b) => [b.top, b.bottom])]
  for (const x of xs)
    for (const y of ys) {
      const [dx, dy] = [x - at.x, y - at.y]
      const turned = was ? dx * was.x + dy * was.y <= 0 : false
      const cost = Math.hypot(dy * cos - dx * sin, INWARD_COST * (dx * cos + dy * sin)) + (turned ? CROSS_OVER : 0)
      if (cost < least && fits(x, y)) [best, least] = [{ x, y }, cost]
    }
  return best
}

/** Where a ray from screen-centre at `angle` meets the inset screen rect. */
const edgePoint = (angle: number, screenW: number, screenH: number, marginX: number, marginY: number): { x: number; y: number } => {
  const cx = screenW / 2
  const cy = screenH / 2
  const halfW = Math.max(0, cx - marginX)
  const halfH = Math.max(0, cy - marginY)
  const dx = Math.cos(angle)
  const dy = Math.sin(angle)
  const tx = dx !== 0 ? halfW / Math.abs(dx) : Infinity
  const ty = dy !== 0 ? halfH / Math.abs(dy) : Infinity
  const t = Math.min(tx, ty)
  // t is finite whenever the screen has area; guard the pathological zero-size case.
  return Number.isFinite(t) ? { x: cx + dx * t, y: cy + dy * t } : { x: cx, y: cy }
}
