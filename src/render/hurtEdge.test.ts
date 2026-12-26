import { Container, type Sprite, Texture } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import { mulberry32 } from '../game/rng'
import { edgeAt, HURT, HurtEdge } from './hurtEdge'
import { type SelfVitals, VIGNETTE_MAX } from './juice'

// Deck Nine keeps one rule for its alarms: they may shout, they may not flicker.

const WELL: SelfVitals = { hpFrac: 0.9, downed: false, dead: false }
const DYING: SelfVitals = { hpFrac: 0.02, downed: false, dead: false }
const [W, H] = [852, 393]

const rig = () => {
  const root = new Container()
  const edge = new HurtEdge(root)
  const sprite = root.children[0] as Sprite
  const frame = (blows = 0, dt = 1 / 60, vitals: SelfVitals | null = WELL, over = false, w = W, h = H): number => {
    edge.update(blows, vitals, over, dt, w, h)
    return sprite.alpha
  }
  return { edge, sprite, frame }
}

/** Times it went visibly paler and then visibly redder again (or the other way
 * about), in the worst second of it. A tenth is what the eye calls a change. */
const worstSecond = (reds: readonly number[], fps: number): number => {
  const turns: number[] = []
  let [lo, hi, going] = [reds[0], reds[0], 0]
  reds.forEach((v, i) => {
    if (going <= 0 && v - lo >= 0.1) [going, hi] = [1, v], turns.push(i)
    else if (going >= 0 && hi - v >= 0.1) [going, lo] = [-1, v], turns.push(i)
    lo = Math.min(lo, v)
    hi = Math.max(hi, v)
  })
  return Math.max(0, ...turns.map((t) => Math.floor(turns.filter((u) => u >= t && u < t + fps).length / 2)))
}

describe('one blow', () => {
  it('shows on the very frame it lands, holds, and lets go inside a second', () => {
    const { frame } = rig()
    expect(frame()).toBe(0)
    expect(frame(1)).toBe(HURT.blow)
    const after = Array.from({ length: 60 }, () => frame())
    const held = Math.floor(HURT.hold * 60) - 1
    expect(after.slice(0, held).every((v) => v === HURT.blow)).toBe(true)
    after.forEach((v, i) => i && expect(v).toBeLessThanOrEqual(after[i - 1]))
    expect(after.at(-1)).toBe(0)
  })

  it('takes the same time to let go on a phone that draws eight frames a second', () => {
    for (const fps of [8, 30, 144]) {
      const { frame } = rig()
      frame(1, 1 / fps)
      let t = 0
      while (frame(0, 1 / fps) > 0) t += 1 / fps
      expect(Math.abs(t - (HURT.hold + HURT.blow / HURT.fade))).toBeLessThanOrEqual(1 / fps + 1e-9)
    }
  })

  it('goes deeper with the next, and no deeper than the cap however many land at once', () => {
    const { frame } = rig()
    const first = frame(1)
    expect(frame(1)).toBeGreaterThan(first)
    expect(frame(40)).toBe(VIGNETTE_MAX)
  })
})

describe('a beating', () => {
  it('is one long red, not a strobe: hit every five ticks, it never dims until they stop', () => {
    const { frame } = rig()
    const reds = Array.from({ length: 180 }, (_, i) => frame(i % 10 === 0 ? 1 : 0))
    reds.forEach((v, i) => i && expect(v).toBeGreaterThanOrEqual(reds[i - 1]))
  })

  it('never blinks more than three times a second, at any rate, on any phone, dying or not', () => {
    for (const fps of [8, 20, 30, 60, 120]) {
      for (const vitals of [WELL, DYING]) {
        for (let gap = 1; gap <= fps * 2; gap++) {
          const { frame } = rig()
          const reds = Array.from({ length: fps * 6 }, (_, i) => frame(i % gap === 0 ? 1 : 0, 1 / fps, vitals))
          expect(worstSecond(reds, fps), `every ${gap} frames at ${fps} a second`).toBeLessThanOrEqual(3)
        }
      }
    }
  })

  it('nor when the blows come as they please', () => {
    const rng = mulberry32(9)
    let most = 0
    for (let run = 0; run < 400; run++) {
      const { frame } = rig()
      const often = rng.next() * 0.3
      const reds = Array.from({ length: 600 }, () => frame(rng.next() < often ? rng.int(1, 3) : 0, 1 / 60, DYING))
      most = Math.max(most, worstSecond(reds, 60))
    }
    expect(most).toBeGreaterThan(0)
    expect(most).toBeLessThanOrEqual(3)
  })

  it('counts a blink as a blink: what it did before does not pass', () => {
    let v = 0
    const before = Array.from({ length: 180 }, (_, i) => (v = Math.max(0, Math.min(0.5, v + (i % 10 === 0 ? 0.35 : 0)) - 1.4 / 60)))
    expect(worstSecond(before, 60)).toBeGreaterThan(4)
  })
})

