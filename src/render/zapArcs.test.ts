import { Graphics } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import type { TickEvents } from '../app/eventLog'
import type { Entity } from '../game/entity'
import type { SimEvent } from '../game/types'
import { apart, EYES } from './eyesTestkit'
import { TILE_PX } from './art'
import { cordBlocks } from './tetherLines'
import { joined, jumpsIn, MAX_JUMPS, zapBlocks, ZapLayer, ZAP_TICKS } from './zapArcs'

const hit = (targetId: number, x: number, y: number): SimEvent => ({ type: 'hit', x, y, targetId, amount: 4 })
const shock = (targetId: number, x: number, y: number, fromId?: number): SimEvent => ({ type: 'shock', x, y, targetId, ...(fromId !== undefined && { fromId }) })

describe('the way it took', () => {
  it('from where the blow fell to where it leapt', () => {
    expect(jumpsIn([hit(1, 5, 5), shock(2, 7, 4, 1)])).toEqual([{ x0: 5, y0: 5, x1: 7, y1: 4 }])
  })

  it('through the water, from one to the next', () => {
    const news = [hit(1, 5, 5), shock(2, 6, 5, 1), shock(1, 5, 5), shock(2, 6, 5), shock(3, 7, 5, 2), shock(4, 6, 6, 2)]
    expect(jumpsIn(news)).toEqual([{ x0: 5, y0: 5, x1: 6, y1: 5 }, { x0: 6, y0: 5, x1: 7, y1: 5 }, { x0: 6, y0: 5, x1: 6, y1: 6 }])
  })

  it('a grenade strikes nobody, so whoever is known here is asked where they stand', () => {
    const known = vi.fn((id: number) => (id === 1 ? { x: 3, y: 3 } : undefined))
    expect(jumpsIn([shock(2, 4, 3, 1)], known)).toEqual([{ x0: 3, y0: 3, x1: 4, y1: 3 }])
    // Somebody this phone has never heard of, and a host who does not tell: no line at all.
    expect(jumpsIn([shock(2, 4, 3, 99)], known)).toEqual([])
    expect(jumpsIn([hit(1, 5, 5), shock(2, 7, 4)], known)).toEqual([])
  })

  it('where a Tether passes the blow on, the line still sets out from the one who was shot', () => {
    // In the news the tethered body, far behind, is struck last.
    expect(jumpsIn([hit(1, 5, 5), hit(9, 11, 5), shock(2, 7, 5, 1)])).toEqual([{ x0: 5, y0: 5, x1: 7, y1: 5 }])
  })
})

describe('one line', () => {
  const at = (age: number, still = false, seed = 40): ReturnType<typeof zapBlocks> => zapBlocks(100, 100, 180, 60, seed, age, still)
  const core = (age: number, still = false, seed = 40): string[] => at(age, still, seed).filter((b) => b.w === 2).map((b) => `${b.x},${b.y}`)

  it('begins at the one body and ends at the other, on the grid, without a hole', () => {
    const line = at(0).filter((b) => b.w === 2)
    expect(line[0]).toMatchObject({ x: 100, y: 100 })
    expect(line.at(-1)).toMatchObject({ x: 180, y: 60 })
    line.forEach((b, i) => {
      expect([b.x % 2, b.y % 2]).toEqual([0, 0])
      if (i) expect(Math.max(Math.abs(b.x - line[i - 1].x), Math.abs(b.y - line[i - 1].y))).toBeLessThanOrEqual(2)
    })
  })

  it('has corners, and never strays far from the straight way', () => {
    const off = at(0).filter((b) => b.w === 2).map((b) => ((b.x - 100) * 40 + (b.y - 100) * 80) / Math.hypot(80, 40))
    expect(Math.max(...off)).toBeGreaterThan(2)
    expect(Math.min(...off)).toBeLessThan(-2)
    expect(Math.max(...off.map(Math.abs))).toBeLessThan(9)
  })

  it('is there from the first tick, moves, breaks up and is gone', () => {
    expect(core(0)).toEqual(core(2))
    expect(core(3)).not.toEqual(core(0))
    expect(core(ZAP_TICKS - 1).length).toBeLessThan(core(0).length)
    expect(core(ZAP_TICKS - 1).length).toBeGreaterThan(5)
    for (const age of [-1, ZAP_TICKS, 500]) expect(at(age)).toEqual([])
    expect(ZAP_TICKS / 30).toBeLessThanOrEqual(0.3)
  })

  it('on a steady picture it keeps its shape and only pales', () => {
    for (let age = 1; age < ZAP_TICKS; age++) expect(core(age, true)).toEqual(core(0, true))
    const colours = (age: number): number[] => [...new Set(at(age, true).map((b) => b.color))]
    expect(colours(0)).not.toEqual(colours(ZAP_TICKS - 1))
  })

  it('is the same on every phone, and another one for the next', () => {
    expect(at(0)).toEqual(at(0))
    expect(core(0, false, 41)).not.toEqual(core(0))
  })

  it('two bodies in one place, or side by side, are no trouble', () => {
    for (const [x, y] of [[100, 100], [101, 100], [100, 103]])
      for (const b of zapBlocks(100, 100, x, y, 3, 0)) expect(Number.isFinite(b.x + b.y)).toBe(true)
  })

  it('no eye takes it for the Tether’s cord', () => {
    const paint = (blocks: { w: number; color: number }[]): Set<number> => new Set(blocks.filter((b) => b.w === 2).map((b) => b.color))
    const cord = paint([...cordBlocks(0, 0, 80, 0, 0, true), ...cordBlocks(0, 0, 80, 0, 0, false)])
    const zap = paint([...at(0), ...at(ZAP_TICKS - 1)])
    for (const eye of Object.keys(EYES)) for (const a of zap) for (const b of cord) expect(apart(a, b, eye), `${eye}: ${a.toString(16)} ${b.toString(16)}`).toBeGreaterThan(10)
  })
})

