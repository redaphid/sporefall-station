// They built the station to hold a vacuum out and a crew in, and it does both
// without any interest in which side of the wall you hit. The dead used to be the
// only ones it bruised.
import type { Graphics, Sprite } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import { coopRig, type CoopRigOptions } from '../app/earshotTestkit'
import { wireEvents, type HitNews } from '../net/protocol/messages'
import { hostKnows } from '../app/hostKnows'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { serializeWorld } from '../game/serialize'
import { applyDamage } from '../game/systems/combat'
import { attackPattern, phaseAt } from '../game/systems/attackPhases'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type SimEvent } from '../game/types'
import { addEntity, type World } from '../game/world'
import { aimScene, brawlScene, fakeArt, fakeWeapons, tank, teleport, trace, type Scene } from './animTestkit'
import { hurtStart } from './animState'
import { ARCHETYPE_SCALE, CHAR_PX, TILE_PX } from './art'
import { charFootPx } from './anim'
import { composeMotion, type MotionInput } from './motion'
import { SLAM, type IsSolid } from './displayBody'
import { EntityViews } from './sprites'
import { foresee, isBehind, isHard, observeWallHit, shovesIn, WALL_HIT, wallHitAmp, wallHitBlocks, wallHitPose, wallsAt, type WallHit, type WallMemory } from './wallHit'

// The floor inside is x 1..18, y 1..8: the west face at 1, the east at 19.
const room = (): World => worldFromRows(walledRoom(20, 10), { seed: 5 })
const solidIn = (w: World): IsSolid => (x, y) => w.level.solid[y * w.level.w + x] === 1

/** The four walls, each with the way into it and the spot `gap` tiles short. */
const WALLS = [
  { name: 'west', dx: -1, dy: 0, at: (r: number) => ({ x: 1 + r, y: 4.5 }) },
  { name: 'east', dx: 1, dy: 0, at: (r: number) => ({ x: 19 - r, y: 4.5 }) },
  { name: 'north', dx: 0, dy: -1, at: (r: number) => ({ x: 9.5, y: 1 + r }) },
  { name: 'south', dx: 0, dy: 1, at: (r: number) => ({ x: 9.5, y: 9 - r }) },
] as const
type Wall = (typeof WALLS)[number]

/** Stand `e` `gap` tiles short of the wall, and hit it from the other side. */
const stand = (e: Entity, wall: Wall, gap: number): void => {
  const p = wall.at(e.radius + gap)
  teleport(e, p.x, p.y)
}
const hit = (w: World, e: Entity, wall: Wall, knock: number): void => {
  e.health!.iframes = 0
  applyDamage(w, e, 1, e.pos.x - wall.dx, e.pos.y - wall.dy, knock, -1)
}
/** A creature with no plans. */
const dummy = (w: World, kind = 'mutant'): Entity => {
  const e = spawnNpc(w, kind, 9.5, 4.5)
  e.health!.hp = e.health!.max = 1e6
  e.speed = 0
  return e
}
const watch = (w: World, e: Entity, was: WallMemory | undefined, committed = false): WallMemory =>
  observeWallHit(was, e, w.tick, solidIn(w), committed, hurtStart(e.status?.hitFlashUntil))
/** Run on `n` ticks, looking every `stride`; every hit that was seen. */
const follow = (w: World, e: Entity, n: number, stride = 1, mem = watch(w, e, undefined), each?: (i: number) => void): WallHit[] => {
  const seen: WallHit[] = []
  for (let i = 0; i < n; i++) {
    each?.(i)
    runTicks(w, new Map(), 1)
    if ((i + 1) % stride) continue
    mem = watch(w, e, mem)
    if (mem.hit && !seen.some((h) => h.at === mem.hit!.at)) seen.push(mem.hit)
  }
  return seen
}

interface Views {
  views: Map<number, { sprite: Sprite; thud?: Graphics; met?: { drawn: { half: number; tall: number } } }>
  root: { children: unknown[] }
}
const inside = (v: EntityViews): Views => v as unknown as Views
const thudOf = (v: EntityViews, e: Entity): Graphics | undefined => inside(v).views.get(e.id)?.thud

