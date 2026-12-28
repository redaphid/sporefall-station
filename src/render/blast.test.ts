// @vitest-environment happy-dom
//
// The promise a blast makes: what you see is what hurts. Its first pictures reach
// the damage radius all the way round and never a pixel past it, whatever went off;
// people are drawn on top of it; a run of them does not strobe; and everybody in
// the room is shown the same one.

import { Container, type Sprite } from 'pixi.js'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { coopRig, FRAME } from '../app/earshotTestkit'
import { defaultSettings, saveSettings } from '../app/settings'
import { detonate } from '../game/systems/combat'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import type { SimEvent } from '../game/types'
import { spawnNpc } from '../game/populate'
import { walledRoom, worldFromRows } from '../game/testkit'
import { TILE_PX } from './art'
import { BLAST, blastFrame, BlastLayer, blastPicture, blastSize, blastTones } from './blast'
import { blastTint } from './bulletVisuals'
import { bakeClip, type ClipFrame, type Half } from './cellClips'
import { specsForEvents } from './distortion'
import { BLAST_WASH, tintForEvent } from './juice'

vi.mock('pixi.js', async (load) => (await import('./rendererTestkit')).fakePixi(await load()))
vi.mock('./themeLoader', async () => (await import('./rendererTestkit')).fakeThemeLoader)

let createRenderer: typeof import('./renderer').createRenderer
beforeAll(async () => {
  history.replaceState(null, '', '?fx=off')
  ;({ createRenderer } = await import('./renderer'))
})
afterEach(() => localStorage.clear())

const HALVES: Half[] = ['behind', 'front']
const LEVELS = BLAST.sizes.map((_, i) => i)
const FRAMES = BLAST.at.map((_, i) => i)
/** Smoke is what is left of it; everything else is still going off. */
const isHot = (tone: number): boolean => tone > 3

/** Both halves of a picture, laid over one another as the game does. */
const whole = (level: number, f: number): ClipFrame => {
  const [back, front] = HALVES.map((h) => blastFrame(level, f, h))
  return { ...back, tones: back.tones.map((t, i) => front.tones[i] || t) }
}
/** The furthest pixel that passes, in each of `n` directions, as a share of the radius. */
const reach = ({ w, h, midX, midY, tones }: ClipFrame, passes: (tone: number) => boolean, n = 24): number[] => {
  const far = new Array<number>(n).fill(0)
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (tones[i] === 0 || !passes(tones[i])) continue
      const [dx, dy] = [x + 0.5 - midX, y + 0.5 - midY]
      const way = Math.floor(((Math.atan2(dy, dx) / (Math.PI * 2) + 1) % 1) * n)
      far[way] = Math.max(far[way], Math.hypot(dx, dy) / midX)
    }
  }
  return far
}
const share = (f: ClipFrame, passes: (tone: number) => boolean): number => f.tones.filter((t) => t > 0 && passes(t)).length / (Math.PI * f.midX ** 2)

