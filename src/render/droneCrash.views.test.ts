// The drone on screen: a real kill in a real room, and the entity layer drawing
// what becomes of it. It was a patrol unit once. It is a hazard now, briefly,
// and then it is litter.

import type { Container } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { spawnProjectile } from '../game/systems/combat'
import { addStatus } from '../game/systems/statusFx'
import { walledRoom, worldFromRows } from '../game/testkit'
import type { World } from '../game/world'
import { fakeArt, tank, trace, type FakeClips, type Frame, type Scene, type TraceOpts } from './animTestkit'
import { CRASH, crashEnd, isCrash, type CrashTrack } from './droneCrash'
import type { BodyTrack } from './displayBody'

/** The mutant's body, drawn as a thing that hovers. */
const hovering = (clips: FakeClips = {}) => fakeArt({ mutant: clips }, {}, { mutant: 'spore-drone' })
const drones = hovering()

interface Seen {
  frames: Record<number, Frame[]>
  bodies: Map<number, BodyTrack | undefined>
  starts: Map<number, number>
  /** How many things the layer held each tick, and how many ghosts. */
  parts: number[]
  most: number
}

const run = (scene: Scene, opts: TraceOpts = {}, art = drones): Seen => {
  const seen: Seen = { frames: {}, bodies: new Map(), starts: new Map(), parts: [], most: 0 }
  seen.frames = trace(scene, art, {
    tumble: true,
    ...opts,
    inspect: (v) => {
      const { ghosts } = v as unknown as { ghosts: { id: number; start: number; body?: BodyTrack }[] }
      for (const g of ghosts) {
        seen.bodies.set(g.id, g.body)
        seen.starts.set(g.id, g.start)
      }
      seen.parts.push((v as unknown as { root: Container }).root.children.length)
      seen.most = Math.max(seen.most, ghosts.length)
    },
  })
  return seen
}

const fell = (fs: Frame[]): Frame[] => fs.filter((f) => f.ghost)
const crashOf = (s: Seen, e: Entity): CrashTrack => {
  const b = s.bodies.get(e.id)
  expect(b && isCrash(b)).toBe(true)
  return b as CrashTrack
}

const room = (): { w: World; p: Entity } => {
  const w = worldFromRows(walledRoom(24, 14), { seed: 5 })
  const p = tank(w, 6.5, 7.5)
  p.speed = 0
  p.facing = 0
  return { w, p }
}
const drone = (w: World, x: number, y: number, hp: number, max = hp): Entity => {
  const d = spawnNpc(w, 'mutant', x, y)
  d.speed = 0
  d.health = { hp, max, iframes: 0 }
  return d
}

/** A grenade coming down here on the next tick. */
const grenade = (w: World, owner: Entity, x: number, y: number, radius: number, damage: number): void => {
  spawnProjectile(w, owner, 0, 0, 1)
  const g = w.entities.at(-1)!
  g.pos = { x, y }
  g.prevPos = { x, y }
  g.vel = { x: 0, y: 0 }
  g.projectile = { ownerId: owner.id, damage: 0, ttl: 1, onLand: { kind: 'explode', radius, damage }, arc: true }
}

/** One rivet east, into a drone two tiles away. */
const rivet = (hp = 10, max = 20, n = 180): Scene => {
  const { w, p } = room()
  const d = drone(w, 9.5, 7.5, hp, max)
  return { w, focus: [d], before: (i) => void (i === 5 && spawnProjectile(w, p, 14, 14, 3)), n }
}

describe('a drone shot down', () => {
  const scene = rivet()
  const seen = run(scene)
  const [d] = scene.focus
  const c = crashOf(seen, d)
  const start = seen.starts.get(d.id)!
  const fs = fell(seen.frames[d.id])
  const at = (t: number): Frame => fs.find((f) => f.tick === start + t)!

  it('spirals off the way the rivet was going and ends up on its head', () => {
    expect(c.throw).toMatchObject({ source: 'blow', dirX: 1, dirY: 0 })
    expect(at(6).y).toBeLessThan(at(0).y) // kicked up
    expect(at(60).x).toBeGreaterThan(at(0).x + 16)
    expect(Math.cos(at(60).rot)).toBeLessThan(-0.95)
  })

  it('lies there, not moving a pixel, for two and a half seconds; fades; and is gone', () => {
    const lying = fs.filter((f) => f.tick > start + c.settle && f.tick < start + c.settle + CRASH.wreck)
    expect(lying.length).toBeGreaterThanOrEqual(60)
    expect(new Set(lying.map((f) => `${f.x},${f.y},${f.rot},${f.sx},${f.sy},${f.alpha}`)).size).toBe(1)
    expect(lying[0].alpha).toBe(1)
    expect(fs.at(-1)!.alpha).toBeLessThan(0.2)
    expect(fs.at(-1)!.tick).toBe(start + crashEnd(c) - 1)
  })

  it('takes its smoke, its shadow and its litter with it', () => {
    // Only the player is left on the floor.
    expect(Math.max(...seen.parts)).toBeGreaterThan(seen.parts.at(-1)!)
    expect(seen.parts.at(-1)).toBe(1)
  })
})

