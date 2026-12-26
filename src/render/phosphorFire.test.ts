// The fire: the pure frames, and the layer that stands them on the floor. How it
// looks is judged by eye (the zoom sheet in the PR). What is pinned here is what a
// player reads off it: where it hurts, who is in it, how long it has left, and that
// it is not that other thing that comes out of the hatches.

import { Container, type Sprite } from 'pixi.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { coopRig } from '../app/earshotTestkit'
import { type Entity, makeEntity } from '../game/entity'
import { FIRE_FUEL, igniteCell } from '../game/systems/fire'
import { loadFixture, runTicks } from '../game/testkit'
import { depthKey } from './anim'
import { TILE_PX } from './art'
import type { ClipFrame, Half } from './cellClips'
import { FIRE_LOOK, FireLayer, fireClip, fireLevel, fireTexture, FLAME, flameFrame, fuelLeft } from './phosphorFire'
import { CLOUD, cloudFrame } from './sporeCloud'

const HALVES: Half[] = ['behind', 'front']
const FULL = FLAME.levels.length - 1
const CHAR = FLAME.tones.length - 2 // the floor, scorched; above it, alight
const PX = TILE_PX / FLAME.px // a tile, in flame pixels
const moved = (a: ClipFrame, b: ClipFrame): number => a.tones.reduce((n, t, i) => n + (t !== b.tones[i] ? 1 : 0), 0)
/** Every drawn pixel, by flame pixels about the middle of the cell. */
const drawn = (f: ClipFrame): { x: number; y: number; tone: number }[] =>
  [...f.tones].flatMap((tone, i) => (tone ? [{ x: (i % f.w) - f.midX, y: Math.floor(i / f.w) - f.midY, tone }] : []))
const flames = (f: ClipFrame): { x: number; y: number; tone: number }[] => drawn(f).filter((p) => p.tone < CHAR)
const highest = (f: ClipFrame): number => -Math.min(...flames(f).map((p) => p.y))
/** Where the body of it ends: a fiftieth of it is above, sparks and loose licks. */
const crown = (ys: number[]): number => -ys.sort((a, b) => a - b)[Math.floor(ys.length / 50)]
const crownOf = (f: ClipFrame): number => crown(flames(f).map((p) => p.y))
/** Of a clip, over all its frames: how tall a shape is for its width, and how full the
 * top fifth of it is, of its fullest row. */
const shapeOf = (clip: { x: number; y: number }[][]): { tall: number; point: number } => {
  const each = clip.map((at) => {
    const [xs, ys] = [at.map((p) => p.x), at.map((p) => p.y)]
    const [top, foot] = [-crown([...ys]), Math.max(...ys)]
    const rows = new Map<number, number>()
    for (const y of ys) rows.set(y, (rows.get(y) ?? 0) + 1)
    const fifth = Math.round((foot - top) / 5)
    const upThere = Array.from({ length: fifth }, (_, i) => rows.get(top + i) ?? 0)
    return { tall: (foot - top) / (Math.max(...xs) - Math.min(...xs)), point: upThere.reduce((a, b) => a + b) / fifth / Math.max(...rows.values()) }
  })
  const mean = (of: 'tall' | 'point'): number => each.reduce((n, s) => n + s[of], 0) / each.length
  return { tall: mean('tall'), point: mean('point') }
}
const FRAMES = Array.from({ length: FLAME.frames }, (_, f) => f)
const lum = (hex: number): number => 0.2126 * ((hex >> 16) / 255) ** 2.2 + 0.7152 * (((hex >> 8) & 255) / 255) ** 2.2 + 0.0722 * ((hex & 255) / 255) ** 2.2

