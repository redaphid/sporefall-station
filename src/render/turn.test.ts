// TURNING THROUGH THE FACINGS, the arithmetic: which facings a body passes, for
// how long, and on which tick it set off when nobody was watching.

import { describe, expect, it } from 'vitest'
import { mulberry32 } from '../game/rng'
import { facingAt, shownAt, target, turnedAt, turnTo, TURN_TICKS, type Turn } from './turn'
import { RING } from './weaponPose'

const S = RING.indexOf('s')
const N = RING.indexOf('n')
const EIGHT = [0, 1, 2, 3, 4, 5, 6, 7]
const apart = (a: number, b: number): number => Math.min((a - b + 8) % 8, (b - a + 8) % 8)
const seen = (turn: Turn, from: number, to: number): number[] =>
  Array.from({ length: to - from }, (_, i) => shownAt(turn, from + i))

describe('every start and end facing', () => {
  for (const a of EIGHT) {
    for (const b of EIGHT.filter((x) => x !== a)) {
      it(`${RING[a]} to ${RING[b]}: neighbour by neighbour, the short way, two ticks each, the first on the tick itself`, () => {
        const steps = apart(a, b)
        const turn = turnTo(facingAt(a), b, 100)
        expect(target(turn)).toBe(b)
        const drawn = seen(turn, 99, 120)
        expect(drawn[0]).toBe(a) // not a tick early
        const run = [...drawn.slice(1)]
        const passed = run.filter((s, i) => i === 0 || s !== run[i - 1])
        expect(passed).toHaveLength(steps)
        passed.forEach((s, i) => expect(apart(s, i === 0 ? a : passed[i - 1])).toBe(1))
        // Settled exactly here: 45 degrees at once, 90 in 2 ticks, 180 in 6.
        expect(run.findIndex((s) => s === b)).toBe((steps - 1) * TURN_TICKS)
        for (const s of passed.slice(0, -1)) expect(run.filter((x) => x === s)).toHaveLength(TURN_TICKS)
      })
    }
  }

  it('an about-face shows the player her face: past the camera, never the back of her head', () => {
    for (const a of EIGHT.filter((x) => x !== S && x !== N)) {
      const drawn = seen(turnTo(facingAt(a), (a + 4) % 8, 0), 0, 8)
      expect(drawn, RING[a]).toContain(S)
      expect(drawn, RING[a]).not.toContain(N)
    }
  })
})

describe('a stick that will not make up its mind', () => {
  it('turning back mid-turn goes back the way it came, from what is drawn', () => {
    const out = turnTo(facingAt(0), 4, 0) // e, bound for w
    expect(seen(out, 0, 4)).toEqual([1, 1, 2, 2])
    const back = turnTo(out, 0, 4)
    expect(seen(back, 4, 10)).toEqual([1, 1, 0, 0, 0, 0])
  })

  it('an about-face asked for mid-turn keeps going the same way round', () => {
    const out = turnTo(facingAt(0), 3, 0) // e to sw, clockwise
    const on = turnTo(out, 5, 1) // now nw: dead opposite of se, where she is
    expect(seen(on, 1, 9)).toEqual([1, 2, 2, 3, 3, 4, 4, 5])
  })

  it('asking for the facing it is already bound for changes nothing', () => {
    const turn = turnTo(facingAt(6), 2, 10)
    expect(turnTo(turn, 2, 13)).toBe(turn)
  })

  it('whatever it is asked, no in-between is cut short, nothing is skipped, and it always arrives', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const rng = mulberry32(seed)
      let turn = facingAt(Math.floor(rng.next() * 8))
      const drawn: number[] = []
      let want = target(turn)
      for (let t = 0; t < 60; t++) {
        if (t < 45 && rng.next() < 0.4) turn = turnTo(turn, (want = Math.floor(rng.next() * 8)), t)
        drawn.push(shownAt(turn, t))
      }
      expect(drawn.at(-1)).toBe(want)
      let held = TURN_TICKS
      for (let t = 1; t < drawn.length; t++) {
        if (drawn[t] === drawn[t - 1]) {
          held++
          continue
        }
        expect(apart(drawn[t], drawn[t - 1]), `seed ${seed} tick ${t}`).toBe(1)
        expect(held, `seed ${seed} tick ${t}`).toBeGreaterThanOrEqual(TURN_TICKS)
        held = 1
      }
    }
  })
})

describe('the tick it turned, worked out from the ground it covered', () => {
  const DIRS = [...EIGHT.map((i) => [Math.cos((i * Math.PI) / 4) * 0.15, Math.sin((i * Math.PI) / 4) * 0.15] as const), [0, 0] as const]
  it('any course to any other, seen again up to 12 ticks later', () => {
    for (const [ax, ay] of DIRS) {
      for (const [bx, by] of DIRS) {
        if (ax === bx && ay === by) continue
        for (let ticks = 1; ticks <= 12; ticks++) {
          for (let n = 1; n <= ticks; n++) {
            const before = { x: 7, y: 9, dx: ax, dy: ay }
            const now = { x: 7 + ax * (ticks - n) + bx * n, y: 9 + ay * (ticks - n) + by * n, dx: bx, dy: by }
            expect(turnedAt(before, now, 500, ticks)).toBe(501 - n)
          }
        }
      }
    }
  })

  it('a shove, a wall or a teleport in the gap still answers with one of the ticks in it', () => {
    const before = { x: 7, y: 9, dx: 0.15, dy: 0 }
    for (const [x, y] of [[90, 9], [-90, 200], [7, 9], [7.01, 9]]) {
      const at = turnedAt(before, { x, y, dx: 0, dy: 0.15 }, 500, 6)
      expect(at).toBeGreaterThanOrEqual(495)
      expect(at).toBeLessThanOrEqual(500)
    }
    // Same course: nothing to go on, so now.
    expect(turnedAt(before, { x: 7.6, y: 9, dx: 0.15, dy: 0 }, 500, 4)).toBe(500)
  })
})
