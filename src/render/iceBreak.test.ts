import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CHAR_FOOT_OFFSET } from './anim'
import { apart, EYES } from './eyesTestkit'
import { flightOf, ICE, iceAlpha, ICE_EDGE, ICE_INK, ICE_TONES, piecesOf, type IcePiece, type Pixels } from './iceBreak'
import { decodePng } from './pngTestkit'

const PACK = join(process.cwd(), 'public', 'themes', 'swampspace', 'chars')
const read = (file: string): Pixels => {
  const p = decodePng(readFileSync(join(PACK, file)))
  return { data: p.rgba, w: p.width, h: p.height }
}
/** Everybody who can be frozen, from every side. */
const cast = readdirSync(PACK).filter((f) => /-(n|ne|e|s|se)-idle\.png$/.test(f))
const area = (p: IcePiece): number => p.tones.filter((t) => t > 0).length
const solidOf = (f: Pixels): number => {
  let n = 0
  for (let i = 3; i < f.data.length; i += 4) if (f.data[i] >= 128) n++
  return n / (f.w / 48) ** 2
}
const block = (w: number, h: number, size = 48): Pixels => {
  const data = new Uint8Array(size * size * 4)
  for (let y = size - h; y < size; y++) for (let x = (size - w) >> 1; x < (size + w) >> 1; x++) data.set([90, 140, 60, 255], (y * size + x) * 4)
  return { data, w: size, h: size }
}