describe('the pictures: as big as it hurts', () => {
  it.each(LEVELS)('size %i: no picture of it ever has a pixel outside the radius', (level) => {
    for (const f of FRAMES) expect(Math.max(...reach(whole(level, f), () => true)), `picture ${f}`).toBeLessThanOrEqual(1)
  })

  it.each(LEVELS)('size %i: while the blow lands, it burns out to the edge all the way round', (level) => {
    expect(Math.min(...reach(whole(level, 0), isHot))).toBeGreaterThan(0.97)
    for (const f of [1, 2, 3]) expect(Math.min(...reach(whole(level, f), isHot)), `picture ${f}`).toBeGreaterThan(0.85)
  })

  it.each(LEVELS)('size %i: fire first, then smoke, then the floor', (level) => {
    const hot = FRAMES.map((f) => share(whole(level, f), isHot))
    const any = FRAMES.map((f) => share(whole(level, f), () => true))
    expect(hot[0]).toBeGreaterThan(0.9)
    expect(hot[FRAMES.length - 1]).toBeLessThan(0.05)
    expect(any[FRAMES.length - 1]).toBeLessThan(0.25)
    for (const f of FRAMES.slice(2)) expect(hot[f], `picture ${f}`).toBeLessThanOrEqual(hot[f - 1] + 0.02)
  })

  it('the middle clears before the edge: the first thing you get back is who is standing', () => {
    for (const level of LEVELS) {
      const { w, tones } = whole(level, BLAST.at.indexOf(7))
      const R = w / 2
      const bare = (from: number, to: number): number => {
        let [seen, all] = [0, 0]
        for (let y = 0, i = 0; y < w; y++) {
          for (let x = 0; x < w; x++, i++) {
            const d = Math.hypot(x + 0.5 - R, y + 0.5 - R) / R
            if (d < from || d >= to) continue
            all++
            if (!isHot(tones[i])) seen++
          }
        }
        return seen / all
      }
      expect(bare(0, 0.4)).toBeGreaterThan(bare(0.5, 0.9))
    }
  })

  it('is the same picture every time it is drawn', () => {
    for (const level of LEVELS) for (const f of FRAMES) for (const h of HALVES) expect(blastFrame(level, f, h)).toEqual(blastFrame(level, f, h))
  })

  it('white is a spark at the heart, never a screenful', () => {
    for (const level of LEVELS) for (const f of FRAMES) expect(share(whole(level, f), (t) => t === 8), `${level}/${f}`).toBeLessThan(0.2)
  })

  it('a half with nothing in it is still a picture, of the same size and with nothing in it', () => {
    const empty = blastFrame(1, 0, 'front')
    expect(empty.tones.every((t) => t === 0)).toBe(true)
    const t = bakeClip(empty, BLAST.tones, 'blast')
    expect([t.orig.width, t.orig.height]).toEqual([empty.w, empty.h])
    expect([...((t.source as unknown as { resource: Uint8Array }).resource)]).toEqual([0, 0, 0, 0])
  })
})

describe('which picture, and from which size', () => {
  it('goes through them in order, holds the last, and is over when it says', () => {
    const shown = Array.from({ length: BLAST.over + 3 }, (_, t) => blastPicture(t))
    expect(shown.slice(BLAST.over)).toEqual([-1, -1, -1])
    expect([...new Set(shown.slice(0, BLAST.over))]).toEqual(FRAMES)
    expect(shown.slice(0, BLAST.over)).toEqual([...shown.slice(0, BLAST.over)].sort((a, b) => a - b))
  })

  it('a clock that runs a little behind shows the first, not nothing', () => {
    expect(blastPicture(-1)).toBe(0)
    expect(blastPicture(-0.001)).toBe(0)
  })

  it.each([[0.01, 0], [1.1, 0], [1.6, 0], [1.8, 1], [2.2, 1], [2.4, 1], [9, 1]])('a blast of %f tiles is drawn from size %i', (radius, size) => {
    expect(blastSize(radius)).toBe(size)
  })
})

describe('the colour of what it carries', () => {
  const light = (c: number): number => 0.2126 * ((c >> 16) & 255) + 0.7152 * ((c >> 8) & 255) + 0.0722 * (c & 255)

  it('is amber when it carries nothing', () => expect(blastTones()).toBe(BLAST.tones))

  it.each(['frost', 'incendiary', 'shock'] as const)('%s: a tone for a tone, dark to white-hot, round its own colour', (element) => {
    const own = blastTint(element)!
    const tones = blastTones(own)
    expect(tones).toHaveLength(BLAST.tones.length)
    expect(tones[6]).toBe(own)
    const heat = tones.slice(4, 9).map(light)
    expect(heat).toEqual([...heat].sort((a, b) => a - b))
    for (const c of tones) expect(c).toBe(c & 0xffffff)
  })
})

/** A layer on a stage of its own, and what is on that stage. */
const stage = () => {
  const root = new Container()
  const layer = new BlastLayer(root)
  const sprites = (): Sprite[] => root.children as Sprite[]
  return { root, layer, sprites }
}
const edgeOf = (s: Sprite): number => (Math.abs(s.scale.x) * s.texture.orig.width) / 2 / TILE_PX

