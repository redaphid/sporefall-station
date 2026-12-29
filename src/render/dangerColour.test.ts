// Three of the medics said the marks on the floor were plain as day. The fourth, who has
// never seen red, asked which marks.

import type { Graphics } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import { apart, EYES, FLOORS, GOAL } from './eyesTestkit'
import { drawLane, LANE, windupLane } from './windupFx'

/** The planks of the brown deck where the lamps fall on them. */
const LIT_WOOD = 0x96703a

/** A lane over plain floor at `t` of its thirty ticks: every pixel it touches, as painted. */
const painted = (floor: number, t: number): Map<string, number> => {
  const glass = new Map<string, number>()
  let wet: string[] = []
  const g = {
    clear: () => {},
    rect: (x: number, y: number, w: number) => void wet.push(...Array.from({ length: w }, (_, i) => `${x + i},${y}`)),
    fill: ({ color, alpha }: { color: number; alpha: number }) => {
      for (const at of wet) {
        const under = glass.get(at) ?? floor
        const mix = (s: number): number => Math.round(((color >> s) & 0xff) * alpha + ((under >> s) & 0xff) * (1 - alpha)) << s
        glass.set(at, mix(16) + mix(8) + mix(0))
      }
      wet = []
    },
  }
  drawLane(g as unknown as Graphics, windupLane({ since: 0, until: 30, x: 4, y: 4 }, 0, 4, 0.9, t, () => false))
  return glass
}
/** Of the far end of a lane, where you stand: how plain its plainest forty pixels are at the least. */
const farEnd = (floor: number, t: number, eye: string): number =>
  [...painted(floor, t)]
    .filter(([at]) => +at.split(',')[0] > 200)
    .map(([, c]) => apart(c, floor, eye))
    .sort((a, b) => b - a)[39]

describe.each(Object.keys(EYES))('what is about to hurt you, to somebody who sees %s', (eye) => {
  it.each([...FLOORS, ['wood in the light', LIT_WOOD] as const])('stands out from %s', (_, floor) => {
    expect(apart(LANE.lit, floor, eye)).toBeGreaterThan(17)
  })

  it('is not the way out, nor yet the last moment before it lands', () => {
    expect(apart(LANE.lit, GOAL, eye)).toBeGreaterThan(8.5)
    expect(apart(LANE.lit, LANE.hot, eye)).toBeGreaterThan(15)
  })

  it.each([...FLOORS, ['wood in the light', LIT_WOOD] as const])('shows how far it will reach before it gets there, on %s', (_, floor) => {
    expect(farEnd(floor, 5, eye), 'not lit yet').toBeGreaterThan(9)
    expect(farEnd(floor, 25, eye), 'lit').toBeGreaterThan(farEnd(floor, 5, eye) + 3)
  })

  it('its last moment stands out more still', () => {
    for (const [name, floor] of FLOORS) expect(apart(LANE.hot, floor, eye), name).toBeGreaterThan(apart(LANE.lit, floor, eye))
  })
})