describe('a body thrown at a wall is seen to hit it', () => {
  it('on every wall, facing out of it, on the tick it gets there', () => {
    for (const wall of WALLS)
      for (const kind of ['mutant', 'brute', 'player']) {
        const w = room()
        const e = kind === 'player' ? tank(w, 9.5, 4.5) : dummy(w, kind)
        stand(e, wall, 0.5)
        const mem = watch(w, e, undefined)
        hit(w, e, wall, 12)
        const from = w.tick
        const seen = follow(w, e, 20, 1, mem)
        expect(seen, `${kind}, ${wall.name}`).toHaveLength(1)
        // 0.4 of a tile, then 0.24: over the half on the second step, and drawn
        // getting there on the way through it.
        expect(seen[0]).toMatchObject({ nx: -wall.dx + 0, ny: -wall.dy + 0, at: from + 3 })
        expect(seen[0].speed).toBeCloseTo(0.24, 6)
      }
  })

  it('harder the closer it was and the bigger the blow, and never past full', () => {
    const speedAt = (gap: number, knock: number): number => {
      const w = room()
      const e = dummy(w)
      stand(e, WALLS[0], gap)
      const mem = watch(w, e, undefined)
      hit(w, e, WALLS[0], knock)
      return follow(w, e, 20, 1, mem)[0]?.speed ?? 0
    }
    expect(speedAt(0.1, 12)).toBeGreaterThan(speedAt(0.5, 12))
    expect(speedAt(0.5, 12)).toBeGreaterThan(speedAt(0.7, 12))
    expect(speedAt(0.1, 16)).toBeGreaterThan(speedAt(0.1, 12))
    const amp = (speed: number): number => wallHitAmp({ at: 0, nx: 1, ny: 0, speed, x: 0, y: 0 })
    expect(amp(1e6)).toBe(WALL_HIT.squash[1])
    expect(amp(WALL_HIT.minSpeed)).toBe(WALL_HIT.squash[0])
  })

  it('not from too far off, and not from a blow too small to throw anyone', () => {
    for (const [gap, knock] of [[1.2, 12], [0.3, 2], [0.2, 0], [0.09, 3]]) {
      const w = room()
      const e = dummy(w)
      stand(e, WALLS[1], gap)
      const mem = watch(w, e, undefined)
      hit(w, e, WALLS[1], knock)
      expect(follow(w, e, 30, 1, mem), `${gap} tiles, ${knock}`).toEqual([])
    }
  })

  it('at any frame rate: a phone that draws every third tick sees the same wall', () => {
    for (const stride of [2, 3, 5])
      for (let late = 0; late < stride; late++) {
        const w = room()
        const e = dummy(w)
        stand(e, WALLS[0], 0.4)
        const mem = watch(w, e, undefined)
        runTicks(w, new Map(), late)
        hit(w, e, WALLS[0], 12)
        const seen = follow(w, e, 30, stride, mem)
        expect(seen, `every ${stride}, ${late} late`).toHaveLength(1)
        expect(seen[0]).toMatchObject({ nx: 1, ny: 0 })
      }
  })

  it('and twice in one tick is once', () => {
    const w = room()
    const e = dummy(w)
    stand(e, WALLS[0], 0.3)
    let mem = watch(w, e, undefined)
    hit(w, e, WALLS[0], 12)
    runTicks(w, new Map(), 1)
    mem = watch(w, e, mem)
    expect(mem.hit).toBeDefined()
    expect(watch(w, e, mem)).toBe(mem)
  })

  it('a shut door will do as well; an open one lets you through', () => {
    const w = room()
    const e = dummy(w)
    teleport(e, 9.5, 4.5)
    const door = (tx: number, ty: number): boolean => tx === 10 && ty === 4
    expect(wallsAt(door, 10 - e.radius - 0.01, 4.5, e.radius)).toBe(2)
    expect(wallsAt(() => false, 10 - e.radius - 0.01, 4.5, e.radius)).toBe(0)
    // In the corner it is against both, and a corner clipped by the shoulder is neither.
    expect(wallsAt(solidIn(w), 1 + e.radius, 1 + e.radius, e.radius)).toBe(1 | 4)
    expect(wallsAt(door, 10 - e.radius - 0.01, 5.2, e.radius)).toBe(0)
  })

  it('in a corner, it is the wall it hit harder', () => {
    const w = room()
    const e = dummy(w)
    teleport(e, 1 + e.radius + 0.1, 1 + e.radius + 0.1)
    const mem = watch(w, e, undefined)
    e.health!.iframes = 0
    applyDamage(w, e, 1, e.pos.x + 2, e.pos.y + 1, 14, -1)
    const seen = follow(w, e, 20, 1, mem)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ nx: 1, ny: 0 })
  })
})

