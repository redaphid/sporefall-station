// A dead body lies clear of the walls (#182), the pure half: the hull measured
// off the pixels, and the search for the nearest place the body fits.
import { describe, expect, it } from 'vitest'
import type { IsSolid } from './displayBody'
import { ellipseSupport, extentOf, holdClear, hullOfPixels, hullSupport, placeLying, type Extent } from './keepClear'

const T = 32

/** RGBA of a picture: '#' opaque, '.' clear, '~' an alpha-8 fringe. */
const px = (rows: string[]): Uint8Array => {
  const out = new Uint8Array(rows.length * rows[0].length * 4)
  rows.join('').split('').forEach((c, i) => (out[i * 4 + 3] = c === '#' ? 255 : c === '~' ? 8 : 0))
  return out
}
const solidOf =
  (rows: string[]): IsSolid =>
  (x, y) =>
    (rows[y]?.[x] ?? '#') === '#'

const overlaps = (solid: IsSolid, x: number, y: number, b: Extent): boolean => {
  for (let ty = Math.floor((y - b.u) / T) - 1; ty <= Math.floor((y + b.d) / T) + 1; ty++)
    for (let tx = Math.floor((x - b.l) / T) - 1; tx <= Math.floor((x + b.r) / T) + 1; tx++)
      if (solid(tx, ty) && x + b.r > tx * T + 1e-5 && x - b.l < (tx + 1) * T - 1e-5 && y + b.d > ty * T + 1e-5 && y - b.u < (ty + 1) * T - 1e-5) return true
  return false
}

describe('the hull of a frame', () => {
  it('bounds every opaque pixel, off-centre bodies included, and ignores a faint fringe', () => {
    const rows = ['~~~~~~', '~.##..', '..###.', '..#...', '......', '~~~~~~']
    const s = hullSupport(hullOfPixels(px(rows), 6, 6)!)
    // Opaque columns 2..5, rows 1..4, from the centre (3, 3).
    expect(extentOf(s, 0, false)).toEqual({ l: 1, r: 2, u: 2, d: 1 })
    expect(extentOf(s, 0, true)).toEqual({ l: 2, r: 1, u: 2, d: 1 })
    // Clockwise a quarter: the top goes right, the left goes up.
    const q = extentOf(s, Math.PI / 2, false)
    expect([q.l, q.r, q.u, q.d].map((v) => Math.round(v * 1e9) / 1e9)).toEqual([1, 2, 1, 2])
  })

  it('counts a hi-res frame in logical px, and a one-pixel or empty frame does not break it', () => {
    expect(extentOf(hullSupport(hullOfPixels(px(['####', '####', '####', '####']), 4, 4, 2)!), 0, false)).toEqual({ l: 1, r: 1, u: 1, d: 1 })
    expect(extentOf(hullSupport(hullOfPixels(px(['#']), 1, 1)!), 0, false)).toEqual({ l: 0.5, r: 0.5, u: 0.5, d: 0.5 })
    expect(hullOfPixels(px(['..', '~~']), 2, 2)).toBeUndefined()
  })

  it('is exact at every angle: no pixel corner beyond it, one on it', () => {
    const rows = ['#.......', '.##.....', '..####..', '...#####', '....##..', '....#...']
    const s = hullSupport(hullOfPixels(px(rows), 8, 6)!)
    for (let a = 0; a < 6.3; a += 0.13) {
      for (const flip of [false, true]) {
        let far = -Infinity
        rows.forEach((r, y) =>
          [...r].forEach((c, x) => {
            if (c !== '#') return
            for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
              const fx = (x + dx - 4) * (flip ? -1 : 1)
              far = Math.max(far, fx * Math.cos(a) - (y + dy - 3) * Math.sin(a))
            }
          }),
        )
        expect(s(a, flip, 1, 0)).toBeCloseTo(far, 9)
      }
    }
  })
})

const BODY: Extent = { l: 23, r: 23, u: 11, d: 12 }