describe('on the screen', () => {
  const body = (id: number, x: number, y: number): Entity => ({ id, pos: { x, y } }) as Entity
  const leap = (tick: number, x = 5): TickEvents => ({ tick, events: [hit(1, x, 5), shock(2, x + 2, 5, 1)] })
  const drawn = (layer: ZapLayer): boolean => layer.root.children.some((g) => (g as Graphics).bounds.width > 0)

  it('nine ticks of a jump, and it can be asked at any pace', () => {
    const strokes = vi.spyOn(Graphics.prototype, 'fill')
    const layer = new ZapLayer()
    const log = [leap(100)]
    layer.update(log, [], 99)
    expect(drawn(layer)).toBe(false) // it has not happened yet
    layer.update(log, [], 104) // a slow frame: four ticks at once
    expect(drawn(layer)).toBe(true)
    const was = strokes.mock.calls.length
    for (let i = 0; i < 5; i++) layer.update(log, [], 104)
    layer.update(log, [], 105)
    expect(strokes.mock.calls.length).toBe(was) // one shape is one drawing
    layer.update(log, [], 106)
    expect(strokes.mock.calls.length).toBeGreaterThan(was)
    layer.update(log, [], 100 + ZAP_TICKS)
    expect(drawn(layer)).toBe(false)
    strokes.mockRestore()
  })

  it('the lines of a whole evening are drawn with the same few pens', () => {
    const layer = new ZapLayer()
    for (let t = 0; t < 600; t += 3) layer.update([leap(t), leap(t + 1, 9)], [], t + 1)
    expect(layer.root.children.length).toBeLessThanOrEqual(4)
  })

  it('two batches of news with one date, as on a friend’s phone, are two lines', () => {
    const layer = new ZapLayer()
    layer.update([leap(100, 5), leap(100, 20)], [], 100)
    expect(layer.root.children.filter((g) => (g as Graphics).bounds.width > 0)).toHaveLength(2)
  })

  it('a body that fell to it is remembered where it stood', () => {
    const layer = new ZapLayer()
    const log = [{ tick: 100, events: [shock(2, 7, 5, 1)] }]
    layer.update(log, [body(1, 5, 5)], 100)
    layer.update(log, [], 101)
    expect(drawn(layer)).toBe(true)
  })

  it('nothing of another storey', () => {
    const layer = new ZapLayer()
    layer.update([leap(100, 5)], [], 100, (x) => x > 50)
    expect(drawn(layer)).toBe(false)
    layer.update([leap(100, 60)], [], 100, (x) => x > 50)
    expect(drawn(layer)).toBe(true)
  })

  it('a new run begins with a dark screen', () => {
    const layer = new ZapLayer()
    layer.update([leap(5000)], [], 5001)
    layer.update([], [], 3)
    expect(drawn(layer)).toBe(false)
  })

  it('however many stand in the water, a phone draws so many and no more', () => {
    const layer = new ZapLayer()
    const chain = (n: number): SimEvent[] => [hit(0, 2, 5), ...Array.from({ length: n }, (_, i) => shock(i + 1, 2 + (i + 1) * 0.5, 5, i))]
    layer.update([{ tick: 10, events: chain(300) }], [], 10)
    expect(layer.root.children).toHaveLength(MAX_JUMPS)
    // The newest, which are the farthest along.
    expect(Math.min(...layer.root.children.map((g) => (g as Graphics).bounds.minX))).toBeGreaterThan(200 * TILE_PX * 0.5)
  })

  it('fewer pieces, and the same picture', () => {
    const cells = (blocks: { x: number; y: number; w: number; h: number; color: number }[]): Map<string, number> => {
      const on = new Map<string, number>()
      for (const b of blocks) for (let x = b.x; x < b.x + b.w; x++) for (let y = b.y; y < b.y + b.h; y++) on.set(`${x},${y}`, b.color)
      return on
    }
    for (let seed = 0; seed < 40; seed++)
      for (const age of [0, 4, 8]) {
        const all = zapBlocks(100, 100, 100 + ((seed * 37) % 90) - 45, 100 + ((seed * 53) % 90) - 45, seed, age)
        const few = joined(all)
        expect(cells(few)).toEqual(cells(all))
        if (age === 0 && all.length > 60) expect(few.length).toBeLessThan(all.length * 0.75)
      }
  })
})