describe('and nothing else is', () => {
  it('walking into a wall, running along it, or leaning on it', () => {
    const w = room()
    const p = tank(w, 3, 4.5)
    let mem = watch(w, p, undefined)
    for (const [moveX, moveY, n] of [[-1, 0, 60], [-0.7, 0.7, 60], [0, 1, 60], [1, 0, 200]] as const)
      for (let i = 0; i < n; i++) {
        runTicks(w, new Map([[0, { moveX, moveY }]]), 1)
        expect((mem = watch(w, p, mem)).hit).toBeUndefined()
      }
    expect(mem.against).toBe(2 | 8)
  })

  it('a roll into one: that was on purpose', () => {
    const w = room()
    const p = tank(w, 4, 4.5)
    let mem = watch(w, p, undefined)
    let rolled = false
    for (let i = 0; i < 40; i++) {
      runTicks(w, new Map([[0, { moveX: -1, roll: i === 2 }]]), 1)
      rolled ||= p.playerCtl!.roll !== undefined && w.tick < p.playerCtl!.roll.untilTick
      expect((mem = watch(w, p, mem)).hit).toBeUndefined()
    }
    expect(rolled).toBe(true)
    expect(mem.against & 1).toBe(1)
    // Struck, and rolled with it.
    teleport(p, 1 + p.radius + 0.3, 4.5)
    mem = watch(w, p, undefined)
    hit(w, p, WALLS[0], 12)
    runTicks(w, new Map([[0, { moveY: 1, roll: true }]]), 1)
    expect(p.playerCtl!.roll).toBeDefined()
    expect(p.vel.x).toBeLessThan(-5)
    expect(follow(w, p, 5, 1, watch(w, p, mem))).toEqual([])
  })

  it('a body that was already against it when the blow came', () => {
    const w = room()
    const e = dummy(w)
    stand(e, WALLS[3], 0.0001)
    const mem = watch(w, e, undefined)
    hit(w, e, WALLS[3], 16)
    expect(follow(w, e, 20, 1, mem)).toEqual([])
  })

  it('a body shot over and over against it hits it once, not with every shot', () => {
    const w = room()
    const e = dummy(w)
    stand(e, WALLS[1], 0.3)
    const seen = follow(w, e, 60, 1, watch(w, e, undefined), (i) => i % 4 === 0 && hit(w, e, WALLS[1], 6))
    expect(seen).toHaveLength(1)
  })

  it('a body on the stairs, first seen, rewound, or out of sight a while', () => {
    const w = room()
    const e = dummy(w)
    const mem = watch(w, e, undefined)
    stand(e, WALLS[0], 0.0001) // here from the middle of the room, and on no blow
    expect(follow(w, e, 5, 1, mem)).toEqual([])
    e.vel.x = -12
    expect(observeWallHit(undefined, e, 50, solidIn(w), false, 49).hit).toBeUndefined()
    const now: WallMemory = { tick: 50, x: 5, y: 5, against: 0, hit: { at: 50, nx: 1, ny: 0, speed: 0.3, x: 1, y: 1 } }
    expect(observeWallHit(now, e, 40, solidIn(w), false, 39).hit).toBeUndefined()
    expect(observeWallHit({ ...now, hit: undefined }, e, 80, solidIn(w), false, 79).hit).toBeUndefined()
  })
})

describe('a warning always wins', () => {
  it('a body winding up a blow does not slam, and one that starts to stops slamming', () => {
    const w = room()
    const e = dummy(w)
    stand(e, WALLS[0], 0.3)
    const mem = watch(w, e, undefined, true)
    hit(w, e, WALLS[0], 12)
    runTicks(w, new Map(), 1)
    expect(watch(w, e, mem, true).hit).toBeUndefined()
    const now: WallMemory = { tick: w.tick - 1, x: e.pos.x, y: e.pos.y, against: 1, hit: { at: w.tick - 2, nx: 1, ny: 0, speed: 0.4, x: e.pos.x, y: e.pos.y } }
    const cut = watch(w, e, now, true).hit!
    expect(cut.cutAt).toBe(w.tick)
    expect(wallHitPose(cut, w.tick + WALL_HIT.cut)).toBeUndefined()
    expect(wallHitBlocks(cut, w.tick, 1, { half: 11, tall: 48 })).toEqual([])
    // Whatever the tracker says, the wind-up's own pose is never touched.
    const m: MotionInput = { state: 'windup', start: 0, end: 20, tick: 4, t: 4.5, id: 3, facing: 0, vx: 0, moving: false }
    expect(composeMotion({ ...m, wall: now.hit, half: 11 })).toEqual(composeMotion(m))
  })

  it('a real wind-up, on screen: the same frames with the feature as without', () => {
    const run = (wallHits: boolean) => {
      const w = room()
      tank(w, 14.5, 4.5)
      const b = spawnNpc(w, 'brute', 9.5, 4.5)
      b.health!.hp = b.health!.max = 1e6
      stand(b, WALLS[0], 0.3)
      let [wound, thuds] = [0, 0]
      const scene: Scene = {
        w,
        focus: [b],
        n: 20,
        before: (i) => {
          if (i === 1) b.ai!.attack = phaseAt(attackPattern(b)!, 'windup', w.tick)
          if (i === 2) b.vel.x = -12
          if (b.ai!.attack?.phase === 'windup') wound++
        },
      }
      const film = trace(scene, fakeArt({ brute: {} }), { wallHits, inspect: (v) => thudOf(v, b) && thuds++ })[b.id]
      expect(wound).toBeGreaterThan(8)
      expect(thuds).toBe(0)
      return film
    }
    expect(run(true)).toEqual(run(false))
  })
})

