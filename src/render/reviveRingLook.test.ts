// The three rings side by side, first with their colours and then without.
// A friend with red-green colour blindness is still a friend on the floor.

import { describe, expect, it } from 'vitest'
import { TILE_PX } from './art'
import { GROUND_SQUASH, markerStyle } from './playerMarkers'
import { FEET_BELOW_MIDDLE, PIPS, beatMarks, bodyAt, passBehind, ringMarks, signClearOf, type Mark } from './reviveRingLook'
import type { Fate } from './reviveRing'

const FATES: readonly Fate[] = ['helped', 'waking', 'dying']
const AMOUNTS = [undefined, 0, 0.01, 0.35, 0.5, 0.98, 1]
const TICKS = Array.from({ length: 60 }, (_, t) => t)

/** Everything about a mark but its colour. */
const grey = (marks: readonly Mark[]) => marks.map((m) => ({ ...m, color: 0 }))

/** The nearest and farthest a mark comes to a point, px. */
const span = (m: Mark, x: number, y: number): [number, number] => {
  if (m.kind === 'dot') {
    const d = Math.hypot(m.x - x, m.y - y)
    return [d - m.r, d + m.r]
  }
  const points: (readonly [number, number])[] = []
  if (m.kind === 'arc')
    for (let u = m.from; u <= m.to; u += 1 / 128) points.push([(m.x ?? 0) + Math.sin(u * Math.PI * 2) * m.r, (m.y ?? 0) - Math.cos(u * Math.PI * 2) * m.r])
  else
    m.points.slice(1).forEach(([bx, by], i) => {
      const [ax, ay] = m.points[i]
      for (let u = 0; u <= 1; u += 1 / 16) points.push([ax + (bx - ax) * u, ay + (by - ay) * u])
    })
  const d = points.map(([px, py]) => Math.hypot(px - x, py - y))
  return [Math.min(...d) - m.width / 2, Math.max(...d) + m.width / 2]
}

/** The solid part of a ring: what a glance measures. */
const band = (marks: readonly Mark[]): Extract<Mark, { kind: 'arc' }>[] => marks.filter((m) => m.kind === 'arc').filter((m) => m.alpha === 1)

describe('three rings, no colours', () => {
  it('helped is a band that grows clockwise from the top', () => {
    const at = (amount: number) => band(ringMarks({ fate: 'helped', amount }, 0))
    expect(at(0.25)).toMatchObject([{ from: 0, to: 0.25 }])
    expect(at(0.75)).toMatchObject([{ from: 0, to: 0.75 }])
  })

  it('dying is a band that burns away clockwise from the top', () => {
    const at = (amount: number) => band(ringMarks({ fate: 'dying', amount }, 8))
    expect(at(0.75)).toMatchObject([{ from: 0.25, to: 1 }])
    expect(at(0.25)).toMatchObject([{ from: 0.75, to: 1 }])
  })

  it('waking has no band at all: pips, and more of them lit as time goes', () => {
    const lit = (amount: number): number => ringMarks({ fate: 'waking', amount }, 0).filter((m) => m.kind === 'dot' && m.alpha === 1 && m.r > 3).length
    expect(band(ringMarks({ fate: 'waking', amount: 0.5 }, 0))).toEqual([])
    expect([lit(0), lit(0.5), lit(1)]).toEqual([0, PIPS / 2, PIPS])
  })

  it('no two of them share a silhouette, even when the phone does not know how long', () => {
    for (const amount of AMOUNTS) {
      const looks = FATES.map((fate) => JSON.stringify(grey(ringMarks({ fate, amount }, 4))))
      expect(new Set(looks).size).toBe(3)
    }
  })

  it('not knowing looks like not knowing: a sign and no gauge, because an empty gauge says "no time left"', () => {
    const groove = (fate: Fate, amount?: number) => ringMarks({ fate, amount }, 4).filter((m) => m.kind === 'arc' && m.width > 2)
    for (const fate of FATES) {
      expect(groove(fate, 0).length, fate).toBeGreaterThan(0)
      expect(groove(fate), fate).toEqual([])
      expect(ringMarks({ fate }, 4).some((m) => m.kind === 'line' && m.alpha > 0.5), fate).toBe(true)
    }
    expect(ringMarks({ fate: 'waking' }, 4).filter((m) => m.kind === 'dot')).toEqual([])
  })

  it('the dot of the "!" never touches the ring, even at the top of a heartbeat', () => {
    for (const t of TICKS) {
      const marks = ringMarks({ fate: 'dying', amount: 0.2 }, t)
      const rim = Math.max(...marks.filter((m) => m.kind === 'arc' && m.width > 2).map((m) => span(m, 0, 0)[1]))
      const dot = Math.min(...marks.filter((m) => m.kind === 'dot').map((m) => span(m, 0, 0)[0]))
      expect(dot, `tick ${t}`).toBeGreaterThan(rim)
    }
  })

  it('and the whole of the dying ring flares together on the beat, which is what a grey screen has instead of red', () => {
    const colours = (t: number) => new Set(ringMarks({ fate: 'dying', amount: 0.5 }, t).filter((m) => m.alpha === 1).map((m) => m.color))
    expect([colours(0).size, colours(12).size]).toEqual([1, 1])
    expect([...colours(0)]).not.toEqual([...colours(12)])
  })

  it('the heart of the dying ring beats faster as it runs out', () => {
    const beats = (amount: number): number => {
      const r = TICKS.map((t) => (ringMarks({ fate: 'dying', amount }, t)[0] as { r: number }).r)
      return r.filter((v, i) => i > 0 && v > r[i - 1]).length
    }
    expect(beats(0.9)).toBeLessThan(beats(0.5))
    expect(beats(0.5)).toBeLessThan(beats(0.1))
  })
})

