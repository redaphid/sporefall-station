// The steam puff (#147): the pure model the renderer draws, and the layer that
// draws it. What it looks like is reviewed by eye (the zoom sheet in the PR);
// what is pinned here is that it is the same cloud on every device, that a slow
// frame cannot swallow it, and that it is over when it says it is over.

import type { Sprite } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import { createEventLog, EVENT_LOG_TICKS, type TickEvents } from '../app/eventLog'
import { makeEntity } from '../game/entity'
import { STEAM_GAP_TICKS } from '../game/systems/statusFx'
import type { SimEvent } from '../game/types'
import { charFootPx } from './anim'
import { ARCHETYPE_SCALE, CHAR_PX, TILE_PX } from './art'
import { MAX_PUFFS, STEAM, STEAM_TICKS, steamFrame, SteamLayer, steamPuffs, type SteamFrame } from './steamPuff'

const steam = (id = 42, x = 6.5, y = 4.5): SimEvent => ({ type: 'steam', x, y, entityId: id })

const clip = (seed: number): SteamFrame[] => Array.from({ length: STEAM.frames }, (_, f) => steamFrame(seed, f))
const DROP = STEAM.tones.length - 1
const area = (f: SteamFrame): number => f.tones.reduce((n, t) => n + (t ? 1 : 0), 0)
/** Mean height of the vapour above the feet, steam pixels. The flung water is
 * left out: it falls, so it would muddy "does it rise". */
const height = (f: SteamFrame): number => {
  let n = 0
  let sum = 0
  f.tones.forEach((t, i) => {
    if (t === 0 || t === DROP) return
    n++
    sum -= f.top + Math.floor(i / f.w)
  })
  return sum / n
}

describe.each(STEAM.seeds.map((seed) => [seed]))('cloud %i', (seed) => {
  const frames = clip(seed)

  it('is a pure function of its seed and frame: the same boil on every phone', () => {
    expect(clip(seed)).toEqual(frames)
  })

  it('is there on the very first frame, swells over the body, and thins to nothing', () => {
    const areas = frames.map(area)
    const peak = Math.max(...areas)
    // Against the character canvas, which a sprite fills about 40% of: big enough
    // to read at 1x, never so big that it buries the body it comes off.
    const canvas = (CHAR_PX / STEAM.px) ** 2
    expect(areas[0]).toBeGreaterThan(canvas * 0.08)
    expect(areas.indexOf(peak)).toBeLessThan(STEAM.frames * 0.6)
    expect(peak).toBeGreaterThan(canvas * 0.2)
    expect(peak).toBeLessThan(canvas * 0.45)
    expect(areas.at(-1)).toBeLessThan(peak * 0.1)
  })

  it('rises, every frame of the way up', () => {
    const hs = frames.slice(0, 9).map(height)
    for (let f = 1; f < hs.length; f++) expect(hs[f], `frame ${f}`).toBeGreaterThan(hs[f - 1])
  })

  it('keeps to its canvas: no billow is sliced off at an edge', () => {
    for (const f of frames) {
      const edge = (i: number): boolean => i % f.w === 0 || i % f.w === f.w - 1 || i < f.w
      expect(f.tones.some((t, i) => t !== 0 && edge(i))).toBe(false)
    }
  })
})

describe('the cloud', () => {
  it('has several looks', () => {
    expect(new Set(STEAM.seeds.map((s) => steamFrame(s, 4).tones.join(''))).size).toBe(STEAM.seeds.length)
  })

  it('is pale and near colourless: not frost (blue), not spores (green), not smoke (dark)', () => {
    for (const c of STEAM.tones.slice(1, DROP)) {
      const [r, g, b] = [(c >> 16) & 255, (c >> 8) & 255, c & 255]
      expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(48)
      expect(Math.min(r, g, b)).toBeGreaterThan(120)
    }
  })
})

