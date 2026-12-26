import { Container, type Sprite, Texture } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import { mulberry32 } from '../game/rng'
import type { SimEvent } from '../game/types'
import { edgeAt, grainOf, healthLost, HURT, HurtEdge, shareOf } from './hurtEdge'
import { type SelfVitals, VIGNETTE_MAX } from './juice'

// Deck Nine keeps two rules for its alarms: they may shout but not flicker, and
// nobody rings the big bell for a stubbed toe.

const WELL: SelfVitals = { hpFrac: 0.9, downed: false, dead: false }
const DYING: SelfVitals = { hpFrac: 0.02, downed: false, dead: false }
/** A blow that takes a quarter of what you had, and the red it earns. */
const BLOW = 0.25
const redOf = (share: number): number => Math.min(VIGNETTE_MAX, (VIGNETTE_MAX * share) / HURT.dire)
/** A very small phone: most of these are about when, not where. */
const [W, H] = [80, 40]

const rig = () => {
  const root = new Container()
  const edge = new HurtEdge(root)
  const sprite = root.children[0] as Sprite
  const frame = (share = 0, dt = 1 / 60, vitals: SelfVitals | null = WELL, over = false, w = W, h = H): number => {
    edge.update(share, vitals, over, dt, w, h)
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
    const up = going <= 0 && v - lo >= 0.1
    if (up || (going >= 0 && hi - v >= 0.1)) {
      going = up ? 1 : -1
      lo = hi = v
      turns.push(i)
    }
    lo = Math.min(lo, v)
    hi = Math.max(hi, v)
  })
  return Math.max(0, ...turns.map((t) => Math.floor(turns.filter((u) => u >= t && u < t + fps).length / 2)))
}

describe('one blow', () => {
  it('shows on the very frame it lands, holds, and lets go inside a second', () => {
    const { frame } = rig()
    expect(frame()).toBe(0)
    expect(frame(BLOW)).toBeCloseTo(redOf(BLOW), 9)
    const after = Array.from({ length: 60 }, () => frame())
    const held = Math.floor(HURT.hold * 60) - 1
    expect(Math.min(...after.slice(0, held))).toBeGreaterThan(redOf(BLOW) - 0.1)
    expect(after[held + 9]).toBeLessThan(redOf(BLOW) - 0.3)
    after.forEach((v, i) => i && expect(v).toBeLessThanOrEqual(after[i - 1]))
    expect(after.at(-1)).toBe(0)
  })

  it('takes the same time to let go on a phone that draws eight frames a second', () => {
    for (const fps of [8, 30, 144]) {
      const { frame } = rig()
      frame(BLOW, 1 / fps)
      let t = 0
      while (frame(0, 1 / fps) > 0) t += 1 / fps
      expect(Math.abs(t - (HURT.hold + (redOf(BLOW) - HURT.hold * HURT.ease) / HURT.fade))).toBeLessThanOrEqual(1 / fps + 1e-9)
    }
  })

  it('goes deeper with the next, and no deeper than the cap however many land at once', () => {
    const { frame } = rig()
    const first = frame(0.1)
    expect(frame(0.1)).toBeCloseTo(2 * first, 9)
    expect(frame(1)).toBe(VIGNETTE_MAX)
  })
})

describe('as deep as what it took', () => {
  const once = (share: number, vitals: SelfVitals = WELL): number => rig().frame(share, 1 / 60, vitals)

  it('barely there for a scratch, and as red as it gets for half of all you had', () => {
    for (const share of [0.005, 0.02, 0.05]) {
      expect(once(share)).toBeGreaterThan(0)
      expect(once(share)).toBeLessThan(0.1)
    }
    expect(once(0.2)).toBeGreaterThan(0.3)
    expect(once(0.5)).toBe(VIGNETTE_MAX)
    let was = 0
    for (let share = 0.01; share <= 1; share += 0.01) {
      expect(once(share)).toBeGreaterThanOrEqual(was)
      was = once(share)
    }
  })

  it('the same bite is redder the less you have left', () => {
    const left = [240, 120, 60, 20, 0].map((hp) => once(shareOf(8, hp)))
    left.forEach((v, i) => i && expect(v).toBeGreaterThan(left[i - 1]))
    expect(left[0]).toBeLessThan(0.1)
    expect(left.at(-1)).toBe(VIGNETTE_MAX)
  })

  it('a minute of scratches on somebody who heals never gets loud', () => {
    // Floor eleven: eight points off two hundred and forty, three times a second.
    const { frame } = rig()
    const reds = Array.from({ length: 3600 }, (_, i) => frame(i % 20 === 0 ? shareOf(8, 232) : 0))
    expect(Math.max(...reds)).toBeLessThan(0.15)
  })

  it('but a beating does: a tenth of you three times a second is as red as it gets', () => {
    const { frame } = rig()
    const reds = Array.from({ length: 180 }, (_, i) => frame(i % 20 === 0 ? 0.1 : 0))
    expect(Math.max(...reds)).toBe(VIGNETTE_MAX)
  })

  it('nearly dead, the smallest scratch shows as plainly as the pulse would have', () => {
    const pulse = rig()
    const peak = Math.max(...Array.from({ length: 120 }, () => pulse.frame(0, 1 / 60, DYING)))
    expect(once(0.001, DYING)).toBeCloseTo(peak, 2)
    // And a drizzle of them does not keep the pulse from being seen.
    const { frame } = rig()
    const reds = Array.from({ length: 300 }, (_, i) => frame(i % 9 === 0 ? 0.001 : 0, 1 / 60, DYING))
    expect(Math.min(...reds)).toBeGreaterThan(peak - 0.1)
  })

  it('reads what a blow cost from the event, and nothing from events that cost nothing', () => {
    const at = { x: 0, y: 0 }
    const cost = (ev: SimEvent): number => healthLost(ev)
    expect(cost({ type: 'hit', ...at, targetId: 1, amount: 22 })).toBe(22)
    expect(cost({ type: 'hit', ...at, targetId: 1, amount: 22, took: 3 })).toBe(3)
    expect(cost({ type: 'hit', ...at, targetId: 1, amount: 0 })).toBe(0)
    expect(cost({ type: 'shock', ...at, targetId: 1, amount: 20 })).toBe(20)
    expect(cost({ type: 'shock', ...at, targetId: 1 })).toBe(0)
    expect(cost({ type: 'death', ...at, entityId: 1 })).toBeGreaterThan(0)
    expect(cost({ type: 'explosion', ...at, radius: 2 })).toBe(0)
  })

  it('is a share whatever it is told', () => {
    expect(shareOf(30, 90)).toBe(0.25)
    expect(shareOf(0.1, 0)).toBe(1)
    expect(shareOf(5, -3)).toBe(1)
    for (const lost of [0, -4, Number.NaN]) expect(shareOf(lost, 50)).toBe(0)
    expect(shareOf(0, 0)).toBe(0)
  })
})

