import { describe, expect, it } from 'vitest'
import { DOWNED_COLOR, DOWNED_COLOR_INT, hexColor, playerColor, playerColorInt, SLOT_COLORS } from './playerIdentity'
import { GAP, GROUND_SQUASH, markerOrder, markerStyle, ringPieces, SOFA_RADIUS, type MarkerSubject } from './playerMarkers'

const mate = (slot: number, downed = false): MarkerSubject => ({ slot, self: false, downed })
const me = (slot: number, downed = false): MarkerSubject => ({ slot, self: true, downed })
/** On the TV: player one is the run's `self`, and no more "you" than the rest. */
const onSofa = (slot: number, downed = false): MarkerSubject => ({ slot, self: slot === 0, downed, sofa: true })

/** Rec.601 relative luminance 0..255 — the "how bright is this in greyscale"
 * number that decides whether a marker survives a colour-vision deficiency. */
const luma = (c: number): number => 0.299 * ((c >> 16) & 0xff) + 0.587 * ((c >> 8) & 0xff) + 0.114 * (c & 0xff)

describe('playerIdentity', () => {
  it('gives all 8 slots a distinct, stable colour', () => {
    const colors = new Set([0, 1, 2, 3, 4, 5, 6, 7].map(playerColorInt))
    expect(colors.size).toBe(8)
    expect(playerColorInt(3)).toBe(playerColorInt(3))
  })

  it('wraps out-of-range and negative slots instead of throwing', () => {
    expect(playerColorInt(8)).toBe(playerColorInt(0))
    expect(playerColorInt(-1)).toBe(playerColorInt(7))
    expect(playerColorInt(-9)).toBe(playerColorInt(7))
    expect(Number.isFinite(playerColorInt(1e9))).toBe(true)
  })

  it('renders CSS hex the DOM can use, agreeing with the pixi int', () => {
    expect(hexColor(0x5aa9ff)).toBe('#5aa9ff')
    expect(hexColor(0x000fff)).toBe('#000fff') // zero-padded, not '#fff'
    expect(playerColor(0)).toBe(hexColor(SLOT_COLORS[0]))
    expect(DOWNED_COLOR).toBe(hexColor(DOWNED_COLOR_INT))
  })

  it('keeps every slot hue bright enough to survive total desaturation', () => {
    // The palette is the FAST path — with reticle/ticks/label gone, colour
    // (plus the tiny self/downed shape cues) is now doing ALL the work.
    for (const c of SLOT_COLORS) expect(luma(c)).toBeGreaterThan(140)
  })
})

describe('markerStyle - you vs them', () => {
  it('draws the local player white, a teammate in their slot hue', () => {
    expect(markerStyle(me(2)).color).toBe(0xffffff)
    for (let slot = 0; slot < 8; slot++) expect(markerStyle(mate(slot)).color).toBe(playerColorInt(slot))
  })

  it('draws the local player very slightly bigger and louder than a teammate — the only shape cue left', () => {
    const self = markerStyle(me(0))
    const other = markerStyle(mate(1))
    expect(self.radius).toBeGreaterThan(other.radius)
    expect(self.alpha).toBeGreaterThan(other.alpha)
    expect(self.width).toBeGreaterThan(other.width)
  })

  it('keeps rings genuinely tiny — a mark at the feet, not a halo', () => {
    // Regression guard for the actual complaint: earlier sizes (0.62 / 0.46
    // tiles) visibly covered the character. These must stay well under that.
    expect(markerStyle(me(0)).radius).toBeLessThan(0.3)
    expect(markerStyle(mate(0)).radius).toBeLessThan(0.3)
  })
})

describe('markerStyle - one screen, several of you', () => {
  it('everybody on the sofa has the same ring, each in their own colour, and none of them is white', () => {
    const first = markerStyle(onSofa(0))
    for (let slot = 0; slot < 8; slot++) {
      const ring = markerStyle(onSofa(slot))
      expect(ring).toEqual({ ...first, color: playerColorInt(slot), gaps: ring.gaps })
      expect(ring.gaps).toBeGreaterThan(0)
    }
  })

  it('has as many gaps as the number on their plate, and starts again after four', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((slot) => markerStyle(onSofa(slot)).gaps)).toEqual([1, 2, 3, 4, 1, 2, 3, 4])
    // Nobody shares both, whichever eight they are.
    expect(new Set([0, 1, 2, 3, 4, 5, 6, 7].map((slot) => `${markerStyle(onSofa(slot)).color} ${markerStyle(onSofa(slot)).gaps}`)).size).toBe(8)
    expect(markerStyle(onSofa(-1)).gaps).toBe(4)
  })

  it('is louder than a friend with a phone of their own, and still at the shoes', () => {
    for (const what of ['radius', 'alpha', 'width'] as const) expect(markerStyle(onSofa(1))[what]).toBeGreaterThan(markerStyle(mate(1))[what])
    expect(SOFA_RADIUS).toBeLessThan(0.3)
  })

  it('down, it is the red one with the X and no gaps, for player two as large as for player one', () => {
    for (const slot of [0, 1, 3]) expect(markerStyle(onSofa(slot, true))).toEqual(markerStyle(me(0, true)))
  })

  it('a phone of your own has no gaps at all', () => {
    for (const s of [me(0), me(3), mate(2), me(1, true), mate(2, true)]) expect(markerStyle(s).gaps).toBe(0)
  })
})