describe('what it looks like', () => {
  const at = (over: Partial<WallHit> = {}): WallHit => ({ at: 100, nx: 1, ny: 0, speed: 0.4, x: 1.35, y: 4.5, ...over })
  const idle = (t: number, over: Partial<MotionInput> = {}): MotionInput => ({
    state: 'idle', start: 0, tick: Math.floor(t), t, id: 3, facing: 0, vx: 0, moving: false, drawn: true, ...over,
  })
  const END = 100 + WALL_HIT.hold + WALL_HIT.spring

  it('nothing before, nothing after, and no jump on the way out', () => {
    for (const t of [0, 99.99, END, END + 0.01, 1e9]) expect(wallHitPose(at(), t)).toBeUndefined()
    const last = wallHitPose(at(), END - 0.01)!
    expect(Math.abs(last.q)).toBeLessThan(0.002)
    expect(last.off).toBeLessThan(0.002)
    let was = wallHitPose(at(), 100)!
    for (let t = 100; t < END; t += 0.05) {
      const p = wallHitPose(at(), t)!
      expect(Math.abs(p.q - was.q)).toBeLessThan(0.08)
      expect(p.off).toBeGreaterThanOrEqual(0)
      was = p
    }
  })

  it('pressed flat, the edge on the wall stays on the wall', () => {
    for (const nx of [1, -1])
      for (const half of [11, 45])
        for (let t = 100; t < 100 + WALL_HIT.hold; t += 0.25) {
          const p = composeMotion(idle(t, { wall: at({ nx }), half }))
          expect(p.sx).toBeLessThan(0.8)
          expect(p.sy).toBeGreaterThan(1)
          expect(p.dx - nx * half * p.sx).toBeCloseTo(-nx * half, 9)
          expect(p.rot).toBe(0)
        }
  })

  it('then it comes off it: head away from a side wall, a step away from the others', () => {
    const peak = (h: Partial<WallHit>) => {
      let rot = 0
      let dy = 0
      for (let t = 100; t < END; t += 0.25) {
        const p = composeMotion(idle(t, { wall: at(h), half: 11 }))
        if (Math.abs(p.rot) > Math.abs(rot)) rot = p.rot
        if (Math.abs(p.dy) > Math.abs(dy)) dy = p.dy
      }
      return { rot, dy }
    }
    expect(peak({ nx: 1 }).rot).toBeGreaterThan(0.1)
    expect(peak({ nx: -1 }).rot).toBeLessThan(-0.1)
    expect(peak({ nx: 1 }).dy).toBe(0)
    expect(peak({ nx: 0, ny: 1 }).dy).toBeGreaterThan(1)
    expect(peak({ nx: 0, ny: -1 }).dy).toBeLessThan(-1)
    expect(peak({ nx: 0, ny: 1 }).rot).toBe(0)
    expect(peak({ nx: 1, speed: 0.1 }).rot).toBeLessThan(peak({ nx: 1 }).rot / 2)
  })

  it('a body that is dead, or rolling, has a pose of its own', () => {
    for (const state of ['death', 'roll'] as const) {
      const m = idle(101, { state, start: 98 })
      expect(composeMotion({ ...m, wall: at(), half: 11 })).toEqual(composeMotion(m))
    }
  })

  it('a burst for the hard ones only, on the wall, and gone in eight ticks', () => {
    const drawn = { half: 12, tall: 48 }
    expect(isHard(at({ speed: WALL_HIT.hardSpeed }))).toBe(true)
    expect(wallHitBlocks(at({ speed: 0.19 }), 100, 7, drawn)).toEqual([])
    for (const n of [{ nx: 1, ny: 0 }, { nx: -1, ny: 0 }, { nx: 0, ny: 1 }, { nx: 0, ny: -1 }]) {
      const h = at(n)
      expect(wallHitBlocks(h, 99, 7, drawn)).toEqual([])
      for (let t = 100; t < 100 + SLAM.dustTicks; t++) {
        const blocks = wallHitBlocks(h, t, 7, drawn)
        expect(blocks.length).toBeGreaterThan(0)
        expect(wallHitBlocks(h, t, 7, drawn)).toEqual(blocks)
        for (const b of blocks) {
          expect(Number.isInteger(b.x) && Number.isInteger(b.y)).toBe(true)
          expect(Math.abs(b.x - h.x * TILE_PX)).toBeLessThan(TILE_PX * 1.5)
          expect(Math.abs(b.y - charFootPx(h.y, TILE_PX))).toBeLessThan(TILE_PX * 2.2)
        }
      }
      expect(wallHitBlocks(h, 100 + SLAM.dustTicks, 7, drawn)).toEqual([])
    }
  })

  it('what comes off a wall behind it comes from behind it, and none of it off the floor', () => {
    const h = at({ nx: 0, ny: 1 })
    expect(isBehind(h)).toBe(true)
    expect(isBehind(at({ nx: 0, ny: -1 })) || isBehind(at())).toBe(false)
    const feet = charFootPx(h.y, TILE_PX)
    // By the tick the dust has thinned, all but the dust is above its middle.
    const dust = wallHitBlocks(h, 100 + SLAM.burstTicks, 7, { half: 12, tall: 48 }).length
    for (let t = 100; t < 100 + 3; t++) {
      const ring = wallHitBlocks(h, t, 7, { half: 12, tall: 48 }).slice(dust)
      expect(ring.length).toBeGreaterThan(8)
      for (const b of ring) {
        expect(b.y).toBeLessThanOrEqual(feet - 24 + 3)
        const out = Math.hypot((b.x + b.w / 2 - h.x * TILE_PX) / 12, (b.y + b.h / 2 - (feet - 24)) / 24)
        expect(out).toBeGreaterThan(0.95)
      }
    }
  })
})