describe('a beating', () => {
  it('is one long red, not a strobe: hit every five ticks, it never dims until they stop', () => {
    for (const share of [0.05, 0.1, BLOW, 1]) {
      const { frame } = rig()
      const reds = Array.from({ length: 180 }, (_, i) => frame(i % 10 === 0 ? share : 0))
      let most = 0
      for (const v of reds) expect((most = Math.max(most, v)) - v).toBeLessThan(0.05)
    }
  })

  it('never blinks more than three times a second, at any rate, on any phone, dying or not', () => {
    for (const fps of [8, 20, 30, 60, 120]) {
      for (const vitals of [WELL, DYING]) {
        for (const share of [0.03, 0.07, 0.15, BLOW, 1]) {
          for (let gap = 1; gap <= fps * 2; gap++) {
            const { frame } = rig()
            const reds = Array.from({ length: fps * 6 }, (_, i) => frame(i % gap === 0 ? share : 0, 1 / fps, vitals))
            expect(worstSecond(reds, fps), `${share} every ${gap} frames at ${fps} a second`).toBeLessThanOrEqual(3)
          }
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
      const [vitals, worst] = run % 2 ? [WELL, 1] : [DYING, rng.next()]
      const reds = Array.from({ length: 600 }, () => frame(rng.next() < often ? worst * rng.next() ** 2 : 0, 1 / 60, vitals))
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
      expect(frame(1, 1 / 60, vitals, over)).toBe(VIGNETTE_MAX)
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

  it('covers every screen to its last pixel, in whole pixels of its own', () => {
    for (const [w, h] of [...SCREENS, [853, 391], [1, 400]] as const) {
      const { sprite, frame } = rig()
      frame(1, 1 / 60, WELL, false, w, h)
      const grain = grainOf(w, h)
      expect(sprite.scale.x).toBe(grain)
      expect(sprite.width - w).toBeGreaterThanOrEqual(0)
      expect(sprite.width - w).toBeLessThan(grain)
      expect(sprite.height - h).toBeGreaterThanOrEqual(0)
      expect(sprite.height - h).toBeLessThan(grain)
    }
  })

  it('is three tones and a screen between them: solid at the edge, nothing in the middle', () => {
    for (const [w, h] of SCREENS) {
      const { sprite, frame } = rig()
      frame(1, 1 / 60, WELL, false, w, h)
      const { width, height, resource } = sprite.texture.source as unknown as { width: number; height: number; resource: Uint8Array }
      const tones = new Set<number>()
      let wrong = 0
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const v = resource[(y * width + x) * 4 + 3]
          tones.add(v)
          if ((x === 0 || y === 0) && v < 170) wrong++
          if (Math.abs(x / width - 0.5) < 0.22 && Math.abs(y / height - 0.5) < 0.22 && v > 0) wrong++
        }
      }
      expect(wrong).toBe(0)
      expect([...tones].sort((a, b) => a - b)).toEqual([0, 85, 170, 255])
    }
  })

  it('is ready before the first blow, and drawn again only when the screen changes', () => {
    const { sprite, frame } = rig()
    expect(frame()).toBe(0)
    const first = sprite.texture
    expect(first).not.toBe(Texture.EMPTY)
    for (let i = 0; i < 90; i++) frame(i % 7 === 0 ? 1 : 0)
    expect(sprite.texture).toBe(first)
    frame(0, 1 / 60, WELL, false, H, W)
    expect(sprite.texture).not.toBe(first)
    expect(first.destroyed).toBe(true)
    expect(Texture.EMPTY.destroyed).toBe(false)
  })

  it('survives a screen that is not there yet', () => {
    const { sprite, frame } = rig()
    for (const [w, h] of [[0, 0], [0, 300], [Number.NaN, 300]]) expect(frame(1, 1 / 60, WELL, false, w, h)).toBeGreaterThan(0)
    expect(sprite.texture).toBe(Texture.EMPTY)
    frame(1)
    expect(sprite.width).toBeGreaterThanOrEqual(W)
  })
})