describe('every other way to lose a drone', () => {
  it('a plink that would only topple a mutant brings it down all the same', () => {
    const plink = (art = drones): Seen & { d: Entity } => {
      const scene = rivet(4, 100)
      return { ...run(scene, {}, art), d: scene.focus[0] }
    }
    const down = plink()
    expect(crashOf(down, down.d).throw.force).toBeLessThan(0.4)
    const walker = plink(fakeArt())
    expect(walker.bodies.has(walker.d.id)).toBe(true)
    expect(walker.bodies.get(walker.d.id)).toBeUndefined()
  })

  it('a burn: nobody pushed it, so it winds down on the spot', () => {
    const { w } = room()
    const d = drone(w, 12.5, 7.5, 2)
    const seen = run({ w, focus: [d], before: (i) => void (i === 5 && addStatus(w, d, 'burning', 300)), n: 120 })
    const end = crashOf(seen, d).poses.at(-1)!
    expect(end.x).toBeCloseTo(12.5, 1)
    expect(end.y).toBeCloseTo(7.5, 1)
  })

  it('five in one blast: five crashes on one tick, all outward, no two alike', () => {
    const { w, p } = room()
    const ring = [0, 1, 2, 3, 4].map((i) => drone(w, 15 + Math.cos(i * 1.2566), 7 + Math.sin(i * 1.2566), 5))
    const seen = run({ w, focus: ring, before: (i) => void (i === 5 && grenade(w, p, 15, 7, 2.5, 40)), n: 60 })
    const tracks = ring.map((d) => crashOf(seen, d))
    expect(new Set(ring.map((d) => seen.starts.get(d.id))).size).toBe(1)
    for (const c of tracks) {
      const end = c.poses.at(-1)!
      expect(Math.hypot(end.x - 15, end.y - 7)).toBeGreaterThan(1.2)
    }
    expect(new Set(tracks.map((c) => c.poses.at(-1)!.rot)).size).toBe(5)
  })

  it('a massacre keeps to the ghost cap and leaves nothing behind', () => {
    const { w, p } = room()
    const swarm = Array.from({ length: 30 }, (_, i) => drone(w, 12.5 + (i % 6) * 0.7, 5.5 + Math.floor(i / 6) * 0.7, 5))
    const seen = run({ w, focus: swarm, before: (i) => void (i === 5 && grenade(w, p, 14.5, 7, 8, 90)), n: 170 })
    expect(seen.bodies.size).toBeGreaterThan(20)
    expect(seen.most).toBeLessThanOrEqual(24)
    expect(seen.parts.at(-1)).toBe(1)
  })

  it('an old recording, whose death says nothing, still brings it down', () => {
    const scene = rivet()
    const c = crashOf(run(scene, { events: 'bare' }), scene.focus[0])
    expect(c.throw.source).toBe('projectile')
    expect(c.throw.dirX).toBeCloseTo(1)
  })

  it('a guest who never hears about it sees it drop where it was', () => {
    const scene = rivet(4, 100)
    const c = crashOf(run(scene, { events: 'none' }), scene.focus[0])
    expect(c.poses.at(-1)!.x).toBeCloseTo(9.5, 1)
  })
})

describe('what does not change', () => {
  it('the same mutant on legs is thrown, not crashed', () => {
    const scene = rivet()
    const b = run(scene, {}, fakeArt()).bodies.get(scene.focus[0].id)!
    expect(b.throw.source).toBe('blow')
    expect(isCrash(b)).toBe(false)
  })

  it('with the tumble switched off a drone topples like everybody else', () => {
    const scene = rivet()
    const seen = run(scene, { tumble: false })
    expect(seen.bodies.has(scene.focus[0].id)).toBe(true)
    expect(seen.bodies.get(scene.focus[0].id)).toBeUndefined()
  })

  it('a pack that draws the drone dying keeps its own fall: it flies the spiral and does not spin', () => {
    const scene = rivet()
    const seen = run(scene, {}, hovering({ death: 4 }))
    const fs = fell(seen.frames[scene.focus[0].id])
    expect(new Set(fs.map((f) => f.rot))).toEqual(new Set([0]))
    expect(new Set(fs.map((f) => f.x)).size).toBeGreaterThan(10)
    expect(fs.at(-1)!.tex).toContain('death.3')
  })
})

describe('interruptions', () => {
  it('the squad takes the stairs mid-spiral: nothing follows them down', () => {
    const scene = rivet(10, 20, 40)
    const seen = run({ ...scene, before: (i) => (i === 20 ? void scene.w.floor++ : scene.before(i)) })
    expect(crashOf(seen, scene.focus[0])).toBeDefined()
    expect(seen.parts.at(-1)).toBe(1)
  })

  it('same tick, same drone: every frame, one frame in three, one in six, or a hitstop in the middle', () => {
    const look = (opts: TraceOpts): Map<number, string> => {
      const scene = rivet()
      return new Map(fell(run(scene, opts).frames[scene.focus[0].id]).map((f) => [f.tick, JSON.stringify({ ...f, tex: '' })]))
    }
    const every = look({})
    const hit = [...every.keys()][0]
    for (const opts of [{ stride: 3 }, { stride: 6 }, { frozen: (t: number) => t >= hit - 1 && t < hit + 4 }]) {
      const some = look(opts)
      expect(some.size).toBeGreaterThan(15)
      for (const [tick, f] of some) expect(f, `tick ${tick}`).toBe(every.get(tick))
    }
  })
})
