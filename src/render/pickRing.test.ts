import { Graphics, Polygon } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import { TILE_PX } from './art'
import { drawPickRings } from './pickRing'

// From the lock on Deck Nine to the corner where the station's plans begin is a
// long way, and for five months every picked lock drew it.

const R = TILE_PX * 0.62
/** Every point the bright arc's pen visits. */
const arcPoints = (g: Graphics): [number, number][] => {
  const strokes = g.context.instructions.filter((i) => i.action === 'stroke')
  expect(strokes, 'a dark track and a bright arc').toHaveLength(2)
  return strokes[1].data.path.shapePath.shapePrimitives.flatMap(({ shape }) => {
    if (!(shape instanceof Polygon)) return expect.fail('the arc should be a run of points')
    const { points } = shape
    return points.flatMap((v, i): [number, number][] => (i % 2 ? [] : [[v, points[i + 1]]]))
  })
}
const drawn = (x: number, y: number, progress: number): Graphics => {
  const g = new Graphics()
  drawPickRings(g, [{ doorId: 1, x, y, progress }])
  return g
}

describe('the ring round a lock being picked', () => {
  for (const [x, y] of [[60.5, 47.5], [0.5, 0.5], [3.5, 90.5], [120.5, 1.5]])
    for (const progress of [0, 1 / 105, 0.25, 0.5, 0.98, 1])
      it(`stays round the lock at ${x}, ${y}, ${Math.round(progress * 100)}% done`, () => {
        const g = drawn(x, y, progress)
        for (const [px, py] of arcPoints(g)) expect(Math.hypot(px - x * TILE_PX, py - y * TILE_PX)).toBeCloseTo(R, 3)
        const { minX, maxX, minY, maxY } = g.context.bounds
        expect(maxX - minX).toBeLessThanOrEqual(2 * R + 6)
        expect(maxY - minY).toBeLessThanOrEqual(2 * R + 6)
      })

  it('starts at the top and goes clockwise', () => {
    const [x, y] = [10.5, 10.5]
    const pts = arcPoints(drawn(x, y, 0.25))
    expect(pts[0][0]).toBeCloseTo(x * TILE_PX, 3)
    expect(pts[0][1]).toBeCloseTo(y * TILE_PX - R, 3)
    const last = pts[pts.length - 1]
    expect(last[0]).toBeCloseTo(x * TILE_PX + R, 3)
    expect(last[1]).toBeCloseTo(y * TILE_PX, 3)
  })

  it('holds good drawn again and again on the same sheet, as the game does it', () => {
    const g = new Graphics()
    for (let t = 0; t <= 105; t++) {
      drawPickRings(g, [{ doorId: 1, x: 60.5, y: 47.5, progress: t / 105 }])
      for (const [px, py] of arcPoints(g)) expect(Math.hypot(px - 60.5 * TILE_PX, py - 47.5 * TILE_PX)).toBeCloseTo(R, 3)
    }
  })

  it('one to each lock at work, and gone when the work is', () => {
    const g = new Graphics()
    const two = [{ doorId: 1, x: 5.5, y: 4.5, progress: 0.5 }, { doorId: 2, x: 15.5, y: 4.5, progress: 0.1 }]
    const strokes = (): number => g.context.instructions.filter((i) => i.action === 'stroke').length
    drawPickRings(g, two)
    expect(strokes()).toBe(4)
    expect([g.context.bounds.minX < 5 * TILE_PX, g.context.bounds.maxX > 16 * TILE_PX]).toEqual([true, true])
    drawPickRings(g, two.slice(1))
    expect([strokes(), g.context.bounds.minX > 14 * TILE_PX]).toEqual([2, true])
    drawPickRings(g, [])
    expect(strokes()).toBe(0)
  })
})