describe('a blast on the floor', () => {
  it.each([1.1, 1.6, 1.7, 1.8, 2, 2.2, 2.4, 3.1])('of %f tiles is drawn %f tiles wide each way, for as long as it lasts', (radius) => {
    const { layer, sprites } = stage()
    layer.spawn(5.3, 6.7, radius, 100)
    for (let t = 100; t < 100 + BLAST.over; t++) {
      layer.update(t, false)
      expect(sprites()).toHaveLength(2)
      for (const s of sprites()) {
        expect(edgeOf(s)).toBeCloseTo(radius, 6)
        expect(Math.abs(s.scale.y)).toBeCloseTo(Math.abs(s.scale.x), 9)
        expect([s.x, s.y]).toEqual([Math.round(5.3 * TILE_PX), Math.round(6.7 * TILE_PX)])
      }
    }
    layer.update(100 + BLAST.over, false)
    expect(sprites()).toEqual([])
  })

  it('lies under everybody it can reach but those on its near side, who it laps round', () => {
    const { layer, sprites } = stage()
    layer.spawn(5, 6, 2, 0)
    const [behind, front] = sprites().map((s) => s.zIndex)
    expect(behind).toBe(4)
    expect(front).toBe(7)
  })

  it.each([0, -1, NaN])('of %f tiles is none at all', (radius) => {
    const { layer, sprites } = stage()
    layer.spawn(5, 6, radius, 0)
    expect(sprites()).toEqual([])
  })

  it('is held on its first picture for as long as the world is, and then goes on from there', () => {
    const [held, free] = [stage(), stage()]
    held.layer.spawn(5, 6, 2, 10)
    free.layer.spawn(5, 6, 2, 10)
    const first = held.sprites()[0].texture
    for (const t of [10, 11, 13, 14]) {
      held.layer.hold(t)
      expect(held.sprites()[0].texture).toBe(first)
    }
    for (let age = 0; age <= BLAST.over; age++) {
      held.layer.update(14 + age, false)
      free.layer.update(10 + age, false)
      expect(held.sprites().map((s) => s.texture), `age ${age}`).toEqual(free.sprites().map((s) => s.texture))
    }
    expect(held.sprites()).toEqual([])
  })

  it('goes with the floor it was on', () => {
    const { layer, sprites } = stage()
    layer.spawn(5, 6, 2, 900)
    layer.update(901, false)
    layer.update(3, true)
    expect(sprites()).toEqual([])
    // And the next floor's first blast is a bright one, whatever the last one saw.
    layer.spawn(5, 6, 2, 4)
    expect(sprites().map((s) => s.tint)).toEqual([0xffffff, 0xffffff])
  })

  it('leaves what else is on the stage alone', () => {
    const { root, layer } = stage()
    const crate = root.addChild(new Container())
    layer.spawn(5, 6, 2, 0)
    layer.update(BLAST.over, false)
    expect(root.children).toEqual([crate])
  })
})

describe('ten in a row', () => {
  /** Spawn one at each of these ticks; which of them burned bright. */
  const bright = (ticks: number[]): boolean[] => {
    const { layer, sprites } = stage()
    return ticks.map((t) => {
      const before = new Set(sprites())
      layer.spawn(5, 6, 2, t)
      return sprites().filter((s) => !before.has(s)).every((s) => s.tint === 0xffffff)
    })
  }

  it('no second of it has more than two bright ones, however they fall', () => {
    for (const gap of [0, 1, 3, 7, 11, 16, 29]) {
      const ticks = Array.from({ length: 24 }, (_, i) => 50 + i * gap)
      const lit = ticks.filter((_, i) => bright(ticks)[i])
      expect(lit.length, `every ${gap}`).toBeGreaterThanOrEqual(2)
      for (const t of lit) expect(lit.filter((o) => o >= t && o < t + BLAST.per).length, `every ${gap}, from ${t}`).toBeLessThanOrEqual(BLAST.bright)
    }
  })

  it('and the ones that burn low are as wide as the rest', () => {
    const { layer, sprites } = stage()
    for (let i = 0; i < 6; i++) layer.spawn(5, 6, 1.8, 0)
    for (const s of sprites()) expect(edgeOf(s)).toBeCloseTo(1.8, 6)
    expect(sprites().filter((s) => s.tint === BLAST.low)).toHaveLength(8)
  })

  it('blasts a second or more apart are each a bright one', () => {
    expect(bright([0, 30, 60, 90, 120])).toEqual([true, true, true, true, true])
  })

  it('a blast lights the walls, and no longer the whole screen', () => {
    const wash = tintForEvent({ type: 'explosion', x: 1, y: 1, radius: 2.4 })
    expect(wash).toEqual({ warm: BLAST_WASH, cold: 0 })
    expect(tintForEvent({ type: 'explosion', x: 1, y: 1, radius: 2.4, element: 'frost' })).toEqual({ warm: 0, cold: BLAST_WASH })
    expect(BLAST_WASH).toBeLessThanOrEqual(0.25)
  })
})

