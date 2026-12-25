// Drawn side art faces RIGHT: the engine mirrors it for the west half (anim.ts
// DRAWN). A creature with one picture for every heading has no other view to
// compare it with, so nothing stopped the gloam hound, the bog mender and the
// mireclaw stalker shipping head-left and walking backwards.
//
// Which way a body faces cannot be read off its pixels: the boss, seen head-on,
// is as lopsided as a hound seen from the side. So a person looks, once per
// picture, and writes down what they saw:
//
//   lead   the pixel that goes first when it walks: a snout, a hand, a muzzle.
//          The test holds it to the right of the body's middle.
//   front  it is drawn square to the camera, so either way round is right.
//
// `art` is the picture they looked at. Any change to it, a flip included, asks
// for another look.

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { facingDir } from './anim'
import { decodePng } from './pngTestkit'

type Look = { art: string } & ({ lead: readonly [x: number, y: number] } | { front: true })

const LOOKED_AT: Record<string, Record<string, Look>> = {
  'swampspace-hires': {
    'gloam-hound-s-idle': { art: '43e2baca427e', lead: [86, 40] }, // nose
    'bog-mender-s-idle': { art: 'da8867dc6c8e', lead: [70, 50] }, // the needle hand
    'mireclaw-stalker-s-idle': { art: '1180316cda30', lead: [68, 42] }, // the leading fang
    'spore-mortar-s-idle': { art: '0d1f182e9ac6', lead: [85, 23] }, // the charge in the muzzle
    'mireclaw-alpha-s-idle': { art: 'bb875a59d9f8', front: true },
    'mireclaw-alpha-s-step': { art: '4c838eceff26', front: true },
    'spore-drone-s-idle': { art: 'b09d1ff90626', front: true },
    'brood-sac-s-idle': { art: 'a62ab40a5ce3', front: true },
    'hive-spire-s-idle': { art: '2a3705aa4aee', front: true },
  },
  swampspace: {
    'gloam-hound-s-idle': { art: '20ce03a60776', lead: [43, 18] }, // nose
    'bog-mender-s-idle': { art: '4a1223c2bd46', lead: [34, 24] }, // the needle hand
    'mireclaw-stalker-s-idle': { art: 'b19022131a33', lead: [40, 30] }, // the eye; its tail trails high on the left
    'spore-mortar-s-idle': { art: 'd2bfad92ceb4', lead: [42, 11] }, // the charge in the muzzle
    'mireclaw-alpha-s-idle': { art: '2a0b56ed05b4', front: true },
    'mireclaw-alpha-s-step': { art: 'c4249f669d07', front: true },
    'spore-drone-s-idle': { art: '4a7038b42fbd', front: true },
    'spore-drone-s-step': { art: 'dc826e23c579', front: true },
    'brood-sac-s-idle': { art: '8d7b16535b78', front: true },
    'hive-spire-s-idle': { art: 'dcc184b8b08a', front: true },
  },
}

/** How far past the middle the lead must be, as a share of the body's width. */
const CLEAR = 0.15

const themes = join(process.cwd(), 'public', 'themes')

/** Every still the engine mirrors for a creature that has one for all headings.
 * Stills only: a clip's frames (`-idle-3`) are the still's own body, moving. */
const mirroredSingles = (pack: string): string[] => {
  const { sprites } = JSON.parse(readFileSync(join(themes, pack, 'manifest.json'), 'utf8')) as { sprites: Record<string, string | string[]> }
  const files = (key: string): string[] => [sprites[key] ?? []].flat()
  const kinds = new Set(Object.keys(sprites).flatMap((k) => k.match(/^char\.([^.]+)\./)?.[1] ?? []))
  const singles = [...kinds].filter((k) => files(`char.${k}.e-idle`)[0] === files(`char.${k}.s-idle`)[0])
  const drawn = Object.keys(sprites).filter((k) => singles.some((s) => new RegExp(`^char\\.${s}\\.(se|e|ne)-(idle|step)$`).test(k)))
  return [...new Set(drawn.flatMap(files))].map((f) => f.replace(/^chars\/(.*)\.png$/, '$1')).sort()
}

/** What is wrong with a picture, given what was written down about it. */
const problem = (png: Buffer, look: Look | undefined): string | undefined => {
  const { width, rgba } = decodePng(png)
  const art = createHash('sha256').update(rgba).digest('hex').slice(0, 12)
  if (look?.art !== art)
    return `nobody has looked at this picture (art '${art}'). Open it. Whatever goes first when it walks must be on the RIGHT; if it is on the left, see "faces RIGHT" in docs/sprite-generation.md. Then write down what you saw in LOOKED_AT.`
  if ('front' in look) return undefined
  const [x, y] = look.lead
  const solid = (at: number): boolean => rgba[at * 4 + 3] > 128
  if (!solid(y * width + x)) return `there is nothing drawn at its lead ${x},${y}`
  const cols = Array.from({ length: rgba.length / 4 }, (_, i) => i).filter(solid).map((i) => i % width)
  const left = cols.reduce((a, b) => Math.min(a, b))
  const right = cols.reduce((a, b) => Math.max(a, b))
  const ahead = (x + 0.5 - (left + right + 1) / 2) / (right + 1 - left)
  return ahead >= CLEAR ? undefined : `faces left: its lead is ${Math.round(ahead * 100)}% of its width ahead of its middle, not ${CLEAR * 100}%`
}

const read = (pack: string, name: string): Buffer => readFileSync(join(themes, pack, 'chars', `${name}.png`))

describe.each(Object.keys(LOOKED_AT))('one-picture creatures in %s', (pack) => {
  const singles = mirroredSingles(pack)

  it('are the ones written down, and no others', () => {
    expect(Object.keys(LOOKED_AT[pack]).sort()).toEqual(singles)
  })

  it.each(singles)('%s faces right', (name) => {
    expect(problem(read(pack, name), LOOKED_AT[pack][name])).toBeUndefined()
  })
})

it('the engine shows them as drawn heading east and turned round heading west', () => {
  for (const deg of [-45, 0, 45]) {
    expect(facingDir((deg * Math.PI) / 180).flip).toBe(false)
    expect(facingDir(((deg + 180) * Math.PI) / 180).flip).toBe(true)
  }
})
