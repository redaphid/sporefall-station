// The spore cloud: the pure frames, and the layer that hangs them in the room.
// How it looks is judged by eye (the zoom sheet in the PR). What is pinned here is
// what made people run from the wrong thing: a cloud must not be shaped like a
// fire, whoever is looking and whatever colours they can see.

import { Container, type Sprite } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import { coopRig } from '../app/earshotTestkit'
import { type Entity, makeEntity } from '../game/entity'
import { detonate } from '../game/systems/combat'
import { seedSpore, spawnSporeBurst } from '../game/systems/spore'
import { loadFixture, runTicks } from '../game/testkit'
import { depthKey } from './anim'
import { TILE_PX } from './art'
import type { ClipFrame, Half } from './cellClips'
import { CLOUD, cloudClip, cloudDrift, cloudFrame, cloudTexture, SporeLayer } from './sporeCloud'

const HALVES: Half[] = ['behind', 'front']
const MOTE = CLOUD.tones.length - 1
const clip = (seed: number, half: Half): ClipFrame[] => Array.from({ length: CLOUD.frames }, (_, f) => cloudFrame(seed, f, half))
const area = (f: ClipFrame): number => f.tones.reduce((n, t) => n + (t ? 1 : 0), 0)
/** Pixels that differ between two frames. */
const moved = (a: ClipFrame, b: ClipFrame): number => a.tones.reduce((n, t, i) => n + (t !== b.tones[i] ? 1 : 0), 0)

/** Both halves of a cell, by cloud pixels about its centre: is there cloud here?
 * The specks adrift above it are not. */
const whole = (seed: number, f: number): ((x: number, y: number) => boolean) => {
  const [a, b] = HALVES.map((h) => cloudFrame(seed, f, h))
  return (x, y) => {
    const [cx, cy] = [x + a.midX, y + a.midY]
    return cx >= 0 && cx < a.w && cy >= 0 && cy < a.h && [a, b].some((h) => h.tones[cy * a.w + cx] > 0 && h.tones[cy * a.w + cx] !== MOTE)
  }
}
const PX = TILE_PX / CLOUD.px // a tile, in cloud pixels

describe.each(CLOUD.seeds.flatMap((s) => HALVES.map((h) => [s, h] as const)))('clip %i, %s', (seed, half) => {
  const frames = clip(seed, half)

  it('is the same on every phone', () => {
    for (const [i, f] of clip(seed, half).entries()) expect(moved(f, frames[i])).toBe(0)
  })

  it('loops: it never holds still, never jumps, and the seam does not show', () => {
    expect(cloudFrame(seed, CLOUD.frames, half)).toEqual(frames[0])
    expect(cloudFrame(seed, -1, half)).toEqual(frames[CLOUD.frames - 1])
    const steps = frames.map((f, i) => moved(f, frames[(i + 1) % CLOUD.frames]))
    const mean = steps.reduce((a, b) => a + b) / steps.length
    expect(Math.min(...steps)).toBeGreaterThan(100)
    expect(Math.max(...steps)).toBeLessThan(2 * mean)
    expect(steps.at(-1)).toBeLessThan(1.4 * mean)
  })

  it('is never empty, and never cut off by the edge of its own picture', () => {
    for (const f of frames) {
      expect(area(f)).toBeGreaterThan(400)
      const edge = f.tones.filter((t, i) => t > 0 && (i % f.w === 0 || i % f.w === f.w - 1 || i < f.w || i >= f.w * (f.h - 1)))
      expect(edge.length).toBe(0)
    }
  })
})