describe('where the body lies', () => {
  const room = solidOf(['######', '#....#', '#....#', '#....#', '######'])

  it('in the open it does not move', () => {
    expect(placeLying(room, 3 * T, 2.5 * T, BODY, T)).toMatchObject({ dx: 0, dy: 0, fits: true })
  })

  it('against each wall it moves straight off it, by what it overlapped, and knows the face', () => {
    expect(placeLying(room, 5 * T - 18, 2.5 * T, BODY, T)).toMatchObject({ dx: -5, dy: 0, e: 5 * T })
    expect(placeLying(room, T + 18, 2.5 * T, BODY, T)).toMatchObject({ dx: 5, dy: 0, w: T })
    expect(placeLying(room, 3 * T, T + 8, BODY, T)).toMatchObject({ dx: 0, dy: 3, n: T })
    expect(placeLying(room, 3 * T, 4 * T - 2, BODY, T)).toMatchObject({ dx: 0, dy: -10, s: 4 * T })
    expect(placeLying(room, 5 * T - 18, 4 * T - 2, BODY, T)).toMatchObject({ dx: -5, dy: -10, e: 5 * T, s: 4 * T })
  })

  it('in a one-tile doorway it fits nowhere: it says so, with a finite least-bad place', () => {
    const door = solidOf(['#####', '#...#', '##.##', '##.##', '##.##', '#...#', '#####'])
    const lie = placeLying(door, 2.5 * T, 3.5 * T, BODY, T)
    expect(lie.fits).toBe(false)
    expect([lie.w, lie.e, lie.n, lie.s]).toEqual([-Infinity, Infinity, -Infinity, Infinity])
    expect(Math.hypot(lie.dx, lie.dy)).toBeLessThanOrEqual(28)
    // Buried in solid rock: no throw, no NaN.
    expect(placeLying(() => true, 10, 10, BODY, T)).toMatchObject({ dx: 0, dy: 0, fits: false })
  })

  it('in 4000 random caves: a body that fits overlaps nothing, moved the least, and stays put through its rock', () => {
    let seed = 7
    const rnd = (): number => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32)
    let moved = 0
    let stuck = 0
    for (let n = 0; n < 4000; n++) {
      const cells = Array.from({ length: 49 }, () => rnd() < 0.3)
      cells[24] = false
      const solid: IsSolid = (x, y) => x < 0 || y < 0 || x > 6 || y > 6 || cells[y * 7 + x]
      const b: Extent = { l: 6 + rnd() * 18, r: 6 + rnd() * 18, u: 6 + rnd() * 18, d: 6 + rnd() * 18 }
      const cx = (3 + rnd()) * T
      const cy = (3 + rnd()) * T
      const lie = placeLying(solid, cx, cy, b, T)
      if (!lie.fits) {
        stuck++
        continue
      }
      expect(overlaps(solid, cx + lie.dx, cy + lie.dy, b)).toBe(false)
      if (lie.dx !== 0 || lie.dy !== 0) {
        moved++
        // One px less of the move is not enough.
        const d = Math.hypot(lie.dx, lie.dy)
        const k = (d - 1.5) / d
        if (d > 1.5) expect(overlaps(solid, cx + Math.trunc(lie.dx * k), cy + Math.trunc(lie.dy * k), b)).toBe(true)
      }
      const at = holdClear(lie, cx + lie.dx, cy + lie.dy, b, 1, 0)
      expect(at.x).toBeCloseTo(cx + lie.dx, 5)
      expect(at.y).toBeCloseTo(cy + lie.dy, 5)
    }
    expect(moved).toBeGreaterThan(500)
    expect(stuck).toBeGreaterThan(100)
  })
})

describe('getting there', () => {
  const room = solidOf(['######', '#....#', '#....#', '#....#', '######'])

  it('a standing body is where it was; the pull grows as it tips and never jumps', () => {
    const y = 4 * T - 2
    const lie = placeLying(room, 3 * T, y, BODY, T)
    expect(holdClear(lie, 3 * T, y, BODY, 0, 0)).toEqual({ x: 3 * T, y })
    let last = y
    for (let d = 0; d <= 1.0001; d += 0.02) {
      const at = holdClear(lie, 3 * T, y, BODY, Math.min(1, d), 0)
      expect(at.y).toBeLessThanOrEqual(last)
      expect(last - at.y).toBeLessThan(0.5)
      last = at.y
    }
    expect(last + BODY.d).toBeCloseTo(4 * T, 6)
  })

  it('in the air it passes in front of a north face, and comes clear as it lands', () => {
    const lie = placeLying(room, 3 * T, T + 8, BODY, T)
    expect(holdClear(lie, 3 * T, T + 8 - 20, BODY, 1, 20).y).toBe(T + 8 - 20)
    let last = -Infinity
    for (let air = 20; air >= 0; air -= 0.5) {
      const { y } = holdClear(lie, 3 * T, T + 8 - air, BODY, 1, air)
      expect(y).toBeGreaterThan(last)
      last = y
    }
    expect(holdClear(lie, 3 * T, T + 8, BODY, 1, 0).y).toBeCloseTo(T + BODY.u, 6)
  })

  it('art nobody can measure falls back to the body ellipse', () => {
    const e = extentOf(ellipseSupport(48, 48), 0, false)
    expect(e.l).toBeCloseTo(12, 9)
    expect(e.u).toBeCloseTo(21.6, 9)
  })
})
