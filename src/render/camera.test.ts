import { describe, expect, it } from 'vitest'
import type { Container } from 'pixi.js'
import { screenToWorld, type CameraState } from '../ui/locatorModel'
import { Camera } from './camera'
import { ZOOM_MAX, ZOOM_MIN } from './zoomModel'

// Minimal Container stand-in — apply() only touches scale + position.
const fakeWorld = (): Container =>
  ({
    scale: {
      x: 1,
      set(v: number) {
        this.x = v
      },
    },
    position: { set() {} },
  }) as unknown as Container

const SCREEN = { w: 800, h: 600 }
const LEVEL = { w: 400, h: 400 }

const camState = (c: Camera): CameraState => ({
  x: c.x,
  y: c.y,
  zoom: c.zoom,
  screenW: SCREEN.w,
  screenH: SCREEN.h,
  levelW: LEVEL.w,
  levelH: LEVEL.h,
})

/** One render frame: update + apply, like renderer.draw does. */
const frame = (c: Camera, world: Container, dt = 1 / 60): void => {
  c.update(dt)
  c.apply(world, SCREEN.w, SCREEN.h, LEVEL.w, LEVEL.h)
}

describe('Camera zoom target + smoothing', () => {
  it('interpolates smoothly to the target — no snapping — and settles exactly', () => {
    const c = new Camera()
    c.snapTo(100, 100)
    const w = fakeWorld()
    c.setZoom(2)
    frame(c, w)
    expect(c.zoom).toBeGreaterThan(1)
    expect(c.zoom).toBeLessThan(2) // mid-flight, not snapped
    for (let i = 0; i < 300; i++) frame(c, w)
    expect(c.zoom).toBe(2)
  })

  it('setZoom clamps; snapZoom is immediate and clamps', () => {
    const c = new Camera()
    c.setZoom(999)
    expect(c.zoomTarget).toBe(ZOOM_MAX)
    c.snapZoom(0.0001)
    expect(c.zoom).toBe(ZOOM_MIN)
    expect(c.zoomTarget).toBe(ZOOM_MIN)
  })

  it('an anchored zoom keeps the world point under the anchor through the WHOLE interpolation', () => {
    const c = new Camera()
    c.snapTo(100, 100)
    const w = fakeWorld()
    const anchor = { x: 620, y: 110 }
    const before = screenToWorld(anchor.x, anchor.y, camState(c))
    c.setZoom(3, anchor.x, anchor.y)
    for (let i = 0; i < 300; i++) {
      frame(c, w)
      const now = screenToWorld(anchor.x, anchor.y, camState(c))
      expect(now.x).toBeCloseTo(before.x, 6)
      expect(now.y).toBeCloseTo(before.y, 6)
    }
    expect(c.zoom).toBe(3)
  })

  it('zooming back out through the same anchor returns pixel-for-pixel', () => {
    const c = new Camera()
    c.snapTo(100, 100)
    const w = fakeWorld()
    const startX = c.x
    c.setZoom(2.5, 700, 500)
    for (let i = 0; i < 300; i++) frame(c, w)
    c.setZoom(1, 700, 500)
    for (let i = 0; i < 300; i++) frame(c, w)
    expect(c.zoom).toBe(1)
    expect(c.x).toBeCloseTo(startX, 6)
  })

  it('follow is held during an anchored zoom, then resumes', () => {
    const c = new Camera()
    c.snapTo(100, 100)
    const w = fakeWorld()
    c.setZoom(2, 0, 0)
    const heldX = c.x
    c.follow(200, 200, 1 / 60)
    expect(c.x).toBe(heldX) // gesture owns the camera
    for (let i = 0; i < 60; i++) frame(c, w) // ~1s ≫ hold window
    const beforeFollow = c.x
    c.follow(200, 200, 1 / 60)
    expect(c.x).toBeGreaterThan(beforeFollow) // follow is back
  })

  it('an unanchored zoom (reset) never blocks follow', () => {
    const c = new Camera()
    c.snapTo(100, 100)
    c.resetZoom()
    c.follow(200, 200, 1 / 60)
    expect(c.x).toBeGreaterThan(100)
  })

  it('hitstop (dt=0 update) freezes the zoom interpolation instead of stepping it', () => {
    const c = new Camera()
    c.snapTo(100, 100)
    const w = fakeWorld()
    c.setZoom(2)
    frame(c, w)
    const mid = c.zoom
    frame(c, w, 0) // frozen frame
    expect(c.zoom).toBe(mid)
  })
})

