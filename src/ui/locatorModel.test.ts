import { describe, expect, it } from 'vitest'
import { OVERSCAN_FRAC } from '../render/cameraModel'
import {
  arrowAnchor,
  DOWNED_COLOR,
  locatorMarkers,
  playerColor,
  pointMarker, stepAside,
  playerLabel,
  projectToScreen,
  screenToWorld,
  type Box,
  type CameraState,
  type Teammate,
} from './locatorModel'

// TILE_PX = 32. A big level with the camera centred at (50,50) — deep enough
// inside that the edge clamp (halfW = 12.5, halfH = 9.375 tiles) never fires.
const cam = (over: Partial<CameraState> = {}): CameraState => ({
  x: 50,
  y: 50,
  zoom: 1,
  screenW: 800,
  screenH: 600,
  levelW: 100,
  levelH: 100,
  ...over,
})

describe('playerColor / playerLabel', () => {
  it('is stable and distinct per slot, and wraps past the palette', () => {
    expect(playerColor(0)).toBe(playerColor(0))
    expect(playerColor(0)).not.toBe(playerColor(1))
    // All 8 co-op slots (0..7) get distinct hues — no collisions in a full run.
    const colors = new Set([0, 1, 2, 3, 4, 5, 6, 7].map(playerColor))
    expect(colors.size).toBe(8)
    // 8-colour palette → slot 8 wraps back to slot 0's colour.
    expect(playerColor(8)).toBe(playerColor(0))
  })
  it('handles negative slots without indexing off the palette', () => {
    expect(playerColor(-1)).toBe(playerColor(7))
    expect(typeof playerColor(-9)).toBe('string')
  })
  it('labels are 1-based and human-facing', () => {
    expect(playerLabel(0)).toBe('P1')
    expect(playerLabel(3)).toBe('P4')
  })
})

describe('projectToScreen', () => {
  it('maps the camera centre to screen centre', () => {
    const p = projectToScreen(50, 50, cam())
    expect(p).toEqual({ x: 400, y: 300 })
  })
  it('moves +x world east and +y world south by TILE_PX*zoom', () => {
    expect(projectToScreen(51, 50, cam())).toEqual({ x: 432, y: 300 })
    expect(projectToScreen(50, 51, cam())).toEqual({ x: 400, y: 332 })
    // zoom scales the tile size.
    expect(projectToScreen(51, 50, cam({ zoom: 2 }))).toEqual({ x: 464, y: 300 })
  })
  it('clamps the camera at the level edge with the SOFT (overscan) clamp, exactly like Camera.apply', () => {
    // Camera pushed hard into the top-left corner: halfW = 400/32 = 12.5, and
    // the soft clamp allows OVERSCAN_FRAC of the half-view past the edge, so
    // cx clamps to 12.5 - 0.4*12.5 = 7.5 (not the old hard 12.5 — that stale
    // duplicate clamp is exactly what put mission markers on empty ground).
    const p = projectToScreen(0, 0, cam({ x: 0, y: 0 }))
    expect(p.x).toBeCloseTo(400 + (0 - 12.5 * (1 - OVERSCAN_FRAC)) * 32) // = 160
    expect(p.y).toBeCloseTo(300 + (0 - 9.375 * (1 - OVERSCAN_FRAC)) * 32) // halfH = 300/32 = 9.375
  })
  it('centres a level smaller than the viewport instead of clamping', () => {
    // 5x5 level, 800px view → level*T (160) < screenW, so cx = levelW/2 = 2.5.
    const p = projectToScreen(2.5, 2.5, cam({ levelW: 5, levelH: 5, x: 999, y: 999 }))
    expect(p).toEqual({ x: 400, y: 300 })
  })
})