describe('the shape of it', () => {
  it('low and broad, and broad already near the top, where a flame comes to a point', () => {
    for (const seed of CLOUD.seeds) {
      const nearTop: number[] = []
      for (let f = 0; f < CLOUD.frames; f++) {
        const at = whole(seed, f)
        const width = (y: number): number => {
          const xs = Array.from({ length: PX * 3 }, (_, i) => i - PX * 1.5).filter((x) => at(x, y))
          return xs.length ? xs[xs.length - 1] - xs[0] : 0
        }
        const widths = Array.from({ length: PX * 4 }, (_, i) => width(i - PX * 2)).filter((n) => n > 0)
        const wide = Math.max(...widths)
        expect(wide, `seed ${seed} frame ${f}`).toBeGreaterThan(PX * 0.95)
        expect(widths.length, `seed ${seed} frame ${f}`).toBeLessThan(wide * 1.45)
        nearTop.push(widths[Math.floor(widths.length / 8)] / wide)
      }
      // An eighth of the way down, anything pointed is about a fifth of its full
      // width; this is twice that and more. A last wisp may float up there alone
      // for a moment, so: most of the time.
      nearTop.sort((x, y) => x - y)
      expect(nearTop[CLOUD.frames / 2], `seed ${seed}`).toBeGreaterThan(0.42)
      expect(nearTop.filter((n) => n < 0.25).length, `seed ${seed}`).toBeLessThan(CLOUD.frames / 4)
    }
  })

  it('has no straight edge: along a row of cells the rim bulges and dips, so a patch of it is not a box', () => {
    const cells = 6
    const onOneLine = Array.from({ length: 30 }, (_, n) => {
      const row = Array.from({ length: cells }, (_, i) => {
        const id = n * cells + i
        const { variant, frame } = cloudClip(id, n * 17)
        return { at: whole(CLOUD.seeds[variant], frame), x: (i * TILE_PX + cloudDrift(id).x) / CLOUD.px, y: cloudDrift(id).y / CLOUD.px }
      })
      const rim = Array.from({ length: (cells - 1) * PX }, (_, x) => {
        let y = PX * 1.5
        while (y > -PX && !row.some((c) => c.at(x - c.x, y - c.y))) y--
        return y
      }).sort((a, b) => a - b)
      const middle = rim[rim.length >> 1]
      return rim.filter((y) => Math.abs(y - middle) <= 2 / CLOUD.px).length / rim.length
    }).sort((a, b) => a - b)
    // A round haze on every tile, as it first was, had 0.82 of it within 2 px of one line.
    expect(onOneLine[onOneLine.length >> 1]).toBeLessThan(0.5)
    expect(onOneLine[onOneLine.length - 1]).toBeLessThan(0.75)
  })

  it('a cell hangs near its own tile, the same on every phone, and not all of them alike', () => {
    const all = Array.from({ length: 400 }, (_, id) => cloudDrift(id))
    for (const { x, y } of [...all, cloudDrift(-1), cloudDrift(2 ** 32 + 5)]) {
      expect(Number.isInteger(x) && Number.isInteger(y)).toBe(true)
      expect(Math.max(Math.abs(x), Math.abs(y))).toBeLessThanOrEqual(CLOUD.adrift)
    }
    expect(cloudDrift(7)).toEqual(cloudDrift(7))
    expect(new Set(all.map((d) => `${d.x},${d.y}`)).size).toBeGreaterThan(80)
  })

  it('neighbours melt into one: no clear floor along the seam between any two clips', () => {
    for (const [i, a] of CLOUD.seeds.entries()) {
      for (const b of CLOUD.seeds) {
        for (let f = 0; f < CLOUD.frames; f += 3) {
          const [left, right] = [whole(a, f), whole(b, f + i)]
          let filled = 0
          const strip = 8
          for (let y = -PX / 4; y < PX / 4; y++) for (let x = -strip / 2; x < strip / 2; x++) filled += left(PX / 2 + x, y) || right(-PX / 2 + x, y) ? 1 : 0
          expect(filled / ((PX / 2) * strip), `${a} beside ${b}, frame ${f}`).toBeGreaterThan(0.4)
        }
      }
    }
  })

  it('told by light and dark alone: the lit side and the shaded side are far apart in grey', () => {
    const grey = (c: number): number => 0.2126 * (c >> 16) + 0.7152 * ((c >> 8) & 255) + 0.0722 * (c & 255)
    const [shade, body, light] = CLOUD.tones.slice(1).map(grey)
    expect(body - shade).toBeGreaterThan(50)
    expect(light - body).toBeGreaterThan(70)
  })

  it('the bright specks are all in front, where a body does not hide them', () => {
    const specks = (half: Half): number => clip(CLOUD.seeds[0], half).reduce((n, f) => n + f.tones.filter((t) => t === MOTE).length, 0)
    expect(specks('behind')).toBe(0)
    expect(specks('front')).toBeGreaterThan(CLOUD.frames)
  })
})

