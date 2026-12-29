import type { Container } from 'pixi.js'
import { TILE_PX } from './art'
import { appliedCenter, OVERSCAN_FRAC } from './cameraModel'
import { decayShake, stackShake } from './juice'
import { anchoredCenter, clampZoom, smoothZoom, ZOOM_DEFAULT } from './zoomModel'

/** How long (s) a zoom gesture pauses player-follow so the anchored world point
 * really stays under the finger/cursor instead of being lerped away mid-gesture. */
const FOLLOW_HOLD_S = 0.3
/** A steady picture walks with you, and never travels: what it is to look at next is
 * farther off than this (tiles), so it is there at once. Nobody runs away from it. */
const GLIDE_MAX = 3

/** Camera in world (tile) coordinates, applied as a container translation. */
export class Camera {
  /** Fraction of the half-view allowed past a level edge (see cameraModel.ts). */
  static readonly OVERSCAN_FRAC = OVERSCAN_FRAC

  x = 0
  y = 0
  /** View-only magnification (1 = native), as drawn. Scales the world container; the
   * sim is untouched. Interpolates toward `target` each frame (see zoomModel). */
  zoom = 1
  private target = 1
  /** No closer than this, whatever they chose: it has stepped back to hold everybody
   * who plays on this screen (couchCamera.ts). */
  private closest = Infinity
  /** How large a zoom of 1 is drawn: less than 1 where the whole page is drawn larger
   * and the world is not to come closer with it (bigScreen.ts). */
  unit = 1
  /** The zoom of somebody who has not chosen one: closer on a big screen (bigScreen.ts). */
  home = ZOOM_DEFAULT
  /** Never shakes, and cuts where it would have flown (app/steady.ts). */
  steady = false
  /** Screen-px anchor the current zoom change pivots around (null = screen centre). */
  private anchorX: number | null = null
  private anchorY = 0
  private followHold = 0
  private zoomDt = 0
  private shakeMag = 0
  private shakeX = 0
  private shakeY = 0
  /** Camera center actually applied last frame (after edge clamping). */
  private appliedX = 0
  private appliedY = 0

  snapTo(x: number, y: number): void {
    this.x = x
    this.y = y
  }

  /** Current zoom TARGET — what wheel/pinch compound on top of. */
  get zoomTarget(): number {
    return this.target
  }

  /** Smoothly zoom toward `z`, keeping the world point under screen (ax,ay)
   * fixed; omit the anchor to pivot on the screen centre. View-only. */
  setZoom(z: number, ax?: number, ay?: number): void {
    this.target = clampZoom(z)
    if (ax !== undefined && ay !== undefined) {
      this.anchorX = ax
      this.anchorY = ay
      this.followHold = FOLLOW_HOLD_S
    } else {
      this.anchorX = null
    }
  }

  /** Jump straight to a zoom level (boot-time `?zoom=`, test hooks). */
  snapZoom(z: number): void {
    this.target = clampZoom(z)
    this.zoom = this.target * this.unit
    this.anchorX = null
  }

  /** Step back to this zoom at least, or (absent) be as close as they chose. */
  stepBack(closest = Infinity): void {
    this.closest = closest
  }

  resetZoom(): void {
    this.setZoom(this.home)
  }

  /** Ease toward a target. `rate` is the exponential time constant — the default 8
   * is the snappy gameplay follow; the mission-focus pan passes a lower rate so
   * the camera GLIDES (an animated pan, not a cut). */
  follow(tx: number, ty: number, dt: number, rate = 8): void {
    // An in-flight anchored zoom owns the camera; player-follow resumes after.
    if (this.followHold > 0) return
    // Framerate-independent exponential lerp
    const k = this.steady && Math.hypot(tx - this.x, ty - this.y) > GLIDE_MAX ? 1 : 1 - Math.exp(-rate * dt)
    this.x += (tx - this.x) * k
    this.y += (ty - this.y) * k
  }

