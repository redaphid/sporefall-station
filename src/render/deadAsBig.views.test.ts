// The Mireclaw Alpha stands half again as tall as anything it ever hatched. The moment it
// died it was as tall as the rest of them, and only then fell over. Whoever is drawn larger
// than plain (art.ARCHETYPE_SCALE) falls, lies and fades as large as they stood.

import { describe, expect, it } from 'vitest'
import type { Graphics, Sprite } from 'pixi.js'
import { spawnNpc } from '../game/populate'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import { fakeArt, tank, trace, type Frame, type Scene, type TraceOpts } from './animTestkit'
import { ARCHETYPE_SCALE, CHAR_PX } from './art'
import type { BodyTrack } from './displayBody'
import type { EntityViews } from './sprites'

interface GhostPeek {
  id: number
  sprite: Sprite
  body?: BodyTrack
  shadow?: Graphics
}
const ghostsOf = (v: EntityViews): GhostPeek[] => (v as unknown as { ghosts: GhostPeek[] }).ghosts

const art = fakeArt({}, {}, {}, undefined, CHAR_PX)

/** `kind`, shot from the west. Of `max` 24 health the round throws it, of 400 it topples.
 * `room` tiles behind it there is a wall. */
const shot = (kind: string, max: number, room = 9): Scene => {
  const w = worldFromRows(walledRoom(20, 12), { seed: 5 })
  const at = { x: 19 - room, y: 6.5 }
  const p = tank(w, at.x - 5, at.y)
  arm(p, 'rivetDriver')
  const e = spawnNpc(w, kind, at.x, at.y)
  Object.assign(e, { speed: 0 })
  Object.assign(e.health!, { max, hp: 1 })
  return { w, focus: [e], before: () => {}, n: 120, inputs: new Map([[0, { attack: true, aimX: 1, aimY: 0 }]]) }
}

interface Fall {
  alive: Frame
  dead: Frame[]
  /** Pixels of the sprite's own size its picture takes: 1 is plain, squashed or not. */
  area: number[]
  shadows: number[]
  thrown: boolean
  slammed: boolean
}
const fall = (scene: Scene, opts: TraceOpts = {}): Fall => {
  const out = { area: [] as number[], shadows: [] as number[], thrown: false, slammed: false }
  const id = scene.focus[0].id
  const frames = trace(scene, art, {
    tumble: true,
    ...opts,
    inspect: (v) => {
      const g = ghostsOf(v).find((x) => x.id === id)
      if (!g) return
      g.sprite.updateLocalTransform()
      const m = g.sprite.localTransform
      out.area.push(Math.abs(m.a * m.d - m.b * m.c))
      if (g.shadow) out.shadows.push(g.shadow.scale.y)
      out.thrown = g.body !== undefined
      out.slammed = g.body?.slam !== undefined
    },
  })[id]
  return { ...out, alive: frames.filter((f) => !f.ghost).at(-1)!, dead: frames.filter((f) => f.ghost) }
}

/** Everybody with a size of their own, and one without. */
const SIZES = { ...ARCHETYPE_SCALE, mutant: 1 }

describe('nobody shrinks by dying', () => {
  it('there are some to try it on', () => {
    expect(Object.values(ARCHETYPE_SCALE).filter((s) => s !== 1).length).toBeGreaterThan(0)
  })

  for (const [kind, size] of Object.entries(SIZES)) {
    it(`${kind} (${size}): it topples as large as it stood`, () => {
      const { dead, area, thrown } = fall(shot(kind, 400))
      expect(thrown).toBe(false)
      expect(dead.length).toBeGreaterThan(8)
      for (const f of dead) {
        expect(Math.abs(f.sx)).toBeGreaterThan(0.9 * size)
        expect(f.sy).toBeGreaterThan(0.9 * size)
      }
      expect(Math.max(...area)).toBeLessThan(1.15 * size * size)
    })

    it(`${kind} (${size}): thrown, it flies and lies as large, and so does its shadow`, () => {
      const { alive, dead, area, shadows, thrown } = fall(shot(kind, 24))
      if (kind === 'hivespire') return expect(thrown).toBe(false) // it has roots
      expect(thrown).toBe(true)
      for (const a of area) expect(a).toBeCloseTo(size * size, 6)
      for (const s of shadows) expect(s).toBe(size)
      // It leaves the floor from where it stood: its feet do not jump.
      expect(Math.abs(dead[0].y + (size * CHAR_PX) / 2 - alive.y)).toBeLessThan(5)
    })

    it(`${kind} (${size}): hard into a wall, it is squashed and springs back to its own size`, () => {
      const { area, slammed } = fall(shot(kind, 24, 0.7), { slam: true })
      if (kind === 'hivespire') return
      expect(slammed).toBe(true)
      expect(Math.min(...area)).toBeGreaterThan(0.5 * size * size)
      expect(Math.min(...area)).toBeLessThan(0.99 * size * size)
      expect(area.at(-1)).toBeCloseTo(size * size, 6)
    })
  }
})
