// Where your boots are drawn is where you are. Line them up with a side door and you
// walk through it; stand against a wall and they stop at the wall.
//
// The night crew used to say the deck was haunted: you would see yourself in the
// doorway and feel the wall. It was only ever half a tile.

import { Texture, type Container, type Sprite } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { isSolidTile, type Level } from '../game/levelgen/level'
import { spawnPlayer } from '../game/player'
import { populateWorld, spawnNpc } from '../game/populate'
import { mulberry32 } from '../game/rng'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { shownActivity } from '../game/systems/activities'
import { applyStatus } from '../game/systems/statusFx'
import { setupFloor } from '../game/systems/missions'
import { circleFits, moveAndCollide } from '../game/systems/movement'
import { arm, runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { SIM_DT } from '../game/types'
import { createWorld } from '../game/world'
import { activityFx, CARD_BEAT } from './activityFxModel'
import { beltY, charFootPx } from './anim'
import { TILE_PX, type ArtRegistry } from './art'
import { BulletLayer } from './bullets'
import { sustainedSpecs } from './distortion'
import { EffectsLayer } from './effects'
import { GroupFxLayer } from './groupFx'
import { createMinds, type Minds } from './minds'
import { TellsLayer } from './tellsLayer'
import { VerbMarkerLayer } from './verbMarkerLayer'

const R = 0.35
/** Where the soles of somebody at `y` are drawn, in tiles. */
const soles = (y: number): number => charFootPx(y, TILE_PX) / TILE_PX
/** Where somebody stands whose soles are drawn at `y`. */
const standing = (y: number): number => y - soles(0)
const floors = Array.from({ length: 16 }, (_, i) => createWorld(100 + i, 1 + (i % 8)))
const walls = (l: Level) => (x: number, y: number): boolean => isSolidTile(l, x, y)

/** Every tile with wall above and below it and floor to either side. */
const sideDoors = (l: Level): { x: number; y: number }[] => {
  const s = walls(l)
  const out: { x: number; y: number }[] = []
  for (let y = 1; y < l.h - 1; y++)
    for (let x = 2; x < l.w - 2; x++)
      if (!s(x, y) && s(x, y - 1) && s(x, y + 1) && !s(x - 1, y) && !s(x + 1, y) && !(s(x - 1, y - 1) && s(x + 1, y - 1))) out.push({ x, y })
  return out
}

describe('boots are drawn where the body is', () => {
  it('on the floor, never on a wall, wherever anybody can stand', () => {
    let stood = 0
    for (const { level: l, seed } of floors) {
      const s = walls(l)
      const r = mulberry32(seed)
      for (let i = 0; i < 4000; i++) {
        const [tx, ty] = [1 + Math.floor(r.next() * (l.w - 2)), 1 + Math.floor(r.next() * (l.h - 2))]
        // Anywhere on the tile, and pressed against each side of it in turn.
        for (const [x, y] of [[r.next(), r.next()], [r.next(), 1 - R], [r.next(), R], [R, r.next()], [1 - R, r.next()]]) {
          if (!circleFits(tx + x, ty + y, R, s)) continue
          stood++
          expect(s(Math.floor(tx + x), Math.floor(soles(ty + y))), `floor ${seed}: ${tx + x}, ${ty + y}`).toBe(false)
        }
      }
    }
    expect(stood).toBeGreaterThan(100_000)
  })

  it('line them up with a side door by eye, hold one key, and you are through, on every floor', () => {
    let tries = 0
    for (const { level: l, seed } of floors) {
      const s = walls(l)
      for (const d of sideDoors(l)) for (const way of [-1, 1]) for (const eye of [-0.2, -0.1, 0, 0.1, 0.2]) {
        const me = { pos: { x: d.x + 0.5 - way * 1.1, y: standing(d.y + 0.5 + eye) }, radius: R } as Entity
        if (!circleFits(me.pos.x, me.pos.y, R, s)) continue
        tries++
        for (let t = 0; t < 30 && (me.pos.x - d.x - 0.5) * way < 0; t++) moveAndCollide(me, way * 4.5 * SIM_DT, 0, s)
        expect((me.pos.x - d.x - 0.5) * way, `floor ${seed}: the door at ${d.x}, ${d.y}, ${eye} out`).toBeGreaterThanOrEqual(0)
      }
    }
    expect(tries).toBeGreaterThan(3000)
  })

  it('in the running game too, saved and loaded: boots in the gap, stick to the right, out the other side', () => {
    const w = worldFromRows(['#########', '#...#...#', '#...#...#', '#.@.....#', '#...#...#', '#########'])
    const p = spawnPlayer(w, 0, 2.5, standing(3.5))
    const back = deserializeWorld(serializeWorld(w))
    runTicks(back, new Map([[0, { moveX: 1 }]]), 30)
    expect(back.byId.get(p.id)!.pos.x).toBeGreaterThan(5)
  })
})

/** An art pack of blanks: only where things are put matters here. */
const blanks = {
  effectFrames: () => [Texture.EMPTY],
  bulletCore: () => Texture.EMPTY,
  bulletGlow: () => Texture.EMPTY,
  themedBullet: () => undefined,
} as unknown as ArtRegistry

const HALF = TILE_PX / 2

describe('what leaves a body leaves it at the belt, and what lies on the floor lies there', () => {
  it.each([0, 90, 180, 270])('a round fired at %i degrees is drawn half a tile over the boots of whoever fired it', (deg) => {
    const w = worldFromRows(walledRoom(20, 20))
    const p = spawnPlayer(w, 0, 10, 10)
    arm(p, 'rivetDriver')
    const a = (deg * Math.PI) / 180
    const aim = { aimX: Math.cos(a), aimY: Math.sin(a) }
    runTicks(w, new Map([[0, { ...aim, attack: true }]]), 1)
    const shot = w.entities.find((e) => e.projectile)!
    const layer = new BulletLayer(blanks)
    layer.update(w.entities, 1, w.tick)
    const core = layer.root.children.flatMap((c) => c.children as Sprite[]).find((c) => Math.abs(c.x - shot.pos.x * TILE_PX) < 1)!
    // Level with the gun: the way it has flown is the only other difference.
    expect(core.y - (shot.pos.y - p.pos.y) * TILE_PX).toBeCloseTo(charFootPx(p.pos.y, TILE_PX) - HALF, 6)
  })

  it('a spark is on the body it came off; blood and a blast are on the floor under it', () => {
    const at = (key: 'hit' | 'pickup' | 'blood' | 'explosion'): number => {
      const layer = new EffectsLayer(blanks)
      layer.spawn(key, 5, 7, 0)
      return layer.root.children[0].y
    }
    for (const key of ['hit', 'pickup'] as const) expect(at(key), key).toBe(charFootPx(7, TILE_PX) - HALF)
    for (const key of ['blood', 'explosion'] as const) expect(at(key), key).toBe(7 * TILE_PX)
  })

  /** How far over the boots of somebody at y 6 a drawing's middle hangs, in tiles. */
  const overBoots = (c: Container): number => {
    const { y, height } = c.getLocalBounds().rectangle
    expect(height, 'nothing was drawn').toBeGreaterThan(0)
    return (charFootPx(6, TILE_PX) - y - height / 2) / TILE_PX
  }

  it('a mark over a head keeps its height over the boots', () => {
    const w = worldFromRows(walledRoom(12, 12))
    const e = spawnNpc(w, 'mutant', 6, 6)
    applyStatus(w, e, 'burning', 60)
    const minds = createMinds()
    minds.update({ tick: 1, floor: 1, events: [], entities: [e] })
    const layer = new VerbMarkerLayer()
    layer.update([e], 1, 1, minds)
    expect(overBoots(layer.root)).toBeCloseTo(1.65, 1)
  })

  it.each([
    ['a green cross over a hurt raider', { hurt: () => true, medic: () => false }, 1.45],
    ['the ring round a mender', { hurt: () => false, medic: () => true }, 0.15],
  ])('%s keeps its height over the boots', (_, minds, over) => {
    const w = worldFromRows(walledRoom(12, 12))
    const e = spawnNpc(w, 'mender', 6, 6)
    const layer = new GroupFxLayer()
    layer.update({ tick: 1, events: [], entities: [e] }, 0, minds as unknown as Minds)
    expect(overBoots(layer.root)).toBeCloseTo(over, 1)
  })

  it('that cross bobs, and in a steady picture it hangs where it bobs from', () => {
    const w = worldFromRows(walledRoom(12, 12))
    const e = spawnNpc(w, 'mender', 6, 6)
    const layer = new GroupFxLayer()
    const at = (elapsed: number, steady?: boolean): number => {
      layer.update({ tick: 1, events: [], entities: [e] }, elapsed, { hurt: () => true, medic: () => false } as unknown as Minds, steady)
      return overBoots(layer.root)
    }
    const [top, bottom] = [at((3 * Math.PI) / 12), at(Math.PI / 12)]
    expect((top - bottom) * TILE_PX).toBeCloseTo(4, 5)
    for (const t of [0, 0.1, 0.26, 7]) expect(at(t, true)).toBe(at(0))
  })

  it('and the lamp on a sapper charge blinks there to the end as slowly as it began', () => {
    const flips = (steady: boolean): number => {
      const layer = new GroupFxLayer()
      const minds = { hurt: () => false, medic: () => false } as unknown as Minds
      const plant = { type: 'sapperCharge', entityId: 9, doorId: 5, x: 10.5, y: 4.5, fuse: 48 } as const
      const lit = Array.from({ length: 48 }, (_, tick) => {
        layer.update({ tick, events: tick ? [] : [plant], entities: [] }, 0, minds, steady)
        return layer.last.charges[0].lit
      })
      return lit.filter((on, i) => i > 0 && on !== lit[i - 1]).length
    }
    expect(flips(true)).toBe(7)
    expect(flips(false)).toBeGreaterThan(14)
  })

  it('a howl goes out from the muzzle, not from the ground', () => {
    const w = worldFromRows(walledRoom(24, 12))
    spawnPlayer(w, 0, 20, 6)
    const layer = new TellsLayer()
    const hound = spawnNpc(w, 'mutant', 6, 6)
    const draw = layer as unknown as { drawPack(ui: unknown, byId: Map<number, Entity>, alpha: number): void }
    draw.drawPack({ howls: [{ id: hound.id, age: 6 }], glares: [] }, new Map([[hound.id, hound]]), 1)
    expect(overBoots(layer.root)).toBeCloseTo(0.5 + 10 / TILE_PX, 1)
  })

  it('the air a warped round bends is the air round the round', () => {
    const w = worldFromRows(walledRoom(20, 20))
    const p = spawnPlayer(w, 0, 10, 10)
    arm(p, 'rivetDriver')
    runTicks(w, new Map([[0, { aimX: 1, attack: true }]]), 1)
    const shot = w.entities.find((e) => e.projectile)!
    shot.projectile!.mods = [{ id: 'shock', stacks: 4 }]
    expect(sustainedSpecs([shot]).map((s) => s.y)).toEqual([beltY(shot.pos.y)])
  })

  it('a card leaves the hand at the belt and lands on the table', () => {
    const cards = (() => {
      for (let seed = 1; seed < 60; seed++) {
        const w = createWorld(seed, 1)
        populateWorld(w)
        setupFloor(w)
        for (let t = 0; t < 900; t += 60) {
          runTicks(w, new Map(), 60)
          const e = w.entities.find((x) => { const a = shownActivity(x); return a?.kind === 'cards' && a.playing })
          if (e) return e
        }
      }
      return undefined
    })()!
    expect(cards, 'nobody on sixty floors was playing cards').toBeDefined()
    const [fx, fy] = [Math.cos(cards.facing), Math.sin(cards.facing)]
    /** `t` ticks into this player's own beat. */
    const at = (t: number) => activityFx([cards], (((t - cards.id * 13) % CARD_BEAT) + CARD_BEAT) % CARD_BEAT)
    const hand = beltY(cards.pos.y) + fy * 0.35
    const table = cards.pos.y + fy * 0.95
    expect(at(0).fans[0].y).toBeCloseTo(hand, 9)
    expect(at(0).piles[0].y).toBeCloseTo(table, 9)
    expect(at(0).flips[0].y).toBeCloseTo(hand, 9)
    expect(at(16).flips[0].y).toBeCloseTo(table, 9)
    expect(at(8).flips[0]).toMatchObject({ x: expect.closeTo(cards.pos.x + fx * 0.65, 9), y: expect.closeTo((hand + table) / 2, 9) })
  })
})