describe('which clip a cell plays', () => {
  it('any id and any tick: a clip and a frame that exist', () => {
    for (const id of [0, 1, 7, -1, -12345, 2 ** 31, 2 ** 32 + 5, 999983]) {
      for (const tick of [0, 1, 2, 3, 71, 72, 1e6]) {
        const { variant, frame } = cloudClip(id, tick)
        expect(CLOUD.seeds[variant]).toBeDefined()
        expect(Number.isInteger(frame) && frame >= 0 && frame < CLOUD.frames, `id ${id} tick ${tick}`).toBe(true)
      }
    }
  })

  it('cells that burst together do not breathe together', () => {
    const looks = new Set(Array.from({ length: 12 }, (_, id) => JSON.stringify(cloudClip(id, 300))))
    expect(looks.size).toBe(12)
  })

  it('drawn smaller than its own pixels it blends them, never skips them: a plain screen gets smoke too, not slabs', () => {
    for (const half of HALVES) {
      const { style } = cloudTexture(0, 0, half).source
      expect([half, style.minFilter, style.magFilter]).toEqual([half, 'linear', 'nearest'])
    }
  })

  it('a picture is drawn once, trimmed, and still stands where the whole frame would', () => {
    const tex = cloudTexture(1, 5, 'front')
    expect(cloudTexture(1, 5, 'front')).toBe(tex)
    const f = cloudFrame(CLOUD.seeds[1], 5, 'front')
    expect([tex.orig.width, tex.orig.height]).toEqual([f.w, f.h])
    const { x, y, width, height } = tex.trim!
    expect(width * height).toBeLessThan(f.w * f.h * 0.6)
    const rgba = tex.source.resource as Uint8Array
    for (let py = 0; py < f.h; py++) {
      for (let px = 0; px < f.w; px++) {
        const inside = px >= x && px < x + width && py >= y && py < y + height
        const a = inside ? rgba[((py - y) * width + (px - x)) * 4 + 3] : 0
        if (a > 0 !== f.tones[py * f.w + px] > 0) throw new Error(`pixel ${px},${py}`)
      }
    }
  })
})

const cell = (id: number, x = 4.5, y = 4.5): Entity => Object.assign(makeEntity('fire', 'spore', x, y, 0.4), { id, spore: { fuel: 60 } })
const sprites = (root: Container): Sprite[] => root.children as Sprite[]

describe('SporeLayer', () => {
  const rig = () => {
    const root = new Container()
    return { root, layer: new SporeLayer(root) }
  }

  it('wells up from nothing, is full in half a second, and thins out when it is spent', () => {
    const { root, layer } = rig()
    layer.update([], 100, 0, true)
    layer.update([cell(9)], 101, 0, false)
    expect(sprites(root).map((s) => s.alpha)).toEqual([0, 0])
    const seen: number[] = []
    for (let t = 102; t <= 101 + CLOUD.grow; t++) {
      layer.update([cell(9)], t, 0, false)
      seen.push(sprites(root)[0].alpha)
    }
    expect(seen).toEqual([...seen].sort((a, b) => a - b))
    expect(seen.at(-1)).toBeCloseTo(CLOUD.alpha)
    const gone: number[] = []
    for (let t = 102 + CLOUD.grow; root.children.length > 0 && gone.length < 100; t++) {
      layer.update([], t, 0, false)
      gone.push(sprites(root)[0]?.alpha ?? 0)
    }
    expect(gone).toEqual([...gone].sort((a, b) => b - a))
    expect(gone.length).toBeGreaterThan(CLOUD.fade - 2)
    expect(gone.length).toBeLessThan(CLOUD.fade + 4)
  })

  it('walk in on one that has been there a while, or load a save: it is simply there', () => {
    const { root, layer } = rig()
    layer.update([cell(9), cell(10, 5.5)], 5000, 0.5, true)
    expect(sprites(root).map((s) => s.alpha)).toEqual(Array(4).fill(CLOUD.alpha))
  })

  it('leave the floor: none of it comes along, not even what was thinning out', () => {
    const { root, layer } = rig()
    layer.update([cell(1), cell(2, 6.5)], 50, 0, true)
    layer.update([cell(2, 6.5)], 51, 0, false)
    expect(root.children.length).toBe(4)
    layer.update([], 52, 0, true)
    expect(root.children.length).toBe(0)
    layer.update([cell(3)], 10, 0, true) // and back in time
    expect(root.children.length).toBe(2)
  })

  it('a dead one is spent; nothing that is not a spore is drawn', () => {
    const { root, layer } = rig()
    layer.update([Object.assign(cell(1), { dead: true }), makeEntity('fire', 'fire', 3.5, 3.5, 0.4), makeEntity('npc', 'mutant', 2, 2, 0.4)], 50, 0, true)
    expect(root.children.length).toBe(0)
    layer.update([cell(1)], 51, 0, false)
    for (let t = 52; t < 52 + CLOUD.fade + 3; t++) layer.update([Object.assign(cell(1), { dead: true })], t, 0, false)
    expect(root.children.length).toBe(0)
  })

  it('whoever stands in it is in it to the knee: half behind them, half in front, wherever in the cell they are', () => {
    const { root, layer } = rig()
    layer.update([cell(1, 4.5, 4.5)], 50, 0, true)
    const z = sprites(root).map((s) => s.zIndex).sort((a, b) => a - b)
    for (const y of [4.01, 4.2, 4.5, 4.8, 4.99]) {
      expect(z[0]).toBeLessThan(depthKey('player', y))
      expect(z[1]).toBeGreaterThan(depthKey('player', y))
    }
    // Two cells up or down it is behind them, or they are behind it.
    expect(z[1]).toBeLessThan(depthKey('player', 5.5))
    expect(z[0]).toBeGreaterThan(depthKey('player', 3.5))
  })

  it('a hitstop holds it still; a slow frame does not lose it', () => {
    const { root, layer } = rig()
    layer.update([cell(1)], 50, 0, true)
    const before = sprites(root).map((s) => s.texture)
    layer.update([cell(1)], 50, 0, false)
    expect(sprites(root).map((s) => s.texture)).toEqual(before)
    layer.update([cell(1)], 90, 0, false)
    expect(sprites(root).map((s) => s.alpha)).toEqual([CLOUD.alpha, CLOUD.alpha])
  })
})

