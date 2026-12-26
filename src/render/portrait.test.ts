// Every creature on the station had the same picture on its card: a yellow ball
// with two dots. It had been waiting for its close-up since July.

import type { Texture } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import type { ArtRegistry, CharSet } from './art'
import { portraitCrop, portraitTexture } from './portrait'

const tex = (name: string): Texture => ({ name }) as unknown as Texture
const ball = tex('ball')
const wardrobe = (set?: CharSet, ...flames: Texture[]): Pick<ArtRegistry, 'characterSet' | 'entity' | 'flameFrames'> => ({
  characterSet: () => set,
  entity: () => ball,
  flameFrames: () => flames,
})

describe('portraitTexture', () => {
  it('a creature faces the camera, else turns as little as its art allows', () => {
    const [s, se, e] = [tex('s'), tex('se'), tex('e')]
    expect(portraitTexture(wardrobe({ e: { idle: e }, se: { idle: se }, s: { idle: s } }), 'settler')).toBe(s)
    expect(portraitTexture(wardrobe({ e: { idle: e }, se: { idle: se } }), 'settler')).toBe(se)
    expect(portraitTexture(wardrobe({ e: { idle: e } }), 'settler')).toBe(e)
  })

  it('never shows its back; a body drawn only from behind keeps the plain picture', () => {
    expect(portraitTexture(wardrobe({ n: { idle: tex('n') } }), 'settler')).toBe(ball)
  })

  it('a fire is its first flame; a pack with no flames keeps the plain picture', () => {
    const [first, second] = [tex('flame-1'), tex('flame-2')]
    expect(portraitTexture(wardrobe(undefined, first, second), 'fire')).toBe(first)
    expect(portraitTexture(wardrobe(), 'fire')).toBe(ball)
    expect(portraitTexture(wardrobe(undefined, first), 'sporeNode')).toBe(ball)
  })

  it('spores are a cloud, whatever the pack; never the flame they used to borrow', () => {
    const flame = tex('flame-1')
    const cloud = portraitTexture(wardrobe(undefined, flame), 'spore')
    expect(cloud.label).toBe('spore-cloud')
    expect(portraitTexture(wardrobe(), 'spore')).toBe(cloud)
  })

  it('a pose with a clip and no still gives the first frame of the clip', () => {
    const first = tex('first')
    expect(portraitTexture(wardrobe({ s: { clips: { idle: [first, tex('second')] } } }), 'settler')).toBe(first)
    expect(portraitTexture(wardrobe({ s: {}, se: { clips: { idle: [] } }, e: { idle: first } }), 'settler')).toBe(first)
  })

  it('a crate is a crate', () => {
    expect(portraitTexture(wardrobe(), 'crate')).toBe(ball)
  })
})

describe('portraitCrop', () => {
  /** Rows of a drawing: `#` solid, `:` a faint shadow, anything else empty. */
  const crop = (bust: boolean, rows: string[]): ReturnType<typeof portraitCrop> =>
    portraitCrop([...rows.join('')].flatMap((c) => [9, 9, 9, c === '#' ? 255 : c === ':' ? 20 : 0]), rows[0].length, rows.length, bust)
  const draw = (...rows: string[]): ReturnType<typeof portraitCrop> => crop(true, rows)

  it('someone standing: head and shoulders', () => {
    expect(draw('......', '..##..', '.####.', '..##..', '..##..', '..##..', '.::::.')).toEqual({ x: 1, y: 1, w: 4, h: 4 })
  })

  it('a tall machine is shown whole, feet and all', () => {
    expect(crop(false, ['....', '.##.', '.##.', '.##.', '.##.'])).toEqual({ x: 1, y: 1, w: 2, h: 4 })
  })

  it('a hound, wider than it is tall, is shown whole', () => {
    expect(draw('.......', '.#####.', '.#...#.', '.......')).toEqual({ x: 1, y: 1, w: 5, h: 2 })
  })

  it('a drawing that fills its frame is left alone, and an empty one has no portrait', () => {
    expect(draw('##', '##')).toEqual({ x: 0, y: 0, w: 2, h: 2 })
    expect(draw('::', '..')).toBeUndefined()
    expect(portraitCrop([], 0, 0, true)).toBeUndefined()
  })
})