describe('soft edge clamp (corner-spawn framing)', () => {
  // A player standing in the map's NW corner must NOT be pinned to the screen
  // corner under the HUD stack: the clamp allows OVERSCAN_FRAC of the half-view
  // past the level edge, so the corner sits well inside the frame.
  const recWorld = () => {
    const w = {
      pos: { x: 0, y: 0 },
      scale: { x: 1, set(v: number) { this.x = v } },
      position: { set(x: number, y: number) { w.pos.x = x; w.pos.y = y } },
    }
    return w
  }

  it('frames a corner player OVERSCAN_FRAC of the half-view inside the screen', () => {
    const c = new Camera()
    c.snapTo(1.5, 1.5) // world corner (tiles)
    const w = recWorld()
    c.update(1 / 60)
    c.apply(w as never, SCREEN.w, SCREEN.h, LEVEL.w, LEVEL.h)
    const T = 32 // TILE_PX at zoom 1
    const playerScreenX = w.pos.x + 1.5 * T
    const playerScreenY = w.pos.y + 1.5 * T
    // Hard clamp would put the player 48px from the corner; the soft clamp
    // must pull it in by OVERSCAN_FRAC * halfView (= 160px at 800x600).
    expect(playerScreenX).toBe(48 + (SCREEN.w / 2) * Camera.OVERSCAN_FRAC)
    expect(playerScreenY).toBe(48 + (SCREEN.h / 2) * Camera.OVERSCAN_FRAC)
  })

  it('mid-map framing is unchanged: no overscan bias away from the player', () => {
    const c = new Camera()
    c.snapTo(200, 200) // deep inside the 400x400 level
    const w = recWorld()
    c.update(1 / 60)
    c.apply(w as never, SCREEN.w, SCREEN.h, LEVEL.w, LEVEL.h)
    const T = 32
    expect(w.pos.x + 200 * T).toBe(SCREEN.w / 2) // player dead-centre
    expect(w.pos.y + 200 * T).toBe(SCREEN.h / 2)
  })
})

describe('follow smoothness — no pixel-snap jitter (rotoscope regression)', () => {
  // The bug: apply() snapped the world CONTAINER origin to whole screen pixels
  // while every sprite inside sits at a sub-pixel world position. A followed
  // player is ~screen-static with the world scrolling under it, so the
  // round-vs-subpixel residual sawtoothed the player ±0.5px EVERY frame — most
  // visible once the crisp rotoscoped walk cycle shipped. The container must now
  // carry the exact sub-pixel transform; a fixed world point's ON-SCREEN
  // position must be a MONOTONIC function of a monotonically-advancing player,
  // i.e. it may never move backward while the player moves strictly forward.
  const recWorld = () => {
    const w = {
      pos: { x: 0, y: 0 },
      scale: { x: 1, set(v: number) { this.x = v } },
      position: { set(x: number, y: number) { w.pos.x = x; w.pos.y = y } },
    }
    return w
  }

  const TILE_PX = 32 // == art.TILE_PX at zoom 1; screen px per world tile

  // Drive follow+update+apply exactly as renderer.draw does, tracking the
  // on-screen position of the followed world point across the frame sequence.
  const followScreenTrack = (speedTilesPerS: number, dt: number): number[] => {
    const c = new Camera()
    c.snapTo(200, 200) // deep mid-map: no edge clamp interferes
    const w = recWorld()
    let px = 200 // player world-x (tiles), advancing strictly forward
    const track: number[] = []
    for (let f = 0; f < 400; f++) {
      px += speedTilesPerS * dt
      c.follow(px, 200, dt)
      c.update(dt)
      c.apply(w as never, SCREEN.w, SCREEN.h, LEVEL.w, LEVEL.h)
      // Where the player (a fixed sub-pixel world point) actually lands on screen.
      track.push(w.pos.x + px * TILE_PX)
    }
    return track
  }

  it('the followed player never jitters backward while walking forward (multiple speeds/framerates)', () => {
    for (const speed of [1.2, 3, 3.7, 6]) {
      for (const dt of [1 / 60, 1 / 45, 1 / 90]) {
        const track = followScreenTrack(speed, dt)
        // Skip the initial catch-up transient; assert monotonic thereafter.
        for (let i = 51; i < track.length; i++) {
          const step = track[i] - track[i - 1]
          expect(
            step,
            `backward jitter at f=${i} speed=${speed} dt=${dt.toFixed(4)} (step=${step.toFixed(3)}px)`,
          ).toBeGreaterThanOrEqual(-1e-9)
        }
      }
    }
  })

  it('a converged follow leaves the container at the EXACT sub-pixel transform (no ±0.5px snap)', () => {
    const c = new Camera()
    c.snapTo(200, 200)
    const w = recWorld()
    // A deliberately sub-pixel target: 200 + 0.3/32 tile => 0.3px off the grid.
    const tx = 200 + 0.3 / 32
    for (let i = 0; i < 400; i++) {
      c.follow(tx, 200, 1 / 60)
      c.update(1 / 60)
      c.apply(w as never, SCREEN.w, SCREEN.h, LEVEL.w, LEVEL.h)
    }
    // Container must hold the fractional offset, not a rounded integer.
    expect(w.pos.x).toBeCloseTo(SCREEN.w / 2 - tx * TILE_PX, 6)
    expect(Number.isInteger(w.pos.x)).toBe(false)
  })
})