describe('what is inside the ring stays visible', () => {
  const marker = markerStyle({ slot: 0, self: true, downed: true })
  const rx = marker.radius * TILE_PX + marker.width
  const ry = marker.radius * TILE_PX * GROUND_SQUASH + marker.width

  /** A 14 px wide body, 45 px from its feet to its hair, and its marker's rim. */
  const kept = [
    ...[FEET_BELOW_MIDDLE - 45, -10, 0, 10, FEET_BELOW_MIDDLE].flatMap((y) => [[-5, y], [5, y]]),
    [-rx, FEET_BELOW_MIDDLE],
    [rx, FEET_BELOW_MIDDLE],
    [0, FEET_BELOW_MIDDLE + ry],
  ]

  it.each(FATES)('at every moment of a %s ring: nothing crosses the body, its hair or the marker at its feet', (fate) => {
    for (const amount of AMOUNTS)
      for (const t of TICKS) {
        const gaps = ringMarks({ fate, amount }, t).flatMap((m) => kept.map(([x, y]) => span(m, x, y)[0]))
        expect(Math.min(...gaps), `amount ${amount} tick ${t}`).toBeGreaterThan(0)
      }
  })

  it.each(FATES)('and a %s ring keeps to its own tile and a half, so two friends down side by side read as two', (fate) => {
    const round = TICKS.flatMap((t) => ringMarks({ fate, amount: 0.5 }, t)).filter((m) => m.kind === 'arc')
    expect(Math.max(...round.map((m) => m.r + m.width / 2))).toBeLessThan(TILE_PX * 1.5)
  })
})

describe('whoever is helping stands about where the ring is', () => {
  /** Everywhere a helper can stand: all round, from toe to toe out to arm's length. */
  const SPOTS = [0.4, 0.7, 0.9, 1, 1.29].flatMap((d) => Array.from({ length: 16 }, (_, i) => [Math.sin((i / 8) * Math.PI) * d * TILE_PX, Math.cos((i / 8) * Math.PI) * d * TILE_PX] as const))

  it('and is never painted over: not their face, not the marker at their feet', () => {
    for (const [dx, dy] of SPOTS) {
      const bodies = [bodyAt(dx, dy)]
      const marks = passBehind(ringMarks({ fate: 'helped', amount: 0.9 }, 5, signClearOf(bodies)), bodies)
      const loud = marks.filter((m) => m.alpha > 0.3)
      const feet = FEET_BELOW_MIDDLE + dy
      const gaps = loud.flatMap((m) => [feet - 40, feet - 30, feet - 15, feet].map((y) => span(m, dx, y)[0]))
      expect(Math.min(...gaps), `helper at ${dx.toFixed(0)},${dy.toFixed(0)}`).toBeGreaterThan(0)
    }
  })

  it('and the band still measures the same, from the top to where it had got to', () => {
    for (const [dx, dy] of SPOTS) {
      const arcs = passBehind(ringMarks({ fate: 'helped', amount: 0.6 }, 0), [bodyAt(dx, dy)]).filter((m) => m.kind === 'arc' && m.width === 6)
      const length = arcs.reduce((n, m) => n + (m.kind === 'arc' ? m.to - m.from : 0), 0)
      expect(length).toBeCloseTo(0.6)
    }
  })

  it('and nobody near means nothing changes', () => {
    const marks = ringMarks({ fate: 'dying', amount: 0.6 }, 0)
    expect(passBehind(marks, [])).toEqual(marks)
    expect(passBehind(marks, [bodyAt(TILE_PX * 4, 0)])).toEqual(marks)
  })
})

describe('the beats', () => {
  it.each(['up', 'lost', 'gone'] as const)('%s fades to nothing, and drawing it late or early breaks nothing', (kind) => {
    for (const m of beatMarks({ kind, amount: 0.6 }, 1)) expect(m.alpha).toBeCloseTo(0)
    for (const u of [-1, 0, 0.5, 1, 7])
      for (const m of beatMarks({ kind, amount: 0.6 }, u)) {
        expect(m.alpha).toBeGreaterThanOrEqual(0)
        expect(m.alpha).toBeLessThanOrEqual(1)
        if (m.kind === 'arc') expect(m.r).toBeGreaterThanOrEqual(0)
      }
  })

  it('up opens outward, gone closes inward, and lost comes apart in pieces', () => {
    const reach = (kind: 'up' | 'gone', u: number): number => Math.max(...beatMarks({ kind }, u).map((m) => span(m, 0, 0)[1]))
    expect(reach('up', 0.8)).toBeGreaterThan(reach('up', 0.1))
    expect(reach('gone', 0.8)).toBeLessThan(reach('gone', 0.1))
    const pieces = (amount: number): number => beatMarks({ kind: 'lost', amount }, 0.2).length
    expect(pieces(0.9)).toBeGreaterThan(pieces(0.3))
  })
})