describe('locatorMarkers', () => {
  const self = { x: 50, y: 50 }

  it('returns nothing in solo (no teammates)', () => {
    expect(locatorMarkers(self, [], cam())).toEqual([])
  })

  it('marks a nearby teammate as on-screen with slot colour and label', () => {
    const mates: Teammate[] = [{ playerId: 1, x: 51, y: 50, downed: false }]
    const [m] = locatorMarkers(self, mates, cam())
    expect(m.onScreen).toBe(true)
    expect(m.color).toBe(playerColor(1))
    expect(m.label).toBe('P2')
    expect(m).toMatchObject({ sx: 432, sy: 300 })
  })

  it('turns a far teammate into an edge-pinned arrow with distance and rotation', () => {
    // Due east and far off the right edge.
    const mates: Teammate[] = [{ playerId: 2, x: 80, y: 50, downed: false }]
    const [m] = locatorMarkers(self, mates, cam())
    expect(m.onScreen).toBe(false)
    expect(m.dist).toBe(30)
    expect(m.angle).toBeCloseTo(0) // due east
    // Pinned to the right inset edge (screenW/2 - margin from centre), vertically centred.
    expect(m.sx).toBeCloseTo(800 - 28)
    expect(m.sy).toBeCloseTo(300)
  })

  it('rotates the arrow toward teammates in every quadrant', () => {
    const north = locatorMarkers(self, [{ playerId: 0, x: 50, y: 10, downed: false }], cam())[0]
    const south = locatorMarkers(self, [{ playerId: 0, x: 50, y: 90, downed: false }], cam())[0]
    expect(north.angle).toBeCloseTo(-Math.PI / 2)
    expect(south.angle).toBeCloseTo(Math.PI / 2)
  })

  it('handles several teammates at once', () => {
    const mates: Teammate[] = [
      { playerId: 1, x: 51, y: 50, downed: false }, // on-screen
      { playerId: 2, x: 80, y: 50, downed: false }, // off-screen
      { playerId: 3, x: 49, y: 50, downed: false }, // on-screen
    ]
    const out = locatorMarkers(self, mates, cam())
    expect(out).toHaveLength(3)
    expect(out.filter((m) => m.onScreen)).toHaveLength(2)
    expect(out.filter((m) => !m.onScreen)).toHaveLength(1)
  })

  it('treats a teammate exactly on the on-screen edge margin as on-screen', () => {
    // Place the teammate so its projected x lands exactly on the EDGE_MARGIN (28px).
    // sx = 400 + (wx-50)*32 = 28 → wx = 50 - 372/32.
    const edge = locatorMarkers(self, [{ playerId: 0, x: 50 - 372 / 32, y: 50, downed: false }], cam())[0]
    expect(edge.sx).toBeCloseTo(28)
    expect(edge.onScreen).toBe(true)
    // One pixel further out flips it to an off-screen arrow.
    const off = locatorMarkers(self, [{ playerId: 0, x: 50 - 373 / 32, y: 50, downed: false }], cam())[0]
    expect(off.onScreen).toBe(false)
  })

  it('gives a downed teammate the red high-priority colour and sorts it last (on top)', () => {
    const mates: Teammate[] = [
      { playerId: 1, x: 80, y: 50, downed: true }, // downed, off-screen
      { playerId: 2, x: 51, y: 50, downed: false }, // alive, on-screen
    ]
    const out = locatorMarkers(self, mates, cam())
    // Alive sorts first, downed last so its DOM paints on top.
    expect(out.map((m) => m.downed)).toEqual([false, true])
    const downed = out.find((m) => m.downed)!
    expect(downed.color).toBe(DOWNED_COLOR)
    expect(downed.color).not.toBe(playerColor(1))
  })

  it('passes on who is still choosing a card, and says no of anybody nobody asked about', () => {
    const at = { x: 80, y: 50, downed: false }
    const out = locatorMarkers(self, [{ playerId: 1, ...at, choosing: true }, { playerId: 2, ...at, choosing: false }, { playerId: 3, ...at }], cam())
    expect(out.map((m) => m.choosing)).toEqual([true, false, false])
  })

  it('degenerate zero-distance (teammate on top of self) stays on-screen at centre', () => {
    const [m] = locatorMarkers(self, [{ playerId: 1, x: 50, y: 50, downed: false }], cam())
    expect(m.dist).toBe(0)
    expect(m.onScreen).toBe(true)
    expect(m).toMatchObject({ sx: 400, sy: 300 })
    expect(Number.isFinite(m.angle)).toBe(true) // atan2(0,0) === 0, not NaN
  })

  it('skips teammates with non-finite positions (NaN guard)', () => {
    const mates: Teammate[] = [
      { playerId: 1, x: NaN, y: 50, downed: false },
      { playerId: 2, x: 51, y: Infinity, downed: false },
      { playerId: 3, x: 51, y: 50, downed: false },
    ]
    const out = locatorMarkers(self, mates, cam())
    expect(out.map((m) => m.playerId)).toEqual([3])
  })

  it('returns nothing when self position is non-finite', () => {
    expect(locatorMarkers({ x: NaN, y: 0 }, [{ playerId: 1, x: 1, y: 1, downed: false }], cam())).toEqual([])
  })

  it('never emits a NaN screen coordinate even on a zero-size viewport', () => {
    const mates: Teammate[] = [{ playerId: 1, x: 80, y: 50, downed: false }]
    const [m] = locatorMarkers(self, mates, cam({ screenW: 0, screenH: 0 }))
    expect(Number.isFinite(m.sx)).toBe(true)
    expect(Number.isFinite(m.sy)).toBe(true)
  })
})

