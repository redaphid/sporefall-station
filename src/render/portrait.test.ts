// Every creature on the station had the same picture on its card: a yellow ball
// with two dots. It had been waiting for its close-up since July.

import type { Texture } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import type { ArtRegistry, CharSet, HeldWeaponArt } from './art'
import { portraitCrop, portraitTexture, weaponPicture } from './portrait'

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

  it('a fire is the one that burns on the floor, whatever the pack', () => {
    const fire = portraitTexture(wardrobe(undefined, tex('flame-1')), 'fire')
    expect(fire.label).toBe('phosphor-fire')
    expect(portraitTexture(wardrobe(), 'fire')).toBe(fire)
    expect(portraitTexture(wardrobe(undefined, tex('flame-1')), 'sporeNode')).toBe(ball)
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

describe('weaponPicture', () => {
  const view = (...idle: string[]) => ({ idle: idle.map(tex), attack: [], grip: [0, 0], muzzle: [0, 0] })
  const rack = (held: Record<string, unknown>, deck: Record<string, Texture>): Pick<ArtRegistry, 'heldWeapon' | 'itemIcon'> => ({
    heldWeapon: (id) => held[id] as HeldWeaponArt | undefined,
    itemIcon: (id) => deck[id],
  })
  const lying = tex('on the deck')

  it('as it is held, from the side, else turned as little as its art allows', () => {
    const every = { e: view('e', 'e2'), se: view('se'), s: view('s') }
    expect(weaponPicture(rack({ rivetDriver: every }, { rivetDriver: lying }), 'rivetDriver')).toEqual(tex('e'))
    expect(weaponPicture(rack({ rivetDriver: { ...every, e: undefined } }, {}), 'rivetDriver')).toEqual(tex('se'))
    expect(weaponPicture(rack({ rivetDriver: { s: every.s } }, {}), 'rivetDriver')).toEqual(tex('s'))
  })

  it('in nobody’s hands yet, or drawn only from behind or without a frame: as it lies on the deck', () => {
    expect(weaponPicture(rack({}, { coilRepeater: lying }), 'coilRepeater')).toBe(lying)
    expect(weaponPicture(rack({ coilRepeater: { n: view('n') } }, { coilRepeater: lying }), 'coilRepeater')).toBe(lying)
    expect(weaponPicture(rack({ coilRepeater: { e: view() } }, { coilRepeater: lying }), 'coilRepeater')).toBe(lying)
  })

  it('fists and claws have none, and borrow none', () => {
    const all = rack({}, { coilRepeater: lying, medkit: tex('medkit') })
    for (const id of ['fists', 'grappleArms', '']) expect(weaponPicture(all, id)).toBeUndefined()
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