describe('a body cut along cracks', () => {
  it('everybody in the pack comes apart in five to twelve pieces, and next to nothing is lost', () => {
    expect(cast.length).toBeGreaterThan(60)
    for (const file of cast) {
      const frame = read(file)
      for (const seed of [1, 2, 3]) {
        const cut = piecesOf(frame, 48, seed)
        expect(cut.length, file).toBeGreaterThanOrEqual(5)
        expect(cut.length, file).toBeLessThanOrEqual(ICE.pieces.max)
        // Feelers, straps and thin legs are the rest.
        expect(cut.reduce((a, p) => a + area(p), 0) / solidOf(frame), file).toBeGreaterThan(0.6)
      }
    }
  })

  it('no pixel is in two of them, none is where the body was not', () => {
    const frame = read('carapace-brute-e-idle.png')
    const seen = new Set<number>()
    for (const p of piecesOf(frame, 48, 9))
      p.tones.forEach((t, k) => {
        if (!t) return
        const at = (p.top + Math.floor(k / p.w)) * 48 + p.left + (k % p.w)
        expect(seen.has(at)).toBe(false)
        seen.add(at)
        expect(frame.data[at * 4 + 3]).toBeGreaterThanOrEqual(128)
      })
    expect(seen.size).toBeGreaterThan(300)
  })

  it('each of them hangs together', () => {
    for (const file of cast)
      for (const p of piecesOf(read(file), 48, 5)) {
        const left = new Set([...p.tones.keys()].filter((k) => p.tones[k]))
        const go = [[...left][0]]
        for (const k of go) if (left.delete(k)) for (const n of [k - p.w, k + p.w, ...(k % p.w ? [k - 1] : []), ...((k + 1) % p.w ? [k + 1] : [])]) if (left.has(n)) go.push(n)
        expect(left.size, file).toBe(0)
      }
  })

  it('nobody finds a face: a piece knows five shades of ice and nothing of the colours', () => {
    const frog = read('frog-settler-e-idle.png')
    // The same frog with its eye painted out, and with another coat: the same ice.
    const blind: Pixels = { ...frog, data: Uint8Array.from(frog.data, (v, i) => (i % 4 === 3 ? v : 90)) }
    const shape = (cut: IcePiece[]): unknown => cut.map((p) => [p.left, p.top, p.w, p.h, [...p.tones].map((t) => (t > 4 ? t : +!!t))])
    expect(shape(piecesOf(frog, 48, 3))).toEqual(shape(piecesOf(blind, 48, 3)))
    // Within a piece the shade steps only along its facet: at most three of them.
    for (const p of piecesOf(frog, 48, 3)) expect(new Set([...p.tones].filter((t) => t > 0 && t < 5)).size).toBeLessThanOrEqual(3)
  })

  it('a big one leaves big pieces, and the fine art of a new pack the same as the old', () => {
    const mean = (f: Pixels): number => {
      const cut = piecesOf(f, 48, 4)
      return cut.reduce((a, p) => a + area(p), 0) / cut.length
    }
    expect(mean(read('carapace-brute-e-idle.png'))).toBeGreaterThan(mean(read('cinder-husk-e-idle.png')) * 1.5)
    const small = block(16, 30)
    const fine: Pixels = block(32, 60, 96)
    expect(piecesOf(fine, 48, 6)).toEqual(piecesOf(small, 48, 6))
  })

  it('looking the other way it is the mirrored body, with the light still from above', () => {
    const frame = read('frog-settler-e-idle.png')
    const cover = (flip: boolean): Set<number> => {
      const at = new Set<number>()
      for (const p of piecesOf(frame, 48, 8, flip)) p.tones.forEach((t, k) => t && at.add((p.top + Math.floor(k / p.w)) * 48 + p.left + (k % p.w)))
      return at
    }
    const mirrored = [...cover(true)].filter((k) => frame.data[(Math.floor(k / 48) * 48 + 47 - (k % 48)) * 4 + 3] >= 128)
    expect(mirrored.length).toBe(cover(true).size)
    for (const flip of [false, true]) for (const p of piecesOf(block(20, 30), 48, 2, flip)) expect(p.tones[p.tones.findIndex((t) => t > 0)]).not.toBe(ICE_TONES.length)
  })

  it('the same on every phone, another one for the next body', () => {
    const f = read('mycologist-s-idle.png')
    expect(piecesOf(f, 48, 7)).toEqual(piecesOf(f, 48, 7))
    expect(piecesOf(f, 48, 8)).not.toEqual(piecesOf(f, 48, 7))
  })

  it('an empty frame, a speck, and a thread leave nothing', () => {
    expect(piecesOf(block(0, 0), 48, 1)).toEqual([])
    expect(piecesOf(block(2, 1), 48, 1)).toEqual([])
    const thread: Pixels = { data: new Uint8Array(48 * 48 * 4), w: 48, h: 48 }
    for (let y = 0; y < 48; y++) thread.data.set([1, 1, 1, 255], (y * 48 + 20) * 4)
    expect(piecesOf(thread, 48, 1)).toEqual([])
  })

  it('no eye takes it for a danger mark, nor for blood', () => {
    for (const eye of Object.keys(EYES))
      for (const tone of [...ICE_TONES, ICE_EDGE]) for (const danger of [0xffa552, 0x8f3a1c, 0xb02020]) expect(apart(tone, danger, eye), `${eye} ${tone.toString(16)} ${danger.toString(16)}`).toBeGreaterThan(10)
    for (const eye of Object.keys(EYES)) expect(apart(ICE_INK, 0xffffff, eye)).toBeGreaterThan(30)
  })
})