describe('screenToWorld — inverse of projectToScreen (tap → world point)', () => {
  it('round-trips a world point through project → screen → world', () => {
    const c = cam()
    const p = projectToScreen(52, 48, c)
    const back = screenToWorld(p.x, p.y, c)
    expect(back.x).toBeCloseTo(52, 6)
    expect(back.y).toBeCloseTo(48, 6)
  })

  it('maps screen centre to the (clamped) camera centre', () => {
    const c = cam()
    const w = screenToWorld(c.screenW / 2, c.screenH / 2, c)
    expect(w.x).toBeCloseTo(50, 6)
    expect(w.y).toBeCloseTo(50, 6)
  })

  it('respects the edge clamp exactly (matches projectToScreen at a corner)', () => {
    // Camera pushed hard against the level edge so the clamp fires.
    const c = cam({ x: 0, y: 0 })
    const p = projectToScreen(3, 4, c)
    const back = screenToWorld(p.x, p.y, c)
    expect(back.x).toBeCloseTo(3, 6)
    expect(back.y).toBeCloseTo(4, 6)
  })
})

describe('pointMarker (mission-objective / generic point locator)', () => {
  // cam(): centre (50,50), 800x600, TILE_PX 32 → visible half-extent 12.5 x 9.375
  // tiles; EDGE_MARGIN 28px insets the on-screen band.
  it('an on-screen point projects to its screen position with self-relative angle/dist', () => {
    const m = pointMarker({ x: 50, y: 50 }, { x: 52, y: 50 }, cam())
    expect(m).toMatchObject({ onScreen: true, sx: 464, sy: 300, dist: 2 })
    expect(m!.angle).toBeCloseTo(0) // due east
  })

  it('pins an off-screen point to each screen edge (E/W/N/S), inset by the margin', () => {
    const c = cam()
    const east = pointMarker({ x: 50, y: 50 }, { x: 90, y: 50 }, c)!
    expect(east.onScreen).toBe(false)
    expect(east.sx).toBe(800 - 28)
    expect(east.sy).toBe(300)
    const west = pointMarker({ x: 50, y: 50 }, { x: 10, y: 50 }, c)!
    expect(west.sx).toBe(28)
    const north = pointMarker({ x: 50, y: 50 }, { x: 50, y: 10 }, c)!
    expect(north.sy).toBe(28)
    expect(north.sx).toBe(400)
    const south = pointMarker({ x: 50, y: 50 }, { x: 50, y: 90 }, c)!
    expect(south.sy).toBe(600 - 28)
  })

  it('a diagonal off-screen point lands in the matching inset corner region', () => {
    const m = pointMarker({ x: 50, y: 50 }, { x: 90, y: 90 }, cam())!
    expect(m.onScreen).toBe(false)
    // 45° ray: hits the shorter (vertical) half-extent first → pinned at the
    // bottom edge, x short of the corner but past centre.
    expect(m.sy).toBe(600 - 28)
    expect(m.sx).toBeGreaterThan(400)
    expect(m.sx).toBeLessThanOrEqual(800 - 28)
    expect(m.angle).toBeCloseTo(Math.PI / 4)
  })

  it('all four corners point outward with the right angle sign', () => {
    const c = cam()
    for (const [tx, ty] of [
      [90, 90],
      [10, 90],
      [10, 10],
      [90, 10],
    ]) {
      const m = pointMarker({ x: 50, y: 50 }, { x: tx, y: ty }, c)!
      expect(m.onScreen).toBe(false)
      expect(Math.sign(Math.cos(m.angle))).toBe(Math.sign(tx - 50))
      expect(Math.sign(Math.sin(m.angle))).toBe(Math.sign(ty - 50))
    }
  })

  it('distance is measured from the FROM point (the player), rounded', () => {
    const m = pointMarker({ x: 0, y: 0 }, { x: 3, y: 4 }, cam())!
    expect(m.dist).toBe(5)
  })

  it('a point just inside the edge margin counts as off-screen (marker never clips)', () => {
    // 12.5 tiles ≈ the exact screen edge; 12 tiles = 16px from the edge < 28px margin.
    const m = pointMarker({ x: 50, y: 50 }, { x: 62, y: 50 }, cam())!
    expect(m.onScreen).toBe(false)
  })

  it('rejects non-finite inputs outright (never a NaN-positioned DOM node)', () => {
    expect(pointMarker({ x: NaN, y: 50 }, { x: 52, y: 50 }, cam())).toBeUndefined()
    expect(pointMarker({ x: 50, y: 50 }, { x: Infinity, y: 50 }, cam())).toBeUndefined()
    expect(pointMarker({ x: 50, y: 50 }, { x: 52, y: NaN }, cam())).toBeUndefined()
  })

  it('a degenerate zero-size screen still yields a finite anchor', () => {
    const m = pointMarker({ x: 50, y: 50 }, { x: 90, y: 50 }, cam({ screenW: 0, screenH: 0 }))!
    expect(Number.isFinite(m.sx)).toBe(true)
    expect(Number.isFinite(m.sy)).toBe(true)
  })

  it('the target sitting exactly ON the player still works (angle 0, dist 0, on-screen)', () => {
    const m = pointMarker({ x: 50, y: 50 }, { x: 50, y: 50 }, cam())!
    expect(m.onScreen).toBe(true)
    expect(m.dist).toBe(0)
  })
})

