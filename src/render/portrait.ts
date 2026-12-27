// The little picture on an inspect card. For a creature that is its own drawn
// body, seen from the front and cropped to head and shoulders: a whole figure in
// a thumbnail is a smudge with feet.

import type { Texture } from 'pixi.js'
import type { ArtRegistry } from './art'
import { FIRE_LOOK, fireTexture } from './phosphorFire'
import { cloudTexture } from './sporeCloud'

/** Mid-clip, when a lone cell's billows are at their fullest. */
const FULL_CLOUD = 6
/** A flame caught with its middle tongue up. */
const TALL_FLAME = 4

/** The texture a card shows for an art key: a character's front view, or for
 * anything else what the world draws. */
export const portraitTexture = (art: Pick<ArtRegistry, 'characterSet' | 'entity' | 'flameFrames'>, artKey: string): Texture => {
  if (artKey === 'fire' && FIRE_LOOK === 'licks') return fireTexture(0, TALL_FLAME, 'behind')
  if (artKey === 'fire') return art.flameFrames()[0] ?? art.entity(artKey)
  if (artKey === 'spore') return cloudTexture(0, FULL_CLOUD, 'behind')
  const set = art.characterSet(artKey)
  for (const pose of [set?.s, set?.se, set?.e]) {
    const front = pose?.idle ?? pose?.clips?.idle?.[0]
    if (front) return front
  }
  return art.entity(artKey)
}

/** A weapon's picture: as it is held, from the side, or, while no pack draws it in
 * anybody's hands, as it lies on the deck. Undefined for fists and claws. */
export const weaponPicture = (art: Pick<ArtRegistry, 'heldWeapon' | 'itemIcon'>, weaponId: string): Texture | undefined => {
  const held = art.heldWeapon(weaponId)
  return (held?.e ?? held?.se ?? held?.s)?.idle[0] ?? art.itemIcon(weaponId)
}

export interface Crop {
  x: number
  y: number
  w: number
  h: number
}

/** Alpha below this is a soft edge or a shadow, not the body. */
const OPAQUE = 40

/** The part of a portrait worth showing: the drawing without its empty margins,
 * and for a `bust`, of someone standing, the top square. `rgba` is row-major, 4 bytes a pixel.
 * Undefined when there is nothing drawn. */
export const portraitCrop = (rgba: ArrayLike<number>, width: number, height: number, bust: boolean): Crop | undefined => {
  let [left, top, right, bottom] = [width, height, -1, -1]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] < OPAQUE) continue
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  }
  if (right < 0) return undefined
  const w = right - left + 1
  const h = bottom - top + 1
  return { x: left, y: top, w, h: bust ? Math.min(h, w) : h }
}