describe('reading the event log', () => {
  it('outlives any puff, so no frame has to catch the event on its own tick', () => {
    expect(STEAM_TICKS).toBeLessThan(EVENT_LOG_TICKS)
    const log = createEventLog()
    log.afterTick(100, [steam()])
    for (let t = 101; t <= 107; t++) log.afterTick(t, []) // one long frame ran seven ticks
    expect(steamPuffs(log.entries, 107)).toMatchObject([{ x: 6.5, y: 4.5, id: 42, at: 100 }])
    expect(steamPuffs(log.entries, 100 + STEAM_TICKS - 1)).toHaveLength(1)
    expect(steamPuffs(log.entries, 100 + STEAM_TICKS)).toEqual([])
  })

  it('every device picks the same cloud for a puff, and a crowd does not boil as twins', () => {
    // Spawned together, so ids run on; doused by the same tide on the same tick.
    const crowd = [{ tick: 100, events: Array.from({ length: 12 }, (_, i) => steam(i)) }]
    const picks = steamPuffs(crowd, 101).map((p) => p.variant)
    expect(steamPuffs(crowd, 110).map((p) => p.variant)).toEqual(picks)
    expect(picks.every((v) => v in STEAM.seeds)).toBe(true)
    for (let i = 1; i < picks.length; i++) expect(picks[i], `body ${i}`).not.toBe(picks[i - 1])
  })

  it('a body boiling on the spot never puffs the same cloud twice running', () => {
    const boil = Array.from({ length: 20 }, (_, i) => ({ tick: 7 + i * STEAM_GAP_TICKS, events: [steam()] }))
    const picks = boil.map((e) => steamPuffs([e], e.tick)[0].variant)
    for (let i = 1; i < picks.length; i++) expect(picks[i], `puff ${i}`).not.toBe(picks[i - 1])
  })

  it('a client that drained events on two frames of one tick shows both', () => {
    const log = createEventLog()
    log.frame(100, [steam(1)])
    log.frame(100, [steam(2)])
    expect(steamPuffs(log.entries, 101).map((p) => p.id)).toEqual([1, 2])
  })

  it('the tide or a roll putting a burn out puffs too; nothing else does', () => {
    const events: SimEvent[] = [
      { type: 'burnDoused', x: 1, y: 1, entityId: 7, remainingTicks: 90 },
      { type: 'hit', x: 1, y: 1, targetId: 8, amount: 3 },
      { type: 'shock', x: 1, y: 1, targetId: 9 },
      { type: 'shatter', x: 1, y: 1, entityId: 10 },
    ]
    expect(steamPuffs([{ tick: 5, events }], 6).map((p) => p.id)).toEqual([7])
  })

  it('ignores the future (a rewound view), a broken clock, and other storeys', () => {
    const log: TickEvents[] = [{ tick: 50, events: [steam(1, 6.5)] }, { tick: 50, events: [steam(2, 86.5)] }]
    for (const t of [49, -1, NaN, Infinity]) expect(steamPuffs(log, t), `t = ${t}`).toEqual([])
    expect(steamPuffs(log, 51, (x) => x < 80).map((p) => p.id)).toEqual([1])
  })

  it('caps a whole raid boiling at once, keeping the newest', () => {
    const log: TickEvents[] = Array.from({ length: 5 }, (_, i) => ({
      tick: 10 + i,
      events: Array.from({ length: MAX_PUFFS }, (_, k) => steam(i * 100 + k)),
    }))
    const puffs = steamPuffs(log, 15)
    expect(puffs).toHaveLength(MAX_PUFFS)
    expect(puffs.every((p) => p.at === 14)).toBe(true)
  })
})

describe('the layer', () => {
  const shown = (layer: SteamLayer): Sprite[] => (layer.root.children as Sprite[]).filter((s) => s.visible)
  const log = [{ tick: 100, events: [steam()] }]

  it('shows one sprite per live puff, on the body, and hides it when the puff is over', () => {
    const layer = new SteamLayer()
    layer.update([], [], 99)
    expect(shown(layer)).toHaveLength(0)
    layer.update(log, [], 108)
    const [s] = shown(layer)
    // Centred on the body, with the feet line `top` rows down the canvas.
    const { left, top, w } = steamFrame(STEAM.seeds[0], 4)
    expect(s.position.x + (w * STEAM.px) / 2).toBeCloseTo(6.5 * TILE_PX, 0)
    expect(s.position.x - left * STEAM.px).toBe(6.5 * TILE_PX)
    expect(s.position.y - top * STEAM.px).toBe(charFootPx(4.5, TILE_PX))
    layer.update(log, [], 100 + STEAM_TICKS)
    expect(shown(layer)).toHaveLength(0)
  })

  it('plays every frame of the clip in order, two ticks each', () => {
    const layer = new SteamLayer()
    const seen = Array.from({ length: STEAM_TICKS }, (_, k) => {
      layer.update(log, [], 100 + k)
      return shown(layer)[0].texture.uid
    })
    for (let k = 0; k < STEAM_TICKS; k += 2) expect(seen[k + 1]).toBe(seen[k])
    expect(new Set(seen).size).toBe(STEAM.frames)
  })

  it('draws a frame once and keeps it: a second boil makes no new textures', () => {
    const layer = new SteamLayer()
    const run = (at: number): number[] =>
      Array.from({ length: STEAM_TICKS }, (_, k) => {
        layer.update([{ tick: at, events: STEAM.seeds.map((_, i) => steam(i * 7)) }], [], at + k)
        return shown(layer).map((s) => s.texture.uid)
      }).flat()
    const all = new Set([...run(100), ...run(200), ...run(300)])
    expect(all.size).toBeLessThanOrEqual(STEAM.seeds.length * STEAM.frames)
    expect(layer.root.children).toHaveLength(STEAM.seeds.length) // pooled, not leaked
  })

  it('sizes the cloud to the bulk its body is drawn at: a boss boils off a bigger one', () => {
    const layer = new SteamLayer()
    const boss = makeEntity('npc', 'boss', 6.5, 4.5, 0.35)
    boss.id = 42
    layer.update(log, [boss], 108)
    const [s] = shown(layer)
    expect(s.scale.x).toBe(STEAM.px * ARCHETYPE_SCALE.boss)
    expect(s.position.y - steamFrame(STEAM.seeds[0], 4).top * s.scale.y).toBe(charFootPx(4.5, TILE_PX))
  })
})