describe('locator — teammates on another storey (stairs)', () => {
  const cam = { x: 32, y: 32, zoom: 1, screenW: 800, screenH: 600, levelW: 64, levelH: 64 }
  it('carries a ▲/▼ storey badge in the label and the storey offset', () => {
    const [up] = locatorMarkers({ x: 32, y: 32 }, [{ playerId: 2, x: 40, y: 30, downed: false, dz: 1 }], cam)
    expect(up.label).toMatch(/▲1$/)
    expect(up.dz).toBe(1)
    const [down] = locatorMarkers({ x: 32, y: 32 }, [{ playerId: 2, x: 40, y: 30, downed: true, dz: -1 }], cam)
    expect(down.label).toMatch(/▼1$/)
    const [same] = locatorMarkers({ x: 32, y: 32 }, [{ playerId: 2, x: 40, y: 30, downed: false }], cam)
    expect(same.label).not.toMatch(/[▲▼]/)
    expect(same.dz).toBe(0)
  })
})

describe('arrowAnchor — an off-screen arrow keeps clear of the HUD', () => {
  const HALF = { w: 27, h: 21 }
  const SCREENS = [
    [1280, 720],
    [740, 360],
    [844, 390],
  ] as const
  const at = (p: { x: number; y: number }, half = HALF): Box => ({
    left: p.x - half.w,
    right: p.x + half.w,
    top: p.y - half.h,
    bottom: p.y + half.h,
  })
  const hits = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  const EVERY_WAY = Array.from({ length: 720 }, (_, i) => -Math.PI + (i * Math.PI) / 360)
  const bearing = (p: { x: number; y: number }, w: number, h: number): number => Math.atan2(p.y - h / 2, p.x - w / 2)

  /** Boxes as the game lays them out: player HUD, mission chip, boss bar, corner buttons, touch cluster. */
  const layout = (w: number, h: number): Record<string, Box> => ({
    hud: { left: 12, top: 10, right: 12 + Math.min(230, w / 2 - 190), bottom: 85 },
    tallHud: { left: 12, top: 10, right: 12 + Math.min(260, w / 2 - 190), bottom: 210 },
    chip: { left: w / 2 - 170, top: 34, right: w / 2 + 170, bottom: 56 },
    bossAndChip: { left: w / 2 - 170, top: 10, right: w / 2 + 170, bottom: 80 },
    buttons: { left: w - 86, top: 10, right: w - 10, bottom: 44 },
    touch: { left: w - 136, top: h - 208, right: w - 20, bottom: h - 92 },
    bottomLeft: { left: 0, top: h - 90, right: 200, bottom: h },
    bottomRight: { left: w - 200, top: h - 90, right: w, bottom: h },
  })

  for (const [w, h] of SCREENS) {
    for (const [name, box] of Object.entries(layout(w, h))) {
      it(`${w}x${h}: never touches the ${name} box, from any bearing, and stays on the bearing`, () => {
        for (const angle of EVERY_WAY) {
          const p = arrowAnchor(angle, w, h, HALF, [box])
          expect(hits(at(p), box), `angle ${angle}`).toBe(false)
          expect(Math.abs(Math.atan2(Math.sin(bearing(p, w, h) - angle), Math.cos(bearing(p, w, h) - angle)))).toBeLessThan(1e-6)
        }
      })
    }
    it(`${w}x${h}: clears every box at once`, () => {
      const l = layout(w, h)
      const all = [l.tallHud, l.bossAndChip, l.buttons, l.touch, l.bottomLeft]
      for (const angle of EVERY_WAY) {
        const p = arrowAnchor(angle, w, h, HALF, all)
        for (const b of all) expect(hits(at(p), b), `angle ${angle}`).toBe(false)
      }
    })
    it(`${w}x${h}: stops at the box instead of retreating to the middle`, () => {
      const box = layout(w, h).hud
      const p = arrowAnchor(Math.atan2(-h / 2, -w / 2), w, h, HALF, [box])
      const m = at(p)
      const gap = Math.max(m.left - box.right, m.top - box.bottom)
      expect(gap).toBeGreaterThan(0)
      expect(gap).toBeLessThanOrEqual(8)
    })
  }

  it('with nothing in the way a small one has the same edge anchor as a marker, at every edge and corner', () => {
    for (const angle of EVERY_WAY) {
      const far = { x: 50 + Math.cos(angle) * 60, y: 50 + Math.sin(angle) * 60 }
      const m = pointMarker({ x: 50, y: 50 }, far, cam({ levelW: 1000, levelH: 1000, levelX0: -500, levelY0: -500 }))!
      const p = arrowAnchor(angle, 800, 600, { w: 20, h: 20 }, [])
      expect(p.x).toBeCloseTo(m.sx, 5)
      expect(p.y).toBeCloseTo(m.sy, 5)
    }
  })

  // The last "m" of LAUNCH BAY · 26m used to stand on the very last px. On the crew's old
  // television, which keeps a little of every picture to itself, it was 26 of nothing.
  it('no print stands nearer than 8 px to the end of the glass, whatever its size and wherever it points', () => {
    for (const [w, h] of [...SCREENS, [568, 320], [961, 540]] as const)
      for (const half of [HALF, { w: 62, h: 21 }, { w: 10, h: 40 }, { w: 20, h: 20 }])
        for (const angle of EVERY_WAY) {
          const own = arrowAnchor(angle, w, h, half, [])
          const beside = stepAside(own, angle, w, h, half, [at(own, half)], [])
          for (const p of [own, beside!]) {
            const m = at(p, half)
            expect(Math.min(m.left, m.top, w - m.right, h - m.bottom), `${w}x${h}, ${half.w} wide, angle ${angle}`).toBeGreaterThanOrEqual(8 - 1e-6)
          }
        }
  })

  it('a wide label ("LAUNCH BAY · 128m") stays whole on screen and off the HUD', () => {
    const wide = { w: 62, h: 21 }
    const { hud } = layout(740, 360)
    for (const angle of EVERY_WAY) {
      const m = at(arrowAnchor(angle, 740, 360, wide, [hud]), wide)
      expect(m.left).toBeGreaterThanOrEqual(0)
      expect(m.right).toBeLessThanOrEqual(740)
      expect(hits(m, hud)).toBe(false)
    }
  })

  it('ignores empty, inverted and non-finite boxes', () => {
    const junk: Box[] = [
      { left: 0, top: 0, right: 0, bottom: 0 },
      { left: 28, top: 28, right: 28, bottom: 300 },
      { left: 300, top: 300, right: 10, bottom: 10 },
      { left: NaN, top: 0, right: 300, bottom: 300 },
      { left: 0, top: 0, right: Infinity, bottom: 300 },
    ]
    for (const angle of EVERY_WAY)
      expect(arrowAnchor(angle, 800, 600, HALF, junk)).toEqual(arrowAnchor(angle, 800, 600, HALF, []))
  })

  it('a box over the whole screen, or over its centre, cannot be dodged: the arrow keeps the screen edge', () => {
    for (const box of [
      { left: -50, top: -50, right: 5000, bottom: 5000 },
      { left: 100, top: 100, right: 700, bottom: 500 },
    ])
      for (const angle of EVERY_WAY)
        expect(arrowAnchor(angle, 800, 600, HALF, [box])).toEqual(arrowAnchor(angle, 800, 600, HALF, []))
  })

  it('a panel over the screen centre: the arrow goes round it, to the nearest clear spot on the edge', () => {
    // The run-over screen on a 740x360 phone, between the chip and a toast.
    const panel = { left: 150, top: 62, right: 590, bottom: 352 }
    const l = layout(740, 360)
    const all = [panel, l.hud, l.chip, l.buttons, l.touch]
    for (const angle of EVERY_WAY) {
      const p = arrowAnchor(angle, 740, 360, HALF, all)
      for (const b of all) expect(hits(at(p), b), `angle ${angle}`).toBe(false)
      const m = at(p)
      expect(m.left >= 0 && m.top >= 0 && m.right <= 740 && m.bottom <= 360).toBe(true)
    }
    // Left stays left, right stays right.
    expect(arrowAnchor(Math.PI, 740, 360, HALF, all).x).toBeLessThan(150)
    expect(arrowAnchor(0, 740, 360, HALF, all).x).toBeGreaterThan(590)
  })

  it('down, on a 667x375 phone: a friend is pointed at from beside the buttons, not from on top of the loadout', () => {
    // As the browser lays it out (e2e/hud-room.mjs): the line under the title is
    // nearly as wide as the glass, so all of it as one block would reach every edge.
    const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom })
    const [title, line, loadout, buttons] = [box(209, 93, 458, 122), box(43, 136, 624, 153), box(164, 160, 504, 291), box(104, 297, 560, 341)]
    const around = [
      box(12, 10, 174, 213), // the player's own lines, mods and hotbar
      box(164, 34, 504, 80), // the mission and the tide
      box(581, 10, 657, 44), // pause and settings
      box(531, 50, 657, 110), // the alarm lamps
      box(529, 165, 647, 283), // the touch buttons
      box(56, 187, 135, 265), // the revive dial
      box(514, 154, 665, 293), // what got you
    ]
    const apart = [title, line, loadout, buttons, ...around]
    for (const half of [HALF, { w: 36, h: 21 }])
      for (const angle of EVERY_WAY) {
        const m = at(arrowAnchor(angle, 667, 375, half, apart), half)
        for (const b of apart) expect(hits(m, b), `angle ${angle}`).toBe(false)
        expect(m.left >= 0 && m.top >= 0 && m.right <= 667 && m.bottom <= 375, `angle ${angle}`).toBe(true)
      }
    // Down and to the left is the bottom left corner; down and to the right, the other.
    expect(arrowAnchor(Math.PI * 0.75, 667, 375, HALF, apart).x).toBeLessThan(104)
    expect(arrowAnchor(Math.PI * 0.25, 667, 375, HALF, apart).x).toBeGreaterThan(560)
    // The block they used to be: no clear spot anywhere on the edge.
    const block = [box(43, 93, 624, 341), ...around]
    const onIt = EVERY_WAY.filter((angle) => hits(at(arrowAnchor(angle, 667, 375, HALF, block)), block[0]))
    expect(onIt.length).toBeGreaterThan(EVERY_WAY.length / 2)
  })

  it('still clears the HUD when another box cannot be dodged', () => {
    const { hud } = layout(1280, 720)
    const whole = { left: 0, top: 0, right: 1280, bottom: 720 }
    const angle = Math.atan2(-360, -640)
    expect(arrowAnchor(angle, 1280, 720, HALF, [whole, hud])).toEqual(arrowAnchor(angle, 1280, 720, HALF, [hud]))
  })

  it('stays finite on a zero-size screen, a marker wider than the screen, and an unmeasured marker', () => {
    const { hud } = layout(1280, 720)
    for (const [w, h, half] of [
      [0, 0, HALF],
      [40, 30, { w: 200, h: 200 }],
      [1280, 720, { w: 0, h: 0 }],
      [1280, 720, { w: NaN, h: NaN }],
    ] as const)
      for (const angle of EVERY_WAY) {
        const p = arrowAnchor(angle, w, h, half, [hud])
        expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true)
      }
  })
})