describe('in the game', () => {
  /** Where a cell's cloud hangs: over it, give or take its own drift. */
  const hung = (e: Entity): string => `${e.pos.x * TILE_PX + cloudDrift(e.id).x},${e.pos.y * TILE_PX + cloudDrift(e.id).y}`
  const spores = (es: readonly Entity[]): Entity[] => es.filter((e) => e.archetype === 'spore' && !e.dead)

  it('the hatch bursts: a cloud over every cell the spores hold, and none anywhere else, until the last has gone', () => {
    const w = loadFixture('spore-hatch')
    const root = new Container()
    const layer = new SporeLayer(root)
    layer.update(w.entities, w.tick, 0, true)
    expect(root.children.length).toBe(0)
    detonate(w, 9.5, 5.5, 1.5, 10, 0)
    let most = 0
    let last = 0
    let before = new Set<string>()
    for (let i = 0; i < 900; i++) {
      runTicks(w, new Map(), 1)
      layer.update(w.entities, w.tick, 0, false)
      const held = new Set(spores(w.entities).map(hung))
      const solid = new Set(sprites(root).filter((s) => s.alpha > 0.99 * CLOUD.alpha).map((s) => `${s.x},${s.y}`))
      for (const at of solid) expect(held.has(at) || before.has(at), `tick ${i}: ${at}`).toBe(true)
      before = held
      most = Math.max(most, solid.size)
      if (held.size) last = i
      else if (i > last + CLOUD.fade + 2) expect(root.children.length).toBe(0)
    }
    expect(most).toBeGreaterThan(8)
    expect(last).toBeLessThan(860)
  })

  it('drawing it changes nothing: the world with a cloud on screen is the world without', () => {
    const [seen, unseen] = [loadFixture('spore-hatch'), loadFixture('spore-hatch')]
    const layer = new SporeLayer(new Container())
    for (const w of [seen, unseen]) spawnSporeBurst(w, 6, 5)
    for (let i = 0; i < 200; i++) {
      runTicks(seen, new Map(), 1)
      runTicks(unseen, new Map(), 1)
      layer.update(seen.entities, seen.tick, 0.5, i === 0)
    }
    expect(JSON.stringify(seen.entities)).toBe(JSON.stringify(unseen.entities))
  })

  it("a friend's phone draws the same cloud in the same place", async () => {
    const rig = await coopRig()
    const w = rig.hostSession.world
    const { x, y } = w.entities.find((e) => e.playerCtl)!.pos
    await rig.play({ frames: 30 })
    const drawn = { host: '', guest: '' }
    for (const who of ['host', 'guest'] as const) {
      const root = new Container()
      const layer = new SporeLayer(root)
      let first = true
      rig[who].readers.push((v) => {
        layer.update(v.entities, v.tick, 0, first)
        first = false
        drawn[who] = sprites(root).filter((s) => s.alpha === CLOUD.alpha).map((s) => `${s.x},${s.y}`).sort().join(' ')
      })
    }
    seedSpore(w, Math.floor(x), Math.floor(y), 400)
    await rig.play({ frames: 120 })
    expect(drawn.host).not.toBe('')
    expect(drawn.guest).toBe(drawn.host)
  })
})
