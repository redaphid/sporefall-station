// Somebody at last got the Alpha to stand still, and it wore the frost like a borrowed
// shirt. What ails a body is as large as the body.
import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { applyStatus } from '../game/systems/statusFx'
import { walledRoom, worldFromRows } from '../game/testkit'
import { charFootPx } from './anim'
import { ARCHETYPE_SCALE, CHAR_PX, TILE_PX } from './art'
import { StatusFxLayer } from './statusShaders'

interface Quad {
  x: number
  y: number
  halfW: number
  halfH: number
}
/** The layer, and what it pushed on its last picture. */
const layer = (): { fx: StatusFxLayer; quads: Quad[] } => {
  const fx = new StatusFxLayer()
  const quads: Quad[] = []
  // There is no glass here: what would go to it is written down instead.
  ;(fx as unknown as { mesh: unknown }).mesh = { ok: true, begin: () => (quads.length = 0), push: (q: Quad) => quads.push(q), end: () => {} }
  return { fx, quads }
}
const ail = (kind: string, status: 'frozen' | 'burning' | 'electrified' | 'wet' = 'frozen'): Entity => {
  const w = worldFromRows(walledRoom(20, 10), { seed: 5, hostile: false })
  const e = spawnNpc(w, kind, 10, 5.5)
  applyStatus(w, e, status, 90)
  expect(e.fx?.[status]).toBeDefined()
  return e
}
const box = (e: Entity): Quad => {
  const { fx, quads } = layer()
  fx.update([e], 1, 3)
  expect(quads.length).toBeGreaterThan(0)
  return { ...quads[0] }
}

describe('what ails a body', () => {
  const small = box(ail('mutant'))
  const feet = charFootPx(5.5, TILE_PX)

  it('covers one of the usual size from over the head to under the feet, as it always did', () => {
    expect(small.x).toBe(10 * TILE_PX)
    expect(small.y).toBe(feet - CHAR_PX / 2)
    expect(small.y - small.halfH).toBeLessThan(feet - CHAR_PX)
    expect(small.y + small.halfH).toBeGreaterThan(feet)
  })

  for (const [kind, size] of Object.entries(ARCHETYPE_SCALE))
    for (const status of ['frozen', 'burning', 'electrified', 'wet'] as const)
      it(`${kind}, ${status}: ${size} times as wide and as tall, on the same feet`, () => {
        const usual = box(ail('mutant', status))
        const big = box(ail(kind, status))
        expect(big.halfW).toBeCloseTo(usual.halfW * size, 6)
        expect(big.halfH).toBeCloseTo(usual.halfH * size, 6)
        expect(big.x).toBe(usual.x)
        expect(feet - big.y).toBeCloseTo((feet - usual.y) * size, 6)
        // Its head is under it as well.
        expect(big.y - big.halfH).toBeLessThan(feet - CHAR_PX * size)
      })
})