describe('ringPieces', () => {
  const [RX, RY] = [SOFA_RADIUS * 32, SOFA_RADIUS * 32 * GROUND_SQUASH]
  const ends = (p: number[]): [number, number][] => [[p[0], p[1]], [p.at(-2)!, p.at(-1)!]]

  it('every point is on the ring', () => {
    for (const n of [1, 2, 3, 4])
      for (const p of ringPieces(n, RX, RY, GAP)) for (let i = 0; i < p.length; i += 2) expect((p[i] / RX) ** 2 + (p[i + 1] / RY) ** 2).toBeCloseTo(1, 9)
  })

  it('as many pieces as gaps, and every gap looks as wide as the others, whichever way it faces', () => {
    for (const n of [1, 2, 3, 4]) {
      const pieces = ringPieces(n, RX, RY, GAP)
      expect(pieces).toHaveLength(n)
      const gaps = pieces.map((p, k) => {
        const [, from] = ends(p)
        const [to] = ends(pieces[(k + 1) % n])
        return Math.hypot(to[0] - from[0], to[1] - from[1])
      })
      for (const wide of gaps) expect(Math.abs(wide - GAP)).toBeLessThan(0.6)
    }
  })

  it('leaves more ring than gap, with four of them', () => {
    const long = (p: number[]): number => {
      let sum = 0
      for (let i = 2; i < p.length; i += 2) sum += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1])
      return sum
    }
    for (const p of ringPieces(4, RX, RY, GAP)) expect(long(p)).toBeGreaterThan(GAP * 1.2)
  })

  it('the first one is in front, and the ring is the same on both sides of it', () => {
    for (const n of [1, 2, 3, 4]) {
      const pieces = ringPieces(n, RX, RY, GAP)
      const [first] = ends(pieces[0])
      const [, last] = ends(pieces[n - 1])
      expect(first[1]).toBeGreaterThan(0) // down the glass is towards you
      expect(first[0]).toBeCloseTo(-last[0], 9)
      expect(first[1]).toBeCloseTo(last[1], 9)
    }
  })
})

describe('markerStyle - downed', () => {
  it('marks downed with a SHAPE (the X) as well as red — the one non-colour cue kept', () => {
    expect(markerStyle(mate(1, true)).cross).toBe(true)
    expect(markerStyle(mate(1, false)).cross).toBe(false)
    expect(markerStyle(me(0, true)).cross).toBe(true)
    expect(markerStyle(mate(1, true)).color).toBe(DOWNED_COLOR_INT)
  })

  it('you are a little larger there too, and drawn a little thicker', () => {
    for (const what of ['radius', 'width'] as const) expect(markerStyle(me(0, true))[what]).toBeGreaterThan(markerStyle(mate(1, true))[what])
  })

  it('lets a downed teammate be as loud as you are - it is an emergency', () => {
    expect(markerStyle(mate(1, true)).alpha).toBeGreaterThan(markerStyle(mate(1, false)).alpha)
    expect(markerStyle(mate(1, true)).alpha).toBeGreaterThanOrEqual(markerStyle(me(0)).alpha)
  })

  it('still keeps the downed RING the saturated alarm red for both self and teammates', () => {
    expect(markerStyle(mate(1, true)).color).toBe(DOWNED_COLOR_INT)
    expect(markerStyle(me(0, true)).color).toBe(DOWNED_COLOR_INT)
  })
})

describe('geometry', () => {
  it('squashes rings so they read as lying on the floor', () => {
    expect(GROUND_SQUASH).toBeGreaterThan(0)
    expect(GROUND_SQUASH).toBeLessThan(1)
  })
})

describe('markerOrder', () => {
  it('paints downed last, so the emergency is never buried', () => {
    const out = markerOrder([mate(1, true), mate(2), me(0)])
    expect(out[out.length - 1].downed).toBe(true)
  })

  it('paints you above ordinary teammates', () => {
    const out = markerOrder([me(0), mate(1), mate(2)])
    expect(out[out.length - 1].self).toBe(true)
  })

  it('paints whoever plays on this screen above a friend who does not', () => {
    const order = markerOrder([onSofa(2), mate(1), onSofa(0), mate(3), onSofa(4, true)])
    expect(order.map((s) => s.slot)).toEqual([1, 3, 0, 2, 4])
  })

  it('is stable frame to frame - markers must never flicker in z', () => {
    const crew = [mate(3), mate(1), me(0), mate(2)]
    expect(markerOrder(crew)).toEqual(markerOrder(crew.slice().reverse()))
  })

  it('does not mutate its input', () => {
    const crew = [mate(3), me(0)]
    markerOrder(crew)
    expect(crew[0].slot).toBe(3)
  })

  it('handles an empty crew', () => {
    expect(markerOrder([])).toEqual([])
  })
})