describe('the flight', () => {
  const END = ICE.cracked + ICE.flies
  const open = (): boolean => false
  const seat = { ox: 0.2, oz: 0.8, r: 0.15 }
  const many = (n: number, f: (i: number) => void): void => Array.from({ length: n }, (_, i) => i).forEach(f)

  it('it stands cracked for two ticks, where it stood', () => {
    const p = flightOf({ x: 5, y: 5 }, seat, { dx: 1, dy: 0, force: 1 }, 3, 0, open)
    for (let t = 0; t <= ICE.cracked; t++) expect(p(t)).toEqual({ x: 5.2, y: 5, z: 0.8, rot: 0 })
    expect(p(ICE.cracked + 1).x).toBeGreaterThan(5.2)
  })

  it('all of them come down, lie still, and go away from the blow', () => {
    let along = 0
    many(200, (i) => {
      const p = flightOf({ x: 5, y: 5 }, { ox: ((i % 9) - 4) / 10, oz: (i % 12) / 6, r: 0.15 }, { dx: 0, dy: -1, force: 1 }, i, i % 12, open)
      const [a, b] = [p(END - 1), p(END)]
      expect(b.z, `${i}`).toBe(0)
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(0.02) // half a pixel
      expect(Math.hypot(b.x - 5, b.y - 5)).toBeLessThan(3.2)
      along += 5 - b.y
    })
    expect(along / 200).toBeGreaterThan(0.5)
  })

  it('nothing shoved it: it goes to all sides', () => {
    const ends = Array.from({ length: 300 }, (_, i) => flightOf({ x: 0, y: 0 }, { ox: 0, oz: 0.5, r: 0.1 }, { force: 0 }, i, 0, open)(END))
    expect(Math.abs(ends.reduce((a, p) => a + p.x, 0) / 300)).toBeLessThan(0.05)
    expect(Math.abs(ends.reduce((a, p) => a + p.y, 0) / 300)).toBeLessThan(0.05)
  })

  it('none comes to lie over a wall, however close it stood', () => {
    // A room of six by six, and a pillar in it.
    const solid = (x: number, y: number): boolean => x < 1 || y < 1 || x > 6 || y > 6 || (x === 4 && y === 4)
    many(600, (i) => {
      const feet = [[1.35, 1.35], [6.65, 6.65], [1.35, 6.65], [3.65, 4.5], [5.35, 4.5]][i % 5]
      const a = i * 0.7
      for (const still of [false, true]) {
        const p = flightOf({ x: feet[0], y: feet[1] }, { ox: ((i % 13) - 6) / 10, oz: (i % 5) / 4, r: 0.2 }, { dx: Math.cos(a), dy: Math.sin(a), force: 1 }, i, i % 12, solid, still)(END)
        for (const dx of [-0.19, 0.19]) for (const dy of [-0.19, 0.19]) expect(solid(Math.floor(p.x + dx), Math.floor(p.y + CHAR_FOOT_OFFSET + dy)), `${i} ${still} ${p.x} ${p.y}`).toBe(false)
      }
    })
  })

  it('walled in on all sides it stays where the body was, and nothing hangs', () => {
    expect(flightOf({ x: 5, y: 5 }, seat, { dx: 1, dy: 0, force: 1 }, 1, 1, () => true)(END)).toMatchObject({ x: 5, y: 5, z: 0 })
  })

  it('a steady picture: it lies there from the first tick, and only pales', () => {
    const p = flightOf({ x: 5, y: 5 }, seat, { dx: 1, dy: 0, force: 1 }, 3, 0, open, true)
    for (const t of [0, 1, 7.5, 40]) expect(p(t)).toEqual(p(0))
    expect(p(0).z).toBe(0)
  })

  it('between two ticks it is between two places, before and after it stays put', () => {
    const p = flightOf({ x: 5, y: 5 }, seat, { dx: 1, dy: 0, force: 0.5 }, 3, 0, open)
    expect(p(6.5).x).toBeCloseTo((p(6).x + p(7).x) / 2)
    expect(p(-3)).toEqual(p(0))
    expect(p(1e6)).toEqual(p(END))
    // Asked late, or in any order, it is the same flight.
    const q = flightOf({ x: 5, y: 5 }, seat, { dx: 1, dy: 0, force: 0.5 }, 3, 0, open)
    expect([q(20), q(3.25), q(11)]).toEqual([p(20), p(3.25), p(11)])
  })

  it('they lie for a second and melt', () => {
    expect((ICE.lies - ICE.cracked - ICE.flies) / 30).toBeGreaterThan(0.7)
    expect([0, ICE.lies, (ICE.lies + ICE.ends) / 2, ICE.ends, 1e4].map(iceAlpha)).toEqual([1, 1, 0.5, 0, 0])
  })
})