describe.each(FLAME.seeds.flatMap((s) => FLAME.levels.flatMap((_, l) => HALVES.map((h) => [s, l, h] as const))))('clip %i, height %i, %s', (seed, level, half) => {
  const frames = FRAMES.map((f) => flameFrame(seed, f, half, level))

  it('is the same on every phone, loops, and never holds still', () => {
    for (const f of FRAMES) expect(moved(flameFrame(seed, f, half, level), frames[f])).toBe(0)
    expect(flameFrame(seed, FLAME.frames, half, level)).toEqual(frames[0])
    expect(flameFrame(seed, -1, half, level)).toEqual(frames[FLAME.frames - 1])
    const steps = frames.map((f, i) => moved(f, frames[(i + 1) % FLAME.frames]))
    const mean = steps.reduce((a, b) => a + b) / steps.length
    expect(Math.min(...steps)).toBeGreaterThan(0)
    expect(steps.at(-1), 'the seam').toBeLessThan(1.6 * mean)
  })

  it('is never empty, and never cut off by the edge of its own picture', () => {
    for (const f of frames) {
      expect(flames(f).length).toBeGreaterThan(20)
      expect(drawn(f).filter(({ x, y }) => Math.abs(x) >= f.midX || y <= -f.midY || y >= f.h - f.midY - 1)).toEqual([])
    }
  })
})

describe('where it hurts', () => {
  it('the floor alight is the cell that burns: right up to its rim on every side, and not a pixel more, however low the flames', () => {
    const inset = Math.ceil(FLAME.bedRag / FLAME.px)
    for (const seed of FLAME.seeds) {
      for (const level of FLAME.levels.keys()) {
        for (const f of FRAMES) {
          const frame = flameFrame(seed, f, 'behind', level)
          const at = `seed ${seed} height ${level} frame ${f}`
          expect(drawn(frame).filter(({ x, y, tone }) => tone >= CHAR && (x < -PX / 2 || x >= PX / 2 || y < -PX / 2 || y >= PX / 2)), at).toEqual([])
          const dark: string[] = []
          for (let y = -PX / 2 + inset; y < PX / 2 - inset; y++) {
            for (let x = -PX / 2 + inset; x < PX / 2 - inset; x++) if (!frame.tones[(y + UP) * WIDE + x + MID]) dark.push(`${x},${y}`)
          }
          expect(dark, at).toEqual([])
        }
      }
    }
  })

  it('its rim is nibbled: no side of it is a ruled line', () => {
    for (const seed of FLAME.seeds) {
      // Where a flame stands on the rim there is no telling; the cell ends where it ends.
      const bed = drawn(flameFrame(seed, 0, 'behind', 0)).filter((p) => p.x >= -PX / 2 && p.x < PX / 2 && p.y >= -PX / 2 && p.y < PX / 2)
      const rims = [
        (k: number) => Math.min(...bed.filter((p) => p.y === k).map((p) => p.x)),
        (k: number) => Math.max(...bed.filter((p) => p.y === k).map((p) => p.x)),
        (k: number) => Math.max(...bed.filter((p) => p.x === k).map((p) => p.y)),
      ]
      for (const rim of rims) {
        const depths = Array.from({ length: 44 }, (_, i) => rim(i - 22))
        expect(new Set(depths).size, `seed ${seed}`).toBeGreaterThan(2)
        expect(Math.max(...depths) - Math.min(...depths), `seed ${seed}`).toBeLessThanOrEqual(FLAME.bedRag / FLAME.px)
      }
    }
  })

  it('no tongue has its foot outside the cell', () => {
    for (const seed of FLAME.seeds) {
      for (const f of FRAMES) {
        for (const half of HALVES) expect(flames(flameFrame(seed, f, half)).filter((p) => p.y >= PX / 2)).toEqual([])
      }
    }
  })
})
const { midX: MID, midY: UP, w: WIDE } = flameFrame(FLAME.seeds[0], 0, 'behind')

