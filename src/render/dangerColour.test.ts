// Three of the medics said the marks on the floor were plain as day. The fourth, who has
// never seen red, asked which marks.

import { describe, expect, it } from 'vitest'
import { apart, EYES, FLOORS, GOAL } from './eyesTestkit'
import { LANE } from './windupFx'

/** The planks of the brown deck where the lamps fall on them. */
const LIT_WOOD = 0x96703a

describe.each(Object.keys(EYES))('what is about to hurt you, to somebody who sees %s', (eye) => {
  it.each([...FLOORS, ['wood in the light', LIT_WOOD] as const])('stands out from %s', (_, floor) => {
    expect(apart(LANE.lit, floor, eye)).toBeGreaterThan(17)
  })

  it('is not the way out, nor yet the last moment before it lands', () => {
    expect(apart(LANE.lit, GOAL, eye)).toBeGreaterThan(8.5)
    expect(apart(LANE.lit, LANE.hot, eye)).toBeGreaterThan(15)
  })

  it('its last moment stands out more still', () => {
    for (const [name, floor] of FLOORS) expect(apart(LANE.hot, floor, eye), name).toBeGreaterThan(apart(LANE.lit, floor, eye))
  })
})
