// A dead body lies clear of the walls (#182), at the entity layer the game
// draws with: the real sim kills a body beside each wall, EntityViews draws
// its ghost, and every OPAQUE PIXEL of the shipped frame it shows is put
// through the sprite's own transform and tested against the solid tiles.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Graphics, Sprite, Texture } from 'pixi.js'
import { isSolidTile } from '../game/levelgen/level'
import { spawnNpc } from '../game/populate'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import { fakeArt, tank, trace, type Scene, type TraceOpts } from './animTestkit'
import { CHAR_PX, TILE_PX, type ArtRegistry } from './art'
import { poseAt, TUMBLE, type BodyTrack } from './displayBody'
import { isCrash } from './droneCrash'
import { hullOfPixels, type Hull } from './keepClear'
import { decodePng } from './pngTestkit'
import type { EntityViews } from './sprites'

interface GhostPeek {
  id: number
  start: number
  sprite: Sprite
  body?: BodyTrack
  floor?: Graphics
}
const ghostsOf = (v: EntityViews): GhostPeek[] => (v as unknown as { ghosts: GhostPeek[] }).ghosts

const PACK = join(process.cwd(), 'public', 'themes', 'swampspace')
const manifest = JSON.parse(readFileSync(join(PACK, 'manifest.json'), 'utf8')) as { sprites: Record<string, string> }
const frames = new Map<string, ReturnType<typeof decodePng>>()
/** The shipped 48 px frame behind a testkit texture ("lobber.e.walk.3"). */
const pixelsOf = (t: Texture, as?: string): ReturnType<typeof decodePng> => {
  const [named, dir, ...state] = t.label!.split('.')
  const kind = as ?? named
  const key = `char.${kind}.${dir}-${state.join('-')}`
  const file = manifest.sprites[key] ?? manifest.sprites[`char.${kind}.${dir}-idle`]
  if (!frames.has(file)) frames.set(file, decodePng(readFileSync(join(PACK, file))))
  return frames.get(file)!
}
const art: ArtRegistry = {
  ...fakeArt({}, {}, {}, undefined, CHAR_PX),
  bodyHull: (t): Hull | undefined => {
    const p = pixelsOf(t)
    return hullOfPixels(p.rgba, p.width, p.height, p.width / CHAR_PX)
  },
}

/** Deepest any opaque pixel's centre sits inside a solid tile, px. */
const overWall = (g: GhostPeek, solid: (tx: number, ty: number) => boolean, as?: string): number => {
  const s = g.sprite
  const p = pixelsOf(s.texture, as)
  s.updateLocalTransform()
  const m = s.localTransform
  let deep = 0
  for (let y = 0; y < p.height; y++) {
    for (let x = 0; x < p.width; x++) {
      if (p.rgba[(y * p.width + x) * 4 + 3] <= 8) continue
      const lx = x + 0.5 - s.anchor.x * CHAR_PX
      const ly = y + 0.5 - s.anchor.y * CHAR_PX
      const wx = m.a * lx + m.c * ly + m.tx
      const wy = m.b * lx + m.d * ly + m.ty
      const tx = Math.floor(wx / TILE_PX)
      const ty = Math.floor(wy / TILE_PX)
      if (solid(tx, ty)) deep = Math.max(deep, Math.min(wx - tx * TILE_PX, (tx + 1) * TILE_PX - wx, wy - ty * TILE_PX, (ty + 1) * TILE_PX - wy))
    }
  }
  return deep
}

type Wall = 'E' | 'W' | 'N' | 'S'
const WALLS: Wall[] = ['E', 'W', 'N', 'S']
const AIM: Record<Wall, [number, number]> = { E: [1, 0], W: [-1, 0], N: [0, -1], S: [0, 1] }

/** walledRoom(20, 10): the body `off` tiles from the wall, shot toward it.
 * `max` hp 24 throws it, 200 is a plink: it topples. `extra` spawns one more
 * entity first, so the body's id, and the side it topples to, flips. */
const kill = (kind: string, wall: Wall, off: number, max: number, extra = false): Scene => {
  const world = worldFromRows(walledRoom(20, 10), { seed: 5 })
  const [ax, ay] = AIM[wall]
  const mx = wall === 'E' ? 19 - off : wall === 'W' ? 1 + off : 10.5
  const my = wall === 'S' ? 9 - off : wall === 'N' ? 1 + off : 5.5
  const p = tank(world, mx - 4 * ax, my - 4 * ay)
  arm(p, 'rivetDriver')
  if (extra) tank(world, 15.5, 5.5)
  const m = spawnNpc(world, kind, mx, my)
  m.speed = 0
  m.health!.max = max
  m.health!.hp = 1
  return { w: world, focus: [m], before: () => {}, n: 90, inputs: new Map([[0, { attack: true, aimX: ax, aimY: ay }]]) }
}