describe('the shape of it', () => {
  it('upright and pointed, where a cloud is low and broad', () => {
    const clouds = CLOUD.seeds.map((seed) => shapeOf(Array.from({ length: CLOUD.frames }, (_, f) => drawn(cloudFrame(seed, f, 'behind')))))
    for (const seed of FLAME.seeds) {
      const flame = shapeOf(FRAMES.map((f) => flames(flameFrame(seed, f, 'behind'))))
      for (const cloud of clouds) {
        expect(flame.tall, `seed ${seed}`).toBeGreaterThan(1.2 * cloud.tall)
        expect(flame.point, `seed ${seed}`).toBeLessThan(0.7 * cloud.point)
      }
    }
  })

  it('told from the floor by light alone: hearts far brighter than any deck, an outline far darker than the hearts', () => {
    const deck = lum(0xb08a50) // the palest plank there is
    expect(lum(FLAME.tones[5])).toBeGreaterThan(2.5 * deck)
    expect(lum(FLAME.tones[1])).toBeLessThan(deck / 3)
    for (const seed of FLAME.seeds) {
      for (const f of FRAMES) {
        const at = flames(flameFrame(seed, f, 'behind'))
        expect(at.filter((p) => p.tone >= 4).length / at.length, `seed ${seed} frame ${f}`).toBeGreaterThan(0.25)
      }
    }
  })

  it('hides nobody: what laps in front of a body stops at its shins', () => {
    for (const seed of FLAME.seeds) {
      for (const f of FRAMES) expect(highest(flameFrame(seed, f, 'front')) * FLAME.px).toBeLessThan(10)
    }
  })
})

describe('how long it has left', () => {
  it('it flares up, stands, sinks and is nearly out; the lower, the less time there is', () => {
    const life = Array.from({ length: FIRE_FUEL }, (_, age) => fireLevel(age, FIRE_FUEL - age))
    expect(life.filter((l, i) => l !== life[i - 1])).toEqual([1, 2, 1, 0])
    expect(life.filter((l) => l === FULL).length).toBeGreaterThan(FIRE_FUEL * 0.7)
    expect(life.length - life.lastIndexOf(FULL)).toBeGreaterThan(80) // time to see it, and to get ready
  })

  it('nearly out is said of nothing else: not of one just lit, nor of one with two seconds to go', () => {
    for (const age of [0, 1, 2, 3, 100, 1e6]) {
      for (const left of [60, 90, 360, 1e9]) expect(fireLevel(age, left), `${age}, ${left}`).toBeGreaterThan(0)
      for (const left of [90, 360, 1e9]) if (age >= FLAME.catches) expect(fireLevel(age, left)).toBe(FULL)
      for (const left of [39, 1, 0, -5]) expect(fireLevel(age, left), `${age}, ${left}`).toBe(0)
    }
  })

  it('each height is lower than the next, in every clip', () => {
    for (const seed of FLAME.seeds) {
      const tops = FLAME.levels.map((_, l) => Math.max(...FRAMES.map((f) => crownOf(flameFrame(seed, f, 'behind', l)))))
      expect(tops[0]).toBeLessThan(tops[1] * 0.85)
      expect(tops[1]).toBeLessThan(tops[2] * 0.85)
    }
  })

  it('nobody tells a friend the fuel: counted from when they first saw it, so never lower than it is', () => {
    expect(fuelLeft({ fire: { fuel: 12 } }, 300)).toBe(12)
    expect(fuelLeft({}, 0)).toBe(FIRE_FUEL)
    for (const late of [0, 40, 200, 350]) {
      for (let age = 0; age < FIRE_FUEL - late; age++) expect(fuelLeft({}, age)).toBeGreaterThanOrEqual(FIRE_FUEL - late - age)
    }
  })
})