describe('on screen', () => {
  const thrown = (wall: Wall, knock = 12, kind = 'mutant'): Scene & { e: Entity } => {
    const w = room()
    tank(w, 9.5, 7.5)
    const e = kind === 'player' ? w.entities[0] : dummy(w, kind)
    stand(e, wall, 0.3)
    return { w, e, focus: [e], n: 24, before: (i) => i === 3 && hit(w, e, wall, knock) }
  }

  it('it squashes, bursts, and is itself again, with nothing left behind', () => {
    for (const wall of WALLS)
      for (const kind of ['mutant', 'player']) {
        const s = thrown(wall, 12, kind)
        const bursts: number[] = []
        let left = -1
        const kids: number[] = []
        const film = trace(s, fakeArt({}, {}, {}, undefined, CHAR_PX), {
          wallHits: true,
          inspect: (v, tick) => {
            const { views, root } = inside(v)
            const { thud, sprite } = views.get(s.e.id)!
            if (thud) {
              bursts.push(tick)
              expect(thud.zIndex < sprite.zIndex, wall.name).toBe(wall.name === 'north')
            }
            kids.push(root.children.length)
            left = root.children.length
          },
        })[s.e.id]
        const met = film.findIndex((f) => (wall.dx ? Math.abs(f.sx) < f.sy * 0.9 : f.sy < Math.abs(f.sx) * 0.9))
        expect(met, `${kind}, ${wall.name}`).toBeGreaterThan(3)
        expect(bursts[0]).toBe(film[met].tick)
        expect(bursts).toHaveLength(SLAM.dustTicks)
        expect(film.at(-1)!.rot).toBe(0)
        expect(Math.abs(film.at(-1)!.sx)).toBeCloseTo(1, 1)
        expect(left).toBe(kids[0])
      }
  })

  it('nothing changes for anyone who is not thrown', () => {
    for (const scene of [aimScene, brawlScene])
      expect(trace(scene(), fakeArt({}, {}, {}, fakeWeapons()), { wallHits: true })).toEqual(trace(scene(), fakeArt({}, {}, {}, fakeWeapons()), { wallHits: false }))
  })

  it('the world never knows: the same bytes with somebody watching as without', () => {
    const run = (wallHits: boolean) => {
      const s = thrown(WALLS[2])
      trace(s, fakeArt(), { wallHits })
      return JSON.stringify(serializeWorld(s.w))
    }
    expect(run(true)).toBe(run(false))
  })

  it('a body killed against the wall takes its burst with it', () => {
    const s = thrown(WALLS[1])
    let end: Views | undefined
    let thud: Graphics | undefined
    const before = s.before
    s.before = (i) => {
      before(i)
      if (i === 7) s.e.dead = true
    }
    trace(s, fakeArt(), { wallHits: true, inspect: (v) => ((end = inside(v)), (thud ??= thudOf(v, s.e))) })
    expect(end!.views.has(s.e.id)).toBe(false)
    expect(thud).toBeDefined()
    expect(end!.root.children).not.toContain(thud)
    expect(thud!.destroyed).toBe(true)
  })

  it('a big body is measured as big as it is drawn', () => {
    const half = (kind: string): number => {
      let half = 0
      const s = thrown(WALLS[0], 12, kind)
      trace(s, fakeArt({}, {}, {}, undefined, CHAR_PX), { wallHits: true, inspect: (v) => (half ||= inside(v).views.get(s.e.id)!.met?.drawn.half ?? 0) })
      return half
    }
    expect(half('mutant')).toBeGreaterThan(5)
    expect(half('boss') / half('mutant')).toBeCloseTo(ARCHETYPE_SCALE.boss, 6)
  })

  it('the stairs are not a wall, though you arrive at one still flying', () => {
    const w = room()
    const p = tank(w, 9.5, 4.5)
    for (const floor of [1, 2]) {
      teleport(p, 9.5, 4.5)
      const views = new EntityViews(fakeArt(), { wallHits: true })
      views.setLevel(w.level as never)
      views.update(w.entities, 0.5, 10, 1, [])
      teleport(p, 1 + p.radius, 4.5)
      p.vel.x = -7
      views.update(w.entities, 0.5, 11, floor, [])
      expect(inside(views).views.get(p.id)!.met !== undefined, `floor ${floor}`).toBe(floor === 1)
    }
  })

  it('a door shut behind it is a wall', () => {
    const rows = walledRoom(20, 10).map((r, y) => `${r.slice(0, 10)}${y === 4 ? '.' : '#'}${r.slice(11)}`)
    const w = worldFromRows(rows, { seed: 5 })
    const door = addEntity(w, makeEntity('door', 'door', 10.5, 4.5, 0.5))
    door.door = { open: false, locked: false, lockLevel: 0 }
    const e = dummy(w)
    for (const open of [false, true]) {
      door.door!.open = open
      teleport(e, Math.floor(door.pos.x) - e.radius - 0.3, 4.5)
      const film = trace({ w, focus: [e], n: 14, before: (i) => i === 2 && hit(w, e, WALLS[1], 12) }, fakeArt(), { wallHits: true })[e.id]
      expect(film.some((f) => Math.abs(f.sx) < 0.85), open ? 'open' : 'shut').toBe(!open)
    }
  })
})