describe('nearly dead', () => {
  it('beats at the edges once the blow has passed, starting from nothing', () => {
    const { frame } = rig()
    frame(1, 1 / 60, DYING)
    const reds = Array.from({ length: 180 }, () => frame(0, 1 / 60, DYING))
    const calm = reds.findIndex((v) => v < 0.1)
    expect(calm).toBeGreaterThan(HURT.hold * 60)
    const pulse = reds.slice(calm)
    expect(Math.max(...pulse)).toBeGreaterThan(VIGNETTE_MAX * 0.8)
    pulse.forEach((v, i) => i && expect(Math.abs(v - pulse[i - 1])).toBeLessThan(0.1))
  })

  it('a blow on top of a beat is never paler than the beat was', () => {
    for (let wait = 0; wait < 60; wait++) {
      const { frame } = rig()
      let was = 0
      for (let i = 0; i < wait; i++) was = frame(0, 1 / 60, DYING)
      expect(frame(1, 1 / 60, DYING)).toBeGreaterThanOrEqual(was)
    }
  })

  it('the blow that drops you still shows, and then nothing sticks (#52)', () => {
    for (const [vitals, over] of [[{ hpFrac: 0, downed: true, dead: false }, false], [{ hpFrac: 0, downed: false, dead: true }, false], [DYING, true], [null, false]] as const) {
      const { frame } = rig()
      expect(frame(1, 1 / 60, vitals, over)).toBe(HURT.blow)
      for (let i = 0; i < 60; i++) frame(0, 1 / 60, vitals, over)
      for (let i = 0; i < 120; i++) expect(frame(0, 1 / 60, vitals, over)).toBe(0)
    }
  })

  it('turned off, it is gone, and does not come back when it is turned on', () => {
    const { edge, sprite, frame } = rig()
    frame(3)
    edge.clear()
    expect(sprite.alpha).toBe(0)
    expect(frame()).toBe(0)
  })
})

describe('where it is', () => {
  const SCREENS = [[852, 393], [393, 852], [568, 320], [1280, 800], [2560, 1080], [500, 500]] as const

  it('all of it at the edge, and none in the middle half of any screen', () => {
    for (const [w, h] of SCREENS) {
      for (const [x, y] of [[0, h / 2], [w, h / 2], [w / 2, 0], [w / 2, h], [0, 0], [w, h]]) expect(edgeAt(x, y, w, h)).toBe(1)
      for (let x = w * 0.25; x <= w * 0.75; x += w / 40) {
        for (let y = h * 0.25; y <= h * 0.75; y += h / 40) expect(edgeAt(x, y, w, h)).toBe(0)
      }
    }
  })

  it('falls away smoothly, as wide at the sides as along the top', () => {
    for (const [w, h] of SCREENS) {
      for (let d = 1; d < Math.min(w, h) / 2; d++) {
        const [side, top] = [edgeAt(d, h / 2, w, h), edgeAt(w / 2, d, w, h)]
        expect(side).toBeCloseTo(top, 9)
        expect(side).toBeLessThanOrEqual(edgeAt(d - 1, h / 2, w, h))
      }
    }
  })

  it('covers the screen exactly, and is drawn again only when the shape of it changes', () => {
    const { sprite, frame } = rig()
    frame(1)
    const first = sprite.texture
    expect([sprite.width, sprite.height].map(Math.round)).toEqual([W, H])
    frame(1, 1 / 60, WELL, false, W * 2, H * 2)
    expect(sprite.texture).toBe(first)
    expect([sprite.width, sprite.height].map(Math.round)).toEqual([W * 2, H * 2])
    frame(1, 1 / 60, WELL, false, H, W)
    expect(sprite.texture).not.toBe(first)
    expect(first.destroyed).toBe(true)
    expect(Texture.EMPTY.destroyed).toBe(false)
    expect([sprite.width, sprite.height].map(Math.round)).toEqual([H, W])
  })

  it('survives a screen that is not there yet', () => {
    const { sprite, frame } = rig()
    for (const [w, h] of [[0, 0], [1, 400], [0, 300]]) frame(1, 1 / 60, WELL, false, w, h)
    frame(1)
    expect([sprite.width, sprite.height].map(Math.round)).toEqual([W, H])
  })
})