describe('which clip a cell plays', () => {
  it('any id and any tick: a clip and a frame that exist', () => {
    for (const id of [0, 1, 7, 65535, -1, -12, 2 ** 31, 2 ** 40]) {
      for (const tick of [0, 1, 7, 1e6, 1e9]) {
        const { variant, frame } = fireClip(id, tick)
        expect(FLAME.seeds[variant]).toBeDefined()
        expect(Number.isInteger(frame) && frame >= 0 && frame < FLAME.frames).toBe(true)
      }
    }
  })

  it('fires lit together do not flicker together, and a room of them makes no pattern', () => {
    const at = Array.from({ length: 48 }, (_, id) => JSON.stringify(fireClip(id + 200, 600)))
    expect(new Set(at.slice(0, 12)).size).toBeGreaterThan(9)
    // Lit a row at a time, whatever the width of the room.
    for (let wide = 1; wide <= 12; wide++) expect(at.filter((c, i) => c === at[i + wide]).length, `${wide} wide`).toBeLessThan(6)
  })

  it('a picture is drawn once, blends when shrunk, and only its floor is seen through', () => {
    const tex = fireTexture(1, 3, 'behind')
    expect(fireTexture(1, 3, 'behind')).toBe(tex)
    expect(fireTexture(1, 3, 'behind', 0)).not.toBe(tex)
    expect(tex.source.minFilter).toBe('linear')
    expect(tex.source.magFilter).toBe('nearest')
    const rgba = tex.source.resource as Uint8Array
    const alphas = new Set(Array.from({ length: rgba.length / 4 }, (_, i) => rgba[i * 4 + 3]))
    expect(alphas).toEqual(new Set([0, 255, Math.floor(255 * FLAME.bedAlpha)]))
    // Premultiplied, or the bed would glow.
    expect(rgba.filter((c, i) => c > rgba[i - (i % 4) + 3]).length).toBe(0)
  })
})

const fire = (id: number, x = 3.5, y = 3.5, fuel: number | undefined = 300): Entity =>
  Object.assign(makeEntity('fire', 'fire', x, y, 0.4), { id, ...(fuel === undefined ? {} : { fire: { fuel } }) })
const sprites = (root: Container): Sprite[] => root.children as Sprite[]
/** Which of FLAME.levels a sprite is showing. */
const height = (s: Sprite): number => {
  for (const v of FLAME.seeds.keys()) for (const f of FRAMES) for (const h of HALVES) for (const l of FLAME.levels.keys()) if (s.texture === fireTexture(v, f, h, l)) return l
  return -1
}

