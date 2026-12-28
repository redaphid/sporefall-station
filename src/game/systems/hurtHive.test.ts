// A hurt thing of the hive runs from whoever hurt it, and the loudest thing in the
// station is that same person's gun. Nobody ever told it that. So nine tiles out it lost
// sight of them, turned round to see what the noise was, and saw.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../entity'
import { spawnNpc } from '../populate'
import { spawnPlayer } from '../player'
import { deserializeWorld, serializeWorld } from '../serialize'
import { expectWorldEqual, walledRoom, worldFromRows } from '../testkit'
import { emptyInput, type InputCmd } from '../types'
import { emitNoise, tickWorld, type World } from '../world'

const hall = (width = 100, height = 40): { w: World; x: number; y: number } => ({
  w: worldFromRows(walledRoom(width, height)),
  x: width / 2,
  y: height / 2,
})

/** Fires at the ceiling: all noise and no harm. */
const loud: InputCmd = { ...emptyInput(), attack: true, aimX: 0, aimY: -1 }

const gunner = (w: World, x: number, y: number): Entity => {
  const p = spawnPlayer(w, 0, x, y)
  p.health = { hp: 1e6, max: 1e6, iframes: 0 }
  return p
}

const run = (w: World, seconds: number, cmd: InputCmd, each: () => void = () => {}): void => {
  for (let t = 0; t < seconds * 30; t++) {
    tickWorld(w, new Map([[0, cmd]]))
    each()
  }
}

const HURT = [
  ['sporeling', 3],
  ['pod', 5],
] as const

/** Somebody has just shot it from close by, and has not stopped shooting. */
const chased = (kind: string, hp: number) => {
  const { w, x, y } = hall()
  const p = gunner(w, x, y)
  const e = spawnNpc(w, kind, x + 5, y)
  e.health!.hp = hp
  let goal = e.ai!.goal
  let changes = 0
  const see = (): void => {
    if (e.ai!.goal !== goal) changes++
    goal = e.ai!.goal
  }
  const far = (): number => Math.hypot(e.pos.x - p.pos.x, e.pos.y - p.pos.y)
  return { w, e, p, far, see, changes: () => changes }
}

describe('a hurt thing of the hive, and the gun it runs from', () => {
  it.each(HURT)('%s: runs well clear, and does not turn round to see what the noise was', (kind, hp) => {
    const { w, e, far, see, changes } = chased(kind, hp)
    const clear = 2 * e.ai!.sightRange
    let best = 0
    run(w, 10, loud, () => {
      see()
      if (best > clear) return
      expect(far(), `tick ${w.tick}, once ${best.toFixed(1)} tiles away`).toBeGreaterThan(best - 0.5)
      best = Math.max(best, far())
      if (w.tick > 5 && best < clear - 1) expect(e.ai!.goal).toBe('flee')
    })
    expect(best).toBeGreaterThan(clear)
    expect(changes()).toBeGreaterThan(0)
  })

  it.each(HURT)('%s: once it is well away it hears the noise again, like anything of the hive', (kind, hp) => {
    const { w, e, far } = chased(kind, hp)
    let away = 0
    let drawn = false
    run(w, 30, loud, () => {
      away = Math.max(away, far())
      drawn ||= e.ai!.goal === 'drawn'
    })
    expect(away).toBeGreaterThan(1.8 * e.ai!.sightRange)
    expect(drawn).toBe(true)
  })

  it.each(HURT)('%s: in a whole loud minute it changes its mind now and then, not three times a second', (kind, hp) => {
    const { w, see, changes } = chased(kind, hp)
    run(w, 60, loud, see)
    expect(changes()).toBeLessThan(35)
  })

  it('nobody is left to run from: it goes to the noise at once', () => {
    const { w, e, p, far } = chased('sporeling', 3)
    run(w, 2, loud)
    expect(e.ai!.goal).toBe('flee')
    expect(far()).toBeGreaterThan(9)
    p.dead = true
    emitNoise(w, p.pos.x, p.pos.y)
    run(w, 0.5, emptyInput())
    expect(e.ai!.goal).not.toBe('flee')
  })

  it('a healthy one is drawn to the gun as ever, and bites', () => {
    const { w, x, y } = hall()
    const p = gunner(w, x, y)
    const e = spawnNpc(w, 'sporeling', x + 12, y)
    let drawn = false
    let least = Infinity
    run(w, 8, loud, () => {
      drawn ||= e.ai!.goal === 'drawn'
      least = Math.min(least, Math.hypot(e.pos.x - p.pos.x, e.pos.y - p.pos.y))
    })
    expect(drawn).toBe(true)
    expect(least).toBeLessThan(2)
  })

  it('a small shut room: it does not run at the wall for ever', () => {
    const { w, x, y } = hall(11, 7)
    gunner(w, x - 4, y)
    const e = spawnNpc(w, 'sporeling', x + 3, y)
    e.health!.hp = 3
    let still = 0
    let longest = 0
    run(w, 20, loud, () => {
      const pushing = e.ai!.mode === 'flee' && Math.hypot(e.vel?.x ?? 0, e.vel?.y ?? 0) > 0.5 && Math.hypot(e.pos.x - e.prevPos.x, e.pos.y - e.prevPos.y) < 0.005
      still = pushing ? still + 1 : 0
      longest = Math.max(longest, still)
    })
    expect(e.dead).toBeFalsy()
    expect(longest).toBeLessThan(45)
  })

  it('saved in the middle of the flight, it runs on to the same tile', () => {
    const { w } = chased('sporeling', 3)
    run(w, 2, loud)
    const other = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
    run(w, 10, loud)
    run(other, 10, loud)
    expectWorldEqual(other, w)
  })
})
