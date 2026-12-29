// Whose end it was. The first of the two had been out of it for so long that the last
// eight seconds had forgotten there ever was a first.
import { describe, expect, it } from 'vitest'
import { spawnPlayer } from '../game/player'
import { applyDamage } from '../game/systems/combat'
import { addStatus } from '../game/systems/statusFx'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import { tickWorld } from '../game/world'
import { createReels } from './reels'
import { createTape, type Taped } from './tape'

/** Two on a sofa and no way back up left. P1 falls in the first second, for good. P2 has
 * caught fire and lasts a good deal longer than the film. */
const evening = (together: boolean) => {
  const w = worldFromRows(walledRoom(40, 14), { seed: 5 })
  const host: Taped = { world: w }
  const tape = createTape(host)
  const one = spawnPlayer(w, 0, 4, 4)
  const two = spawnPlayer(w, 1, 30, 7)
  const tick = (): void => {
    const inputs = new Map<number, InputCmd>([[0, emptyInput()], [1, emptyInput()]])
    host.onTickInputs!(inputs)
    tickWorld(w, inputs)
    tape.afterTick()
  }
  tick()
  w.revivesLeft = 0
  one.health!.iframes = 0
  if (!together) applyDamage(w, one, 9999, 5, 4, 0, -1)
  addStatus(w, two, 'burning', 100000)
  // Else P1 burns with them, and a little longer.
  if (together) {
    addStatus(w, one, 'burning', 100000)
    two.health!.hp += 20
  }
  while (!w.gameOver && w.tick < 3000) tick()
  let watch: (() => void) | undefined
  let whose: string | undefined | null = null
  const reels = createReels({
    film: () => tape.film,
    offer: (f) => void (watch = f),
    camera: { x: 0, y: 0, steady: false, snapTo() {}, follow() {} },
    glass: () => ({ w: 1, ui: 1 }),
    worldToScreen: (x, y) => ({ x, y }),
    headOf: () => undefined,
    draw() {},
    begins() {},
    ends() {},
    screen: { running: false, start: (_n, _s, who) => void (whose = who), frame() {}, end() {} },
  })
  for (let i = 0; i < 2000 && !watch; i++) reels.develop(1 / 60)
  watch?.()
  return { w, frames: tape.film?.run.frames.length, offered: !!watch, whose }
}

describe('whose end it is, on a sofa of two', () => {
  it('both fall within the film: it says so', () => {
    const e = evening(true)
    expect(e).toMatchObject({ offered: true, whose: 'P2' })
  })
  it('one has been out of it for good, since before the film begins', () => {
    const e = evening(false)
    expect(e.w.tick).toBeGreaterThan(300)
    expect(e).toMatchObject({ offered: true, whose: 'P2' })
  })
})