describe('FireLayer', () => {
  // As it is a few seconds into a floor. Before that: cellClips.test.ts.
  beforeAll(() => {
    for (const v of FLAME.seeds.keys()) for (const f of FRAMES) for (const h of HALVES) for (const l of FLAME.levels.keys()) fireTexture(v, f, h, l)
  })

  const rig = () => {
    const root = new Container()
    return { root, layer: new FireLayer(root) }
  }

  it('it is the look that ships', () => {
    expect(FIRE_LOOK).toBe('licks')
  })

  it('catches, stands, sinks, and is gone a moment after its fuel', () => {
    const { root, layer } = rig()
    layer.update([], 100, 0, true)
    const seen: number[] = []
    for (let i = 0; i < FIRE_FUEL; i++) {
      layer.update([fire(9, 3.5, 3.5, FIRE_FUEL - i)], 101 + i, 0, false)
      expect(sprites(root).map((s) => s.alpha)).toEqual([1, 1])
      seen.push(height(sprites(root)[0]))
    }
    expect(seen.filter((l, i) => l !== seen[i - 1])).toEqual([1, 2, 1, 0])
    let lingered = 0
    for (; root.children.length > 0 && lingered < 60; lingered++) {
      layer.update([], 101 + FIRE_FUEL + lingered, 0, false)
      for (const s of sprites(root)) expect(height(s)).toBe(0)
    }
    expect(lingered).toBeLessThan(FLAME.out + 3) // out is out: nobody waits for a picture
  }, 30_000)

  it('put out at its height, it does not stand there at its height', () => {
    const { root, layer } = rig()
    layer.update([fire(1)], 50, 0, true)
    expect(height(sprites(root)[0])).toBe(FULL)
    layer.update([Object.assign(fire(1), { dead: true })], 51, 0, false)
    layer.update([], 53, 0, false)
    for (const s of sprites(root)) expect([height(s), s.alpha < 1]).toEqual([0, true])
  })

  it('walk in on one, or load a save: it is burning, not flaring up', () => {
    const { root, layer } = rig()
    layer.update([fire(1), fire(2, 5.5, 3.5, 20), fire(3, 6.5, 3.5, undefined)], 5000, 0.5, true)
    expect(sprites(root).map(height)).toEqual([FULL, FULL, 0, 0, FULL, FULL])
    layer.update([], 5001, 0, true)
    expect(root.children.length).toBe(0)
  })

  it('stands squarely on its own tile', () => {
    const { root, layer } = rig()
    layer.update([fire(1, 4.5, 7.5)], 50, 0, true)
    for (const s of sprites(root)) {
      expect([s.x, s.y]).toEqual([4.5 * TILE_PX, 7.5 * TILE_PX])
      expect(s.anchor.x * s.texture.orig.width).toBeCloseTo(MID + 0.5)
      expect(s.anchor.y * s.texture.orig.height).toBeCloseTo(UP + 0.5)
      expect([Math.abs(s.scale.x), s.scale.y]).toEqual([FLAME.px, FLAME.px])
    }
  })

  it('spores, bodies and the dead are not on fire', () => {
    const { root, layer } = rig()
    layer.update([makeEntity('fire', 'spore', 1, 1, 0.4), makeEntity('npc', 'mutant', 2, 2, 0.4), Object.assign(fire(3), { dead: true })], 50, 0, true)
    expect(root.children.length).toBe(0)
  })

  /** Draw order of the back half of a fire at (4.5, 4.5) and its front half. */
  const depths = (...bodies: Entity[]): [number, number] => {
    const { root, layer } = rig()
    layer.update([fire(1, 4.5, 4.5), ...bodies], 50, 0, true)
    const [behind, front] = sprites(root)
    return [behind.zIndex, front.zIndex]
  }
  const body = (x: number, y: number, kind: 'player' | 'npc' = 'npc', from = { x, y }): Entity =>
    Object.assign(makeEntity(kind, 'mutant', x, y, 0.35), { id: 99, prevPos: from })

  it('whoever stands in it can be seen: half of it behind them, half in front, wherever in the cell they are', () => {
    for (const y of [4.01, 4.2, 4.5, 4.8, 4.99]) {
      const [behind, front] = depths(body(4.5, y))
      expect(behind).toBeLessThan(depthKey('npc', y))
      expect(front).toBeGreaterThan(depthKey('npc', y))
    }
  })

  it('and whoever stands behind it: one row back or two, off to the side, walking either way, a friend or a foe', () => {
    for (const kind of ['player', 'npc'] as const) {
      for (const y of [3.99, 3.5, 3.01, 2.5]) {
        for (const x of [3.6, 4.5, 5.4]) {
          const [behind, front] = depths(body(x, y, kind))
          expect(behind, `${x},${y}`).toBeLessThan(depthKey(kind, y))
          expect(front, `${x},${y}`).toBe(5) // the short ones stay where they are
        }
        // Half way through a step, wherever the frame falls in it.
        for (const from of [y - 0.2, y + 0.2]) expect(depths(body(4.5, y, kind, { x: 4.5, y: from }))[0]).toBeLessThan(Math.min(y, from))
      }
    }
    // Two of them: behind the further one.
    expect(depths(body(4.5, 3.5), Object.assign(body(4.2, 2.6), { id: 98 }))[0]).toBeLessThan(2.6)
  })

  it('nobody near it: it stands at the back of its cell, in front of whoever is a room away', () => {
    const away = [body(4.5, 5.2), body(4.5, 1), body(1, 3.5), body(8, 3.5), Object.assign(body(4.5, 3.5), { dead: true })]
    for (const b of away) expect(depths(b)[0], `${b.pos.x},${b.pos.y}`).toBe(4)
    expect(depths(makeEntity('interactable', 'crate', 4.5, 3.5, 0.4))[0]).toBe(4)
    expect(depths()).toEqual([4, 5])
  })
})

