// A diver sees you, goes for the gun, gets it up, and then the clip went on and put
// it away again. For an eighth of a second before the first shot the hand was empty.
// Somebody drew the whole motion; nobody told them he means it.

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const FACINGS = ['s', 'se', 'e', 'ne', 'n']
const FRAMES = 8
/** The gun is up from here on, whichever way he faces. */
const UP = 5

describe.each(['swampspace', 'swampspace-hires'])('the draw, in %s', (theme) => {
  const frame = (facing: string, i: number): string =>
    createHash('sha1').update(readFileSync(`public/themes/${theme}/chars/drowned-diver-${facing}-draw-${i}.png`)).digest('hex')

  it.each(FACINGS)('facing %s, it starts at rest and ends with the gun still up', (facing) => {
    const clip = Array.from({ length: FRAMES }, (_, i) => frame(facing, i))
    expect(clip.slice(UP)).toEqual(Array(FRAMES - UP).fill(clip[UP]))
    expect(new Set(clip.slice(0, 4)).size).toBe(4) // and there is still a draw to see
    expect(clip.slice(0, 3)).not.toContain(clip[UP])
  })
})