describe('what the sim says went off is what is drawn', () => {
  /** Whether a blast at (6.5, 5.5) hurts somebody whose near side is `gap` tiles
   * outside the picture of it, off to the side at `angle`. */
  const hurtAt = (radius: number, gap: number, angle: number): boolean => {
    const w = worldFromRows(walledRoom(16, 11))
    const e = spawnNpc(w, 'mutant', 0, 0)
    const away = radius + gap + e.radius
    e.pos = { x: 6.5 + Math.cos(angle) * away, y: 5.5 + Math.sin(angle) * away }
    const back = deserializeWorld(serializeWorld(w))
    const hp = back.byId.get(e.id)!.health!.hp
    detonate(back, 6.5, 5.5, radius, 10, -1)
    const body = back.byId.get(e.id)
    return !body || body.dead === true || body.health!.hp < hp
  }

  it.each([1.1, 1.6, 1.8, 2.2, 2.4])('a blast of %f hurts whoever the picture touches, and nobody it does not', (radius) => {
    for (const angle of [0, 1, 2, 3, 4, 5, 6]) {
      expect(hurtAt(radius, -0.02, angle), `touched, at ${angle}`).toBe(true)
      expect(hurtAt(radius, 0.02, angle), `missed, at ${angle}`).toBe(false)
    }
  })

  it('the glow of it is out before the smoke, and no wider than it hurts', () => {
    const bloom = specsForEvents([{ type: 'explosion', x: 1, y: 1, radius: 2 }], 0).find((s) => s.kind === 'bloom')!
    expect(bloom.radius).toBeLessThanOrEqual(2)
    expect(bloom.life).toBeLessThan(BLAST.at[BLAST.at.length - 2])
  })
})

describe('in the real renderer, on two phones', () => {
  const all = (root: Container): Container[] => [root, ...root.children.flatMap((c) => all(c as Container))]
  const blasts = (root: Container): Sprite[] => all(root).filter((c) => (c as Sprite).texture?.label === 'blast') as Sprite[]
  const seen = (s: Sprite) => ({ x: s.x, y: s.y, z: s.zIndex, edge: Number(edgeOf(s).toFixed(6)), mirrored: s.scale.x < 0, tint: s.tint })

  const room = async (quality: 'off' | 'low' | 'high') => {
    saveSettings({ ...defaultSettings(), effectsQuality: quality })
    const rig = await coopRig({ makeWorld: () => worldFromRows(walledRoom(14, 11)) })
    const eye = async (d: typeof rig.host) => {
      const { app, ...renderer } = await createRenderer(document.body)
      let level: unknown
      const frames: ReturnType<typeof seen>[][] = []
      d.readers.push((view) => {
        if (level !== view.level) renderer.setLevel((level = view.level))
        renderer.draw(view, 0, FRAME)
        frames.push(blasts(app.stage).map(seen))
      })
      return frames
    }
    return { rig, host: await eye(rig.host), guest: await eye(rig.guest) }
  }
  let boom: SimEvent[]
  beforeEach(() => {
    boom = [
      { type: 'explosion', x: 4.25, y: 5.5, radius: 1.8 },
      { type: 'explosion', x: 8.5, y: 4.75, radius: 2.4, element: 'frost' },
      { type: 'explosion', x: 6.5, y: 7.5, radius: 1.1 },
    ]
  })

  it.each(['off', 'low', 'high'] as const)('with effects %s: the friend is shown the same blasts, in the same places, at the same size', async (quality) => {
    const { rig, host, guest } = await room(quality)
    await rig.play({ frames: 120, before: (i) => i === 40 && boom.forEach((e) => rig.ring(e)) })
    const most = (frames: ReturnType<typeof seen>[][]) => frames.reduce((a, b) => (b.length > a.length ? b : a), [])
    expect(most(host)).toHaveLength(6)
    expect(most(guest)).toEqual(most(host))
    expect(most(host).map((s) => s.edge)).toEqual([1.8, 1.8, 2.4, 2.4, 1.1, 1.1])
    // All over, and nothing left on either floor.
    expect(host[host.length - 1]).toEqual([])
    expect(guest[guest.length - 1]).toEqual([])
  })

  it('a blast is never on the pack’s old effects layer as well', async () => {
    const { rig, host } = await room('off')
    await rig.play({ frames: 60, before: (i) => i === 20 && rig.ring(boom[0]) })
    expect(Math.max(...host.map((f) => f.length))).toBe(2)
  })
})