describe('stepping back to hold a crowd', () => {
  const settle = (c: Camera): number => {
    const world = fakeWorld()
    for (let i = 0; i < 300; i++) frame(c, world)
    return world.scale.x
  }

  it('is no closer than it is told, and as close as they chose once it is told nothing', () => {
    const c = new Camera()
    c.stepBack(0.7)
    expect(settle(c)).toBe(0.7)
    expect(c.zoomTarget).toBe(1) // what they chose is kept, and is what gets saved
    c.stepBack()
    expect(settle(c)).toBe(1)
  })

  it('never comes closer than they chose', () => {
    const c = new Camera()
    c.setZoom(0.6)
    c.stepBack(0.9)
    expect(settle(c)).toBe(0.6)
    c.setZoom(ZOOM_MAX)
    c.stepBack()
    expect(settle(c)).toBe(ZOOM_MAX)
  })
})

describe('a steady picture', () => {
  /** Where the world was put on the glass, frame by frame. */
  const ride = (c: Camera, frames: number, each: (i: number) => void = () => {}, dt = 1 / 60): [number, number][] => {
    const at: [number, number][] = []
    const world = { scale: { x: 1, set() {} }, position: { set: (x: number, y: number) => void at.push([x, y]) } } as unknown as Container
    for (let i = 0; i < frames; i++) {
      each(i)
      frame(c, world, dt)
    }
    return at
  }
  const still = (at: [number, number][]): boolean => at.every(([x, y]) => x === at[0][0] && y === at[0][1])
  const steady = (): Camera => Object.assign(new Camera(), { steady: true, x: 200, y: 200 })

  it('does not move by a hair, whatever goes off', () => {
    expect(still(ride(steady(), 60, () => {}))).toBe(true)
    const c = steady()
    expect(still(ride(c, 60, () => c.shake(0.6)))).toBe(true)
    const old = Object.assign(new Camera(), { x: 200, y: 200 })
    expect(still(ride(old, 60, (i) => i < 1 && old.shake(0.6)))).toBe(false)
  })

  it('stands in the middle of a shake, and keeps none of it for later', () => {
    const c = Object.assign(new Camera(), { x: 200, y: 200 })
    c.shake(0.6)
    ride(c, 2)
    c.steady = true
    expect(still(ride(c, 5))).toBe(true)
    c.steady = false
    expect(still(ride(c, 5))).toBe(true)
  })

  it.each([
    ['along the hall', 260, 200],
    ['down the hall', 200, 230],
    ['a little of both', 197.5, 202.5],
  ])('is there at once when what it is to look at lies far off: %s', (_, x, y) => {
    const c = steady()
    c.follow(x, y, 1 / 60, 3)
    expect([c.x, c.y]).toEqual([x, y])
    const old = Object.assign(new Camera(), { x: 200, y: 200 })
    old.follow(x, y, 1 / 60, 3)
    expect(Math.hypot(old.x - x, old.y - y)).toBeGreaterThan(0.9 * Math.hypot(200 - x, 200 - y))
  })

  it('walks beside you as it always did, to the last bit, however you run, roll or are thrown', () => {
    const [c, old] = [steady(), Object.assign(new Camera(), { x: 200, y: 200 })]
    let x = 200
    for (const [speed, seconds] of [[4, 2], [12, 0.4], [-20, 0.3], [0, 1]]) {
      for (let t = 0; t < seconds * 60; t++) {
        x += speed / 60
        c.follow(x, 200, 1 / 60)
        old.follow(x, 200, 1 / 60)
        expect(c.x).toBe(old.x)
      }
    }
    expect(c.x).toBeCloseTo(x, 1)
  })

  it('never goes past what it looks at, from any distance, at any frame rate', () => {
    for (const from of [0.5, 2.9, 3.1, 40]) for (const dt of [0, 1 / 240, 1 / 60, 1 / 10, 5]) {
      const c = Object.assign(new Camera(), { steady: true, x: 200 - from, y: 200 })
      let was = c.x
      for (let i = 0; i < 200; i++) {
        c.follow(200, 200, dt)
        expect(c.x).toBeGreaterThanOrEqual(was)
        expect(c.x).toBeLessThanOrEqual(200)
        was = c.x
      }
    }
  })
})