describe('both phones see it', () => {
  const screen = () => {
    const views = new EntityViews(fakeArt(), { wallHits: true })
    let level: unknown
    const hits = new Map<number, WallHit[]>()
    return {
      hits,
      draw: (v: RenderView): void => {
        if (v.level !== level) views.setLevel((level = v.level) as never)
        views.update(v.entities, 0.5, v.tick, v.floor, v.eventLog ?? [])
        for (const [id, view] of (views as unknown as { views: Map<number, { wall?: WallMemory }> }).views) {
          const h = view.wall?.hit
          const list = hits.get(id) ?? []
          if (h && !list.some((x) => x.at === h.at)) hits.set(id, [...list, h])
        }
      },
    }
  }
  /** One blow, dealt as the sim deals them: inside a tick, once the walking is done. */
  const play = async (who: 'mutant' | 'host' | 'guest', wall: Wall, { gap = 0.35, knock = 12, when = 80, walk = 0, lag, olderHost }: { gap?: number; knock?: number; when?: number; walk?: number; lag?: (i: number) => number; olderHost?: boolean } = {}, opts: CoopRigOptions = {}) => {
    let mutant!: Entity
    const rig = await coopRig({
      makeWorld: () => {
        const w = room()
        mutant = dummy(w)
        mutant.ai!.thinkAt = Infinity
        return w
      },
      guestInput: () => ({ sample: () => ({ ...emptyInput(), moveX: walk * wall.dx, moveY: walk * wall.dy }) }),
      ...opts,
    })
    const { world } = rig.hostSession
    const players = world.entities.filter((e) => e.playerCtl)
    players.forEach((p, i) => {
      p.health!.hp = p.health!.max = 1e6
      teleport(p, 8.5 + i * 2, 6.5)
    })
    const e = who === 'mutant' ? mutant : players[who === 'host' ? 0 : 1]
    stand(e, wall, gap)
    const [host, guest] = [screen(), screen()]
    rig.host.readers.push(host.draw)
    rig.guest.readers.push(guest.draw)
    const inside = rig.hostSession as unknown as { expireGhosts(): void; broadcastJson(type: number, body: unknown, ...rest: unknown[]): void }
    const expire = inside.expireGhosts.bind(rig.hostSession)
    // One from before there was anything to say of a throw.
    const says = inside.broadcastJson.bind(rig.hostSession)
    if (olderHost)
      inside.broadcastJson = (type, body, ...rest) => {
        const { events } = body as { events?: HitNews[] }
        says(type, events ? { ...(body as object), events: events.map((ev) => ({ ...ev, shove: undefined })) } : body, ...rest)
      }
    let due = false
    inside.expireGhosts = () => {
      world.tick-- // still the tick just run
      if (due) hit(world, e, wall, knock)
      world.tick++
      due = false
      expire()
    }
    await rig.play({ frames: when + 80, lag, before: (i) => (due ||= i === when) })
    const there = rig.guestSession.renderView().entities.find((g) => g.id === e.id)
    return { host: host.hits.get(e.id) ?? [], guest: guest.hits.get(e.id) ?? [], apart: Math.hypot((there?.pos.x ?? Infinity) - e.pos.x, (there?.pos.y ?? Infinity) - e.pos.y) }
  }

  it('the creature, the friend, and yourself, against every wall, however near', async () => {
    for (const who of ['mutant', 'host', 'guest'] as const)
      for (const wall of WALLS)
        for (const [gap, when] of [[0.1, 80], [0.35, 82], [0.6, 84]]) {
          const { host, guest } = await play(who, wall, { gap, when })
          const what = `${who}, ${wall.name}, ${gap}`
          expect(host, `host: ${what}`).toHaveLength(1)
          expect(guest, `guest: ${what}`).toHaveLength(1)
          expect([guest[0].nx, guest[0].ny], what).toEqual([host[0].nx, host[0].ny])
          expect(guest[0].speed, what).toBeCloseTo(host[0].speed, 1)
        }
  })

  it('and neither sees one that was not', async () => {
    for (const how of [{ gap: 1.4 }, { gap: 0.35, knock: 4 }, { gap: 0.02, knock: 3 }, { gap: 0.9, knock: 7 }]) {
      const { host, guest } = await play('mutant', WALLS[0], how)
      expect(host, JSON.stringify(how)).toEqual([])
      expect(guest, JSON.stringify(how)).toEqual([])
    }
  })

  it('a friend running at the wall is not thrown at it, struck or not', async () => {
    for (const knock of [0, 2, 3]) expect((await play('guest', WALLS[1], { gap: 1, knock, walk: 1, when: 4 })).guest, `${knock}`).toEqual([])
  })

  it('it is there when it is seen there, and if it never is, that is that', () => {
    const w = room()
    const e = dummy(w)
    const shove = { tick: 10, x: 1 + e.radius + 0.5, y: 4.5, dx: -0.4, dy: 0 }
    const see = (mem: WallMemory | undefined, tick: number, gap: number, told?: typeof shove): WallMemory => {
      teleport(e, 1 + e.radius + gap, 4.5)
      return observeWallHit(mem, e, tick, solidIn(w), false, 9, told)
    }
    let mem = see(see(undefined, 9, 0.5), 10, 0.5, shove)
    expect(mem.hit).toBeUndefined()
    expect((mem = see(mem, 11, 0.13)).hit).toBeUndefined()
    expect(see(mem, 12, 0.11).hit).toMatchObject({ at: 13, nx: 1, ny: 0, speed: 0.24 })
    for (let t = 12; t < 30; t++) mem = see(mem, t, 0.4)
    expect(see(mem, 30, 0.01).hit).toBeUndefined()
  })

  it('along a wall it leans on, a body is thrown along it and not through it', () => {
    const w = room()
    const e = dummy(w)
    const x = 1 + e.radius + 0.01
    expect(foresee(solidIn(w), { tick: 1, x, y: 4.5, dx: -0.4, dy: -0.4 }, e.radius)).toBeUndefined()
    expect(foresee(solidIn(w), { tick: 1, x, y: 1.6, dx: -0.4, dy: -0.4 }, e.radius)).toMatchObject({ nx: 0, ny: 1, speed: 0.4 })
  })

  it('the host tells of a throw, not of a shove, and never of the dead', () => {
    const w = room()
    const e = dummy(w)
    const told = (knock: number): unknown => {
      e.vel = { x: 0, y: 0 }
      hit(w, e, WALLS[0], knock)
      return hostKnows(w).shoveOf(e.id)
    }
    expect(told(3)).toBeUndefined()
    expect(told(4)).toEqual({ x: -4, y: 0 })
    e.dead = true
    expect(hostKnows(w).shoveOf(e.id)).toBeUndefined()
    expect(hostKnows(w).shoveOf(999)).toBeUndefined()
  })

  it('late news is still news, and stale news is not', async () => {
    for (const held of [4, 10]) {
      const { host, guest } = await play('mutant', WALLS[1], { lag: (i) => (i >= 78 && i < 80 + held ? 80 + held - i : 0) })
      expect(host).toHaveLength(1)
      expect(guest, `${held} frames late`).toHaveLength(1)
    }
  })

  it('with a host from yesterday the friend plays on, and sees a body stop at a wall as they did', async () => {
    for (const who of ['mutant', 'guest'] as const) {
      const { host, guest, apart } = await play(who, WALLS[0], { olderHost: true })
      expect(host).toHaveLength(1)
      expect(guest).toEqual([])
      expect(apart).toBeLessThan(0.05)
    }
  })

  it('and a friend from yesterday hears all they ever did: the one new word is at the end', () => {
    const blow: SimEvent = { type: 'hit', x: 3.5, y: 4.5, targetId: 3, amount: 22 }
    const [now, then] = [() => ({ x: -12, y: 0 }), undefined].map((shoveOf) => JSON.stringify(wireEvents([blow], { isBlow: () => true, shoveOf })[0]))
    expect(now).toBe(`${then.slice(0, -1)},"shove":[-12,0]}`)
  })

  it('nonsense is nothing', () => {
    const log = (events: unknown[]) => [{ tick: 9, events: events as SimEvent[] }]
    const at = { type: 'hit', x: 3, y: 4, targetId: 5, amount: 1, blow: true }
    expect(shovesIn(log([at, { ...at, shove: null }, { ...at, shove: 'west' }, { ...at, shove: [NaN, 1] }, { ...at, shove: [] }, { ...at, shove: [1, '2'] }]), 8, 9).size).toBe(0)
    expect(shovesIn(log([{ ...at, shove: [30, 0] }]), 8, 9).get(5)).toEqual({ tick: 9, x: 3, y: 4, dx: 1, dy: 0 })
    for (const [after, upTo] of [[9, 12], [2, 8]]) expect(shovesIn(log([{ ...at, shove: [30, 0] }]), after, upTo).size).toBe(0)
    const w = room()
    for (const v of [1e300, -1e300]) expect(foresee(solidIn(w), { tick: 1, x: 9, y: 4, dx: v, dy: v }, 0.35)?.speed ?? 0).toBeLessThanOrEqual(1)
    expect(foresee(() => false, { tick: 1, x: 9, y: 4, dx: 1e300, dy: 1 }, 0.35)).toBeUndefined()
  })

  it('what it works out is what the sim does: the same wall, as hard, from anywhere', () => {
    let [met, missed] = [0, 0]
    for (let i = 0; i < 400; i++) {
      const w = room()
      const e = dummy(w)
      const roll = (n: number): number => ((Math.imul(i * 7 + n, 2654435761) >>> 0) % 1000) / 1000
      const [x, y] = [1 + e.radius + 0.06 + roll(1) * 1.2, 1 + e.radius + 0.06 + roll(2) * 1.2]
      const turn = roll(3) * Math.PI * 2
      const v = 4 + roll(4) * 12
      teleport(e, x, y)
      const mem = watch(w, e, undefined)
      e.vel = { x: Math.cos(turn) * v, y: Math.sin(turn) * v }
      const due = foresee(solidIn(w), { tick: 0, x, y, dx: e.vel.x / 30, dy: e.vel.y / 30 }, e.radius)
      const seen = follow(w, e, 14, 1, mem)
      if (!seen.length !== !due) missed++
      if (!seen.length || !due) continue
      met++
      if (seen[0].nx !== due.nx || Math.abs(seen[0].speed - due.speed) > 1e-6) missed++
    }
    expect(met).toBeGreaterThan(100)
    expect(missed).toBeLessThan(met * 0.05) // in a corner, or by the last hair of a throw
  })
})