describe('in the game', () => {
  it('a fire on every cell that burns and none anywhere else, tick by tick, until the last is out', () => {
    const w = loadFixture('spore-hatch')
    const [root, bare] = [new Container(), loadFixture('spore-hatch')]
    const layer = new FireLayer(root)
    layer.update(w.entities, w.tick, 0, true)
    for (const at of [w, bare]) for (const [x, y] of [[6, 3], [7, 3], [7, 4]]) igniteCell(at, x, y)
    let most = 0
    for (let i = 0; i < FIRE_FUEL + 40; i++) {
      runTicks(w, new Map(), 1)
      runTicks(bare, new Map(), 1)
      layer.update(w.entities, w.tick, 0, false)
      const burning = w.entities.filter((e) => e.archetype === 'fire' && !e.dead).map((e) => `${e.pos.x * TILE_PX},${e.pos.y * TILE_PX}`)
      const solid = new Set(sprites(root).filter((s) => s.alpha === 1).map((s) => `${s.x},${s.y}`))
      for (const at of burning) expect(solid.has(at), `tick ${i}: ${at}`).toBe(true)
      most = Math.max(most, burning.length)
    }
    expect(most).toBeGreaterThanOrEqual(3)
    expect(root.children.length).toBe(0)
    expect(JSON.stringify(w), 'drawing it changes nothing').toBe(JSON.stringify(bare))
  })

  it("a friend's phone draws the same fires, and at no tick lower than they are; nor when a cell is lit again", async () => {
    const rig = await coopRig()
    const w = rig.hostSession.world
    const { x, y } = w.entities.find((e) => e.playerCtl)!.pos
    await rig.play({ frames: 30 })
    /** At each tick, how high the fire at each place stood. */
    const seen = { host: new Map<number, Map<string, number>>(), guest: new Map<number, Map<string, number>>() }
    for (const who of ['host', 'guest'] as const) {
      const root = new Container()
      const layer = new FireLayer(root)
      let first = true
      rig[who].readers.push((v) => {
        layer.update(v.entities, v.tick, 0, first)
        first = false
        const now = new Map(sprites(root).filter((s) => s.alpha === 1).map((s) => [`${s.x},${s.y}`, height(s)]))
        if (now.size > 0) seen[who].set(v.tick, now)
      })
    }
    const lit = igniteCell(w, Math.floor(x) + 2, Math.floor(y))!
    await rig.play({ frames: 60 })
    igniteCell(w, Math.floor(x) + 2, Math.floor(y)) // a second bottle on it changes nothing
    await rig.play({ frames: 840 })
    expect(lit.dead).toBe(true)
    igniteCell(w, Math.floor(x) + 2, Math.floor(y)) // out, and lit again: it has all of its time to go
    await rig.play({ frames: 900 })
    expect(seen.guest.size).toBeGreaterThan(600)
    let compared = 0
    for (const [tick, cells] of seen.guest) {
      for (const [at, high] of cells) {
        const really = seen.host.get(tick)?.get(at)
        if (really === undefined) continue
        compared++
        // It reaches them a tick or two late, so it may still be flaring up there.
        const flaring = !seen.guest.get(tick - FLAME.catches - 1)?.has(at)
        expect(high, `tick ${tick}`).toBeGreaterThanOrEqual(flaring ? 1 : really)
      }
    }
    expect(compared).toBeGreaterThan(300)
    const life = [...seen.guest.values()].map((c) => Math.min(...c.values()))
    expect(life.filter((l, i) => l !== life[i - 1])).toEqual([1, 2, 1, 0, 1, 2, 1, 0])
  }, 90_000)
})