/** Every drawn tick on which the body is down: worst overlap, and how many. */
const lying = (scene: Scene, opts: TraceOpts): { worst: number; ticks: number; thrown: boolean; slammed: boolean } => {
  const solid = (x: number, y: number): boolean => isSolidTile(scene.w.level, x, y)
  const out = { worst: 0, ticks: 0, thrown: false, slammed: false }
  trace(scene, art, {
    tumble: true,
    ...opts,
    inspect: (v, tick) => {
      const g = ghostsOf(v).find((x) => x.id === scene.focus[0].id)
      if (!g) return
      out.thrown = g.body !== undefined
      out.slammed = g.body?.slam !== undefined
      const down = g.body ? poseAt(g.body, tick + 0.5 - g.start).z === 0 && Math.abs(g.sprite.rotation) >= Math.PI / 2 - 1e-9 : Math.abs(g.sprite.rotation) > Math.PI / 3
      if (!down) return
      out.ticks++
      out.worst = Math.max(out.worst, overWall(g, solid))
    },
  })
  return out
}

/** A pixel's centre may sit this deep: the hull is measured to its edge, so
 * this is float noise and the nearest-pixel corner of a turning body. */
const CLEAR = 0.01

describe('no opaque pixel of a lying body is over a wall', () => {
  // The four outlines that differ most: tall and thin, all legs, the pod
  // carrier the bug was seen on, broad shoulders. And two drawn larger than the rest.
  for (const kind of ['mutant', 'gloamhound', 'lobber', 'breacher', 'boss', 'bellwether']) {
    for (const wall of WALLS) {
      it(`${kind}, ${wall}: thrown into it hard (slam), gently (slam off), and toppled beside it`, () => {
        for (const off of [0.36, 0.7, 1.1]) {
          const slam = lying(kill(kind, wall, off, 24), { slam: true })
          expect(slam.thrown).toBe(true)
          expect(slam.ticks).toBeGreaterThan(15)
          expect(slam.worst, `slam, ${off} off`).toBeLessThan(CLEAR)
          const stop = lying(kill(kind, wall, off, 24), { slam: false })
          expect(stop.slammed).toBe(false)
          expect(stop.worst, `stop, ${off} off`).toBeLessThan(CLEAR)
          for (const extra of [false, true]) {
            const topple = lying(kill(kind, wall, off, 200, extra), {})
            expect(topple.thrown).toBe(false)
            expect(topple.ticks).toBeGreaterThan(3)
            expect(topple.worst, `topple, ${off} off`).toBeLessThan(CLEAR)
          }
        }
      })
    }
  }

  it('the measure can fail: the same kills drawn without the hull or the level are over the wall', () => {
    // No level: EntityViews knows no walls, and draws what it drew before.
    const scene = kill('lobber', 'W', 0.7, 24)
    const real = scene.w.level
    let worst = 0
    trace({ ...scene, w: scene.w }, art, {
      tumble: true,
      inspect: (v) => {
        ;(v as unknown as { solid: () => boolean }).solid = () => false
        for (const g of ghostsOf(v)) if (Math.abs(g.sprite.rotation) > 1.5) worst = Math.max(worst, overWall(g, (x, y) => isSolidTile(real, x, y)))
      },
    })
    expect(worst).toBeGreaterThan(5)
  })
})

