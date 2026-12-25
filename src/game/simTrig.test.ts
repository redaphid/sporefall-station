// The three functions every facing in the station goes through. Two watchmen on
// two makes of phone take the same bearing, and must write down the same number.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { spawnPlayer } from './player'
import { populateWorld } from './populate'
import { mulberry32 } from './rng'
import { serializeWorld } from './serialize'
import { atan2, cos, sin } from './simTrig'
import { playerSpawnPoint } from './spawnPlacement'
import { setupFloor } from './systems/missions'
import { emptyInput } from './types'
import { createWorld, tickWorld, type World } from './world'

const words = new DataView(new ArrayBuffer(8))
const hex = (x: number): string => {
  words.setFloat64(0, x)
  return words.getBigUint64(0).toString(16).padStart(16, '0')
}
/** FNV-1a over the bits of every number given, in order. */
const digest = (): { add: (x: number) => void; read: () => string } => {
  let h = 0x811c9dc5
  return {
    add: (x) => {
      words.setFloat64(0, x)
      for (let i = 0; i < 8; i++) h = Math.imul(h ^ words.getUint8(i), 0x01000193) >>> 0
    },
    read: () => h.toString(16),
  }
}
const ulpsApart = (a: number, b: number): number => {
  if (Object.is(a, b)) return 0
  const n = new BigInt64Array(new Float64Array([a, b]).buffer)
  return Number(n[0] > n[1] ? n[0] - n[1] : n[1] - n[0])
}
const rng = mulberry32(193)
const upTo = (r: number): number => (rng.next() + rng.next() / 0x100000000 - 0.5) * 2 * r
/** What the sim asks about: any bearing a few turns round, and any two points on
 * a floor; then the hard places, a hair either side of each eighth of a turn. */
const angles = Array.from({ length: 60_000 }, () => upTo(20))
for (let n = -24; n <= 24; n++) for (let e = 1; e <= 17; e++) angles.push((n * Math.PI) / 4 + upTo(Number(`1e-${e}`)), (n * Math.PI) / 4)
const points = Array.from({ length: 60_000 }, (): [number, number] => [upTo(64), upTo(64)])
for (const slope of [0.4375, 0.6875, 1.1875, 2.4375]) for (let i = 0; i < 200; i++) points.push([slope * 8 + upTo(1e-12), 8], [slope, -1])

afterEach(() => void vi.restoreAllMocks())

describe('one answer, whoever is asked', () => {
  // Bits, not neighbourhoods. These must hold on any engine that runs them.
  it('185,000 questions, to the last bit', () => {
    const [s, c, a] = [digest(), digest(), digest()]
    for (const x of angles) {
      s.add(sin(x))
      c.add(cos(x))
    }
    for (const [y, x] of points) a.add(atan2(y, x))
    expect([s.read(), c.read(), a.read()]).toEqual(['cee44c27', '7980a9f', '65579054'])
  })

  it('and it is the right one: never more than a digit from the engine underneath', () => {
    let worst = 0
    for (const x of angles) {
      // Beside a zero of sine an engine's last digit is a digit of a tiny number.
      worst = Math.max(worst, Math.min(ulpsApart(sin(x), Math.sin(x)), Math.abs(sin(x) - Math.sin(x)) / 1e-16))
      worst = Math.max(worst, Math.min(ulpsApart(cos(x), Math.cos(x)), Math.abs(cos(x) - Math.cos(x)) / 1e-16))
    }
    for (const [y, x] of points) worst = Math.max(worst, ulpsApart(atan2(y, x), Math.atan2(y, x)))
    expect(worst).toBeLessThanOrEqual(1)
  })

  it.each([
    ['sin', 0, 0],
    ['sin', -0, -0],
    ['sin', 1e-300, 1e-300],
    ['cos', 0, 1],
    ['cos', Math.PI, -1],
    ['sin', Math.PI / 2, 1],
    ['sin', NaN, NaN],
    ['cos', NaN, NaN],
    ['sin', Infinity, NaN],
    ['cos', -Infinity, NaN],
  ] as const)('%s(%d) is %d', (f, x, want) => {
    expect({ sin, cos }[f](x)).toBe(want)
  })

  it('straight ahead, straight back, nowhere, and off the end of the map: as the language has it', () => {
    const odd = [0, -0, 1, -1, 1e-300, -1e-300, 5e-324, 1e300, -1e300, Infinity, -Infinity, NaN]
    for (const y of odd) for (const x of odd) expect(hex(atan2(y, x)), `atan2(${y}, ${x})`).toBe(hex(Math.atan2(y, x)))
  })

  it('a facing typed into a save, thousands of turns round, is still a facing, and still one', () => {
    const d = digest()
    for (const x of [1e6, 1.7e6, -1.7e6, 1e9, -1e15, 1e300, Number.MAX_VALUE]) {
      expect(Math.abs(sin(x) ** 2 + cos(x) ** 2 - 1)).toBeLessThan(1e-15)
      d.add(sin(x))
      d.add(cos(x))
    }
    expect(d.read()).toBe('a0da2c6a')
  })
})

describe('the sim keeps its own compass', () => {
  /** An engine whose trig is broken: whoever asks it, the test fails. */
  const deafEngine = (): void => {
    for (const f of ['sin', 'cos', 'tan', 'atan', 'atan2', 'hypot', 'pow', 'exp', 'log'] as const)
      vi.spyOn(Math, f).mockImplementation(() => {
        throw new Error(`the sim asked the engine for Math.${f}`)
      })
  }
  const landed = (seed: number, floor: number): World => {
    const w = createWorld(seed, floor, 'normal')
    populateWorld(w)
    setupFloor(w)
    const at = playerSpawnPoint(w.level, 0)
    spawnPlayer(w, 0, at.x, at.y)
    return w
  }
  /** Eight ways to walk and shoot, written as plain numbers. */
  const WAYS = [[1, 0], [0.75, 0.66], [0, 1], [-0.6, 0.8], [-1, 0], [-0.7, -0.71], [0, -1], [0.8, -0.6]]

  it('floors are laid, filled and fought over without asking the engine for one angle', () => {
    deafEngine()
    for (const [seed, floor] of [[1, 1], [42, 3], [7, 5], [1234, 4]]) {
      const w = landed(seed, floor)
      w.entities.find((e) => e.playerCtl)!.health!.hp = 1e6
      for (let t = 0; t < 300; t++) {
        const [moveX, moveY] = WAYS[(seed + Math.floor(t / 20)) % 8]
        const [aimX, aimY] = WAYS[(seed * 3 + Math.floor(t / 13)) % 8]
        tickWorld(w, new Map([[0, { ...emptyInput(), moveX, moveY, aimX, aimY, attack: t % 3 !== 0, special: t % 90 === 0, roll: t % 70 === 0 }]]))
      }
      expect(serializeWorld(w).tick).toBe(300)
    }
  })
})