  shake(mag: number): void {
    // Additive stacking with a hard clamp (see juice.ts) so a burst of hits
    // adds up but can never fling the camera off-screen.
    this.shakeMag = stackShake(this.shakeMag, mag)
  }

  update(dt: number): void {
    this.zoomDt = dt
    this.followHold = Math.max(0, this.followHold - dt)
    if (this.steady) this.shakeMag = 0
    if (this.shakeMag > 0) {
      // Render-side randomness is fine — this is not the sim.
      this.shakeX = (Math.random() * 2 - 1) * this.shakeMag
      this.shakeY = (Math.random() * 2 - 1) * this.shakeMag
      this.shakeMag = decayShake(this.shakeMag, dt)
    } else {
      this.shakeX = 0
      this.shakeY = 0
    }
  }

  /** See `unit` and `home`. The picture changes at once: the page it is drawn on just did.
   * Who chose a zoom keeps it, and who did not gets the one of the new screen. */
  setUnit(unit: number, home = this.home): void {
    this.zoom *= unit / this.unit
    this.unit = unit
    const chosen = this.target !== this.home
    const other = home !== this.home
    this.home = home
    if (!chosen && other) this.snapZoom(home)
  }

  /** Position the world container so the camera point sits at screen center. */
  apply(world: Container, screenW: number, screenH: number, levelW: number, levelH: number, levelX0 = 0, levelY0 = 0): void {
    // Step the zoom interpolation here (screen dims are needed for anchoring).
    const goal = Math.min(this.target, this.closest) * this.unit
    if (this.zoom !== goal) {
      const z1 = smoothZoom(this.zoom, goal, this.zoomDt)
      if (this.anchorX !== null) {
        const c = anchoredCenter(this.x, this.y, this.zoom, z1, this.anchorX, this.anchorY, screenW, screenH)
        this.x = c.x
        this.y = c.y
      }
      this.zoom = z1
    }
    const T = TILE_PX * this.zoom
    if (world.scale.x !== this.zoom) world.scale.set(this.zoom)
    // Soft edge clamp — the SHARED definition (cameraModel.appliedCenter), also
    // used by every DOM-overlay projection, so markers always match the render.
    const { x: cx, y: cy } = appliedCenter(this.x, this.y, T, screenW, screenH, levelW, levelH, levelX0, levelY0)
    this.appliedX = cx
    this.appliedY = cy
    // Carry the EXACT sub-pixel camera transform on the container — do NOT snap
    // it to whole screen pixels here. Snapping the container origin while every
    // sprite inside sits at a sub-pixel position makes the FOLLOWED subject
    // sawtooth ±0.5px: the world scrolls under a near-static player, so the
    // round-vs-subpixel residual jitters the player every frame (worst on the
    // crisp rotoscoped walk cycle, which is why the jitter surfaced with it).
    // Pixel crispness is restored uniformly by the renderer's global
    // `roundPixels: true` (renderer.ts), which snaps each renderable's FINAL
    // screen position — so the whole scene advances in coherent, monotonic 1px
    // steps with no per-object shimmer, and the marker/DOM projections (which
    // already read the unrounded appliedCenter) now match the render exactly.
    world.position.set(screenW / 2 - (cx + this.shakeX) * T, screenH / 2 - (cy + this.shakeY) * T)
  }

  /** Visible world-pixel rect (in unscaled world units) for culling. */
  viewRect(screenW: number, screenH: number, out: { x: number; y: number; w: number; h: number }): void {
    const hw = screenW / 2 / this.zoom
    const hh = screenH / 2 / this.zoom
    out.x = this.appliedX * TILE_PX - hw - TILE_PX
    out.y = this.appliedY * TILE_PX - hh - TILE_PX
    out.w = hw * 2 + TILE_PX * 2
    out.h = hh * 2 + TILE_PX * 2
  }
}