describe('a crashing drone', () => {
  // The testkit's mutant wearing the shipped drone's pixels (the warden).
  const DRONE = 'warden'
  const droneArt: ArtRegistry = {
    ...fakeArt({}, {}, { mutant: 'spore-drone' }, undefined, CHAR_PX),
    bodyHull: (t): Hull | undefined => {
      const p = pixelsOf(t, DRONE)
      return hullOfPixels(p.rgba, p.width, p.height, p.width / CHAR_PX)
    },
  }

  /** Every tick of its wreck: the worst overlap, how many, and its place. */
  const wreck = (scene: Scene, noWalls = false): { worst: number; ticks: number; clipped: boolean } => {
    const solid = (x: number, y: number): boolean => isSolidTile(scene.w.level, x, y)
    const out = { worst: 0, ticks: 0, clipped: false }
    trace({ ...scene, n: 130 }, droneArt, {
      tumble: true,
      slam: true,
      inspect: (v, tick) => {
        if (noWalls) (v as unknown as { solid: () => boolean }).solid = () => false
        const g = ghostsOf(v).find((x) => x.id === scene.focus[0].id)
        if (!g) return
        expect(g.body && isCrash(g.body)).toBe(true)
        if (!isCrash(g.body!) || tick + 0.5 - g.start < g.body.crash) return
        out.ticks++
        out.clipped ||= g.sprite.mask != null
        out.worst = Math.max(out.worst, overWall(g, solid, DRONE))
      },
    })
    return out
  }

  for (const wall of WALLS) {
    it(`${wall}: from the moment it hits the floor, no opaque pixel of it is over the wall`, () => {
      for (const off of [0.36, 0.7, 1.1, 1.8]) {
        for (const max of [24, 200]) {
          const seen = wreck(kill('mutant', wall, off, max))
          expect(seen.ticks).toBeGreaterThan(80)
          expect(seen.clipped).toBe(false)
          expect(seen.worst, `${off} off, max ${max}`).toBeLessThan(CLEAR)
        }
      }
    })
  }

  it('the measure can fail: with the walls hidden from the renderer it lies over one', () => {
    expect(Math.max(...WALLS.map((w) => wreck(kill('mutant', w, 0.36, 24), true).worst))).toBeGreaterThan(3)
  })
})

describe('tight places', () => {
  /** A one-tile doorway through a thick wall, the body in the middle of it. */
  const doorway = (kind: string, max: number): Scene => {
    const rows = ['#########', '#.......#', '#.......#', '#.......#', '####.####', '####.####', '####.####', '#.......#', '#.......#', '#########']
    const world = worldFromRows(rows, { seed: 5 })
    const p = tank(world, 4.5, 2.5)
    arm(p, 'rivetDriver')
    const m = spawnNpc(world, kind, 4.5, 5.5)
    m.speed = 0
    m.health!.max = max
    m.health!.hp = 1
    return { w: world, focus: [m], before: () => {}, n: 90, inputs: new Map([[0, { attack: true, aimX: 0, aimY: 1 }]]) }
  }

  it('a topple in a one-tile doorway is clipped to the floor, and the clip is freed with the ghost', () => {
    const scene = doorway('mutant', 200)
    let last: GhostPeek | undefined
    let clipped = 0
    trace(scene, art, {
      tumble: true,
      inspect: (v) => {
        const g = ghostsOf(v)[0]
        if (!g) return
        last = g
        if (!g.sprite.mask) return
        clipped++
        expect(g.sprite.mask).toBe(g.floor)
        const b = g.floor!.getLocalBounds()
        // Down the shaft and into the rooms, but the body's own rows are the
        // shaft's: the clip must not contain a jamb.
        expect(g.floor!.containsPoint({ x: 4.5 * TILE_PX, y: 5.5 * TILE_PX })).toBe(true)
        expect(g.floor!.containsPoint({ x: 3.9 * TILE_PX, y: 5.5 * TILE_PX })).toBe(false)
        expect(g.floor!.containsPoint({ x: 5.1 * TILE_PX, y: 5.5 * TILE_PX })).toBe(false)
        expect(b.width).toBeGreaterThan(0)
      },
    })
    expect(clipped).toBeGreaterThan(3)
    expect(last!.floor!.destroyed).toBe(true)
    expect(last!.sprite.destroyed).toBe(true)
  })

  it('a body thrown through the doorway ends clear or clipped, never over a jamb', () => {
    const scene = doorway('gloamhound', 24)
    let ticks = 0
    trace(scene, art, {
      tumble: true,
      slam: true,
      inspect: (v, tick) => {
        const g = ghostsOf(v)[0]
        if (!g?.body || tick + 0.5 - g.start < g.body.settle) return
        ticks++
        if (!g.sprite.mask) expect(overWall(g, (x, y) => isSolidTile(scene.w.level, x, y))).toBeLessThan(CLEAR)
      },
    })
    expect(ticks).toBeGreaterThan(TUMBLE.hold)
  })

  it('in the open the body lies exactly where it always did', () => {
    const make = (): Scene => {
      const s = kill('mutant', 'E', 9, 24)
      return s
    }
    const seen = (a: ArtRegistry): string[] => {
      const out: string[] = []
      trace(make(), a, { tumble: true, inspect: (v) => out.push(ghostsOf(v).map((g) => `${g.sprite.position.x},${g.sprite.position.y},${g.sprite.rotation}`).join()) })
      return out
    }
    const measured = seen(art)
    expect(measured.some((s) => s !== '')).toBe(true)
    expect(measured).toEqual(seen(fakeArt({}, {}, {}, undefined, CHAR_PX)))
  })
})
