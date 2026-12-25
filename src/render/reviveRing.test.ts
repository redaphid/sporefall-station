// What the ring round a fallen friend says, on the phone that runs the sim.
//
// Every case is a real world: bodies placed exactly, the real systems ticked,
// and the ring read back off the RenderView. The promise under test is the
// ring's own: if it says they will get up, they get up; if it says they will
// die, run.

import { describe, expect, it } from 'vitest'
import type { RenderView } from '../app/session'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { applyDamage } from '../game/systems/combat'
import { INTERACT_RANGE, REVIVE_TICKS } from '../game/systems/interaction'
import { nextFloor } from '../game/systems/missions'
import { expectWorldEqual, runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { InputCmd } from '../game/types'
import type { RunMode, World } from '../game/world'
import { BEAT_TICKS, BLEED_TICKS, createReviveTracker, type ReviveUi } from './reviveRing'

/** A quiet room on a loud station: `at` is where each of the crew stands. */
const room = (at: readonly (readonly [number, number])[], mode: RunMode = 'casual'): World => {
  const w = worldFromRows(walledRoom(24, 12), { mode, hostile: false })
  at.forEach(([x, y], slot) => spawnPlayer(w, slot, x, y))
  return w
}

const crewOf = (w: World): Entity[] => w.entities.filter((e) => e.playerCtl)

/** Something hit them very hard. The real blow, the real fall. */
const fell = (w: World, e: Entity): void => {
  e.health!.iframes = 0
  applyDamage(w, e, 10_000, e.pos.x, e.pos.y, 0, -1)
}

const viewOf = (w: World, over: Partial<RenderView> = {}): RenderView => ({
  entities: w.entities,
  events: w.events,
  tick: w.tick,
  runEpoch: 1,
  level: w.level,
  floor: w.floor,
  missionText: '',
  missionComplete: false,
  gameOver: w.gameOver,
  self: crewOf(w)[0],
  ...over,
})

/** One phone watching one world, a frame a tick unless told otherwise. */
const watch = (w: World) => {
  const tracker = createReviveTracker()
  const at = {
    ui: tracker.update(viewOf(w)),
    see: (over: Partial<RenderView> = {}): ReviveUi => (at.ui = tracker.update(viewOf(w, over))),
    run: (ticks: number, inputs: Record<number, Partial<InputCmd>> = {}): ReviveUi => {
      const held = new Map(Object.entries(inputs).map(([slot, cmd]) => [Number(slot), cmd]))
      for (let i = 0; i < ticks; i++) {
        runTicks(w, held, 1)
        at.see()
      }
      return at.ui
    },
    ring: (e: Entity) => at.ui.rings.find((r) => r.body.id === e.id),
    beats: () => at.ui.beats.map((b) => b.kind),
  }
  return at
}

const FAR: [number, number] = [18, 8]
const FALLEN: [number, number] = [6, 5]
const BESIDE: [number, number] = [7, 5]

describe('three things a ring can mean', () => {
  it('nobody is down, so nobody wears one', () => {
    const phone = watch(room([FALLEN, FAR]))
    expect(phone.run(5)).toEqual({ rings: [], beats: [] })
  })

  it('a real fall starts the clock this file counts from', () => {
    const w = room([FALLEN, FAR])
    fell(w, crewOf(w)[0])
    expect(crewOf(w)[0].playerCtl!.downed!.bleedTicks).toBe(BLEED_TICKS)
  })

  it('alone with everyone else upright, it fills toward standing, and stands', () => {
    const w = room([FALLEN, FAR])
    const [fallen] = crewOf(w)
    const phone = watch(w)
    fell(w, fallen)
    phone.run(1)
    expect(phone.ring(fallen)).toMatchObject({ fate: 'waking' })
    expect(phone.ring(fallen)!.amount).toBeCloseTo(1 / BLEED_TICKS)
    phone.run(449)
    expect(phone.ring(fallen)!.amount).toBeCloseTo(0.5)
    phone.run(449)
    expect(phone.ring(fallen)!.amount).toBeGreaterThan(0.99)
    phone.run(1)
    expect(phone.ring(fallen)).toBeUndefined()
    expect(phone.beats()).toEqual(['up'])
    expect(fallen.playerCtl!.downed).toBeUndefined()
  })

  it('alone with another friend down, it drains toward the end, and ends', () => {
    const w = room([FALLEN, [6, 9], FAR])
    const [first, second] = crewOf(w)
    const phone = watch(w)
    fell(w, first)
    phone.run(100)
    expect(phone.ring(first)!.fate).toBe('waking')
    fell(w, second)
    phone.run(1)
    expect(phone.ring(first)!.fate).toBe('dying')
    expect(phone.ring(second)!.fate).toBe('dying')
    expect(phone.ring(first)!.amount).toBeCloseTo(799 / BLEED_TICKS)
    phone.run(798)
    expect(phone.ring(first)!.amount).toBeCloseTo(1 / BLEED_TICKS)
    phone.run(1)
    expect(phone.ring(first)).toBeUndefined()
    expect(phone.beats()).toEqual(['gone'])
    // The last one down has nobody left to wait for, and will get up.
    expect(phone.ring(second)!.fate).toBe('waking')
  })

  it('with a friend beside them it fills in three seconds, and the clock waits', () => {
    const w = room([FALLEN, FAR])
    const [fallen, helper] = crewOf(w)
    const phone = watch(w)
    fell(w, fallen)
    phone.run(300)
    const waited = phone.ring(fallen)!.amount
    helper.pos.x = BESIDE[0]
    helper.pos.y = BESIDE[1]
    phone.run(1)
    expect(phone.ring(fallen)).toMatchObject({ fate: 'helped' })
    expect(phone.ring(fallen)!.amount).toBeCloseTo(1 / REVIVE_TICKS)
    phone.run(44)
    expect(phone.ring(fallen)!.amount).toBeCloseTo(0.5)
    helper.pos.x = FAR[0]
    phone.run(1)
    expect(phone.ring(fallen)!.fate).toBe('waking')
    expect(phone.ring(fallen)!.amount).toBeCloseTo(waited! + 1 / BLEED_TICKS)
  })

  it('one of two gets up, and the other stops being an emergency', () => {
    const w = room([FALLEN, [6, 9], BESIDE])
    const [near, far] = crewOf(w)
    const phone = watch(w)
    fell(w, near)
    fell(w, far)
    phone.run(REVIVE_TICKS - 1)
    expect(phone.ring(near)!.fate).toBe('helped')
    expect(phone.ring(far)!.fate).toBe('dying')
    phone.run(1)
    expect(phone.beats()).toEqual(['up'])
    expect(phone.ring(near)).toBeUndefined()
    expect(phone.ring(far)!.fate).toBe('waking')
  })

  it('solo, you get up', () => {
    const w = room([FALLEN])
    const [only] = crewOf(w)
    const phone = watch(w)
    fell(w, only)
    phone.run(BLEED_TICKS - 1)
    expect(phone.ring(only)!.fate).toBe('waking')
    phone.run(1)
    expect(phone.beats()).toEqual(['up'])
  })
})

describe('the helper', () => {
  it('leaves with one tick to go, and is told what that cost', () => {
    const w = room([FALLEN, BESIDE])
    const [fallen, helper] = crewOf(w)
    const phone = watch(w)
    fell(w, fallen)
    phone.run(REVIVE_TICKS - 1)
    expect(phone.ring(fallen)!.amount).toBeCloseTo(89 / 90)
    helper.pos.x = FAR[0]
    phone.run(1)
    expect(phone.ui.beats).toMatchObject([{ kind: 'lost', amount: 89 / 90 }])
    expect(phone.ring(fallen)!.fate).toBe('waking')
    phone.run(BEAT_TICKS.lost)
    expect(phone.beats()).toEqual([])
  })

  it('who only brushes past breaks nothing worth mourning', () => {
    const w = room([FALLEN, BESIDE])
    const [fallen, helper] = crewOf(w)
    const phone = watch(w)
    fell(w, fallen)
    phone.run(5)
    helper.pos.x = FAR[0]
    phone.run(1)
    expect(phone.beats()).toEqual([])
  })

  it('is one of two, and the ring does not flinch when the other leaves', () => {
    const w = room([FALLEN, BESIDE, [5, 5]])
    const [fallen, one] = crewOf(w)
    const phone = watch(w)
    fell(w, fallen)
    phone.run(45)
    one.pos.x = FAR[0]
    phone.run(1)
    expect(phone.ring(fallen)).toMatchObject({ fate: 'helped' })
    expect(phone.ring(fallen)!.amount).toBeCloseTo(46 / 90)
    expect(phone.beats()).toEqual([])
  })

  it('falls while helping: the ring breaks, and now both of them are dying', () => {
    const w = room([FALLEN, BESIDE, FAR])
    const [fallen, helper] = crewOf(w)
    const phone = watch(w)
    fell(w, fallen)
    phone.run(60)
    fell(w, helper)
    phone.run(1)
    expect(phone.beats()).toEqual(['lost'])
    expect(phone.ring(fallen)!.fate).toBe('dying')
    expect(phone.ring(helper)!.fate).toBe('dying')
  })

  it('watches a blast shove the body out of reach', () => {
    const w = room([FALLEN, BESIDE])
    const [fallen] = crewOf(w)
    const phone = watch(w)
    fell(w, fallen)
    phone.run(60)
    fallen.pos.x = BESIDE[0] - INTERACT_RANGE - 0.01
    phone.run(1)
    expect(phone.beats()).toEqual(['lost'])
    expect(phone.ring(fallen)!.fate).toBe('waking')
  })

  it('steps out and back between two slow frames, and still hears about it', () => {
    const w = room([FALLEN, BESIDE])
    const [fallen, helper] = crewOf(w)
    const phone = watch(w)
    fell(w, fallen)
    phone.run(60)
    helper.pos.x = FAR[0]
    runTicks(w, new Map(), 1)
    helper.pos.x = BESIDE[0]
    runTicks(w, new Map(), 3)
    phone.see()
    expect(phone.beats()).toEqual(['lost'])
    expect(phone.ring(fallen)!.amount).toBeCloseTo(3 / 90)
  })
})

describe('getting up, and what comes after', () => {
  it('the beat stays where they stood up, and ends on time', () => {
    const w = room([FALLEN, BESIDE])
    const [fallen] = crewOf(w)
    const phone = watch(w)
    fell(w, fallen)
    phone.run(REVIVE_TICKS)
    const spot = { x: fallen.pos.x, y: fallen.pos.y }
    expect(phone.ui.beats).toMatchObject([{ kind: 'up', id: fallen.id, ...spot, since: w.tick }])
    phone.run(BEAT_TICKS.up - 1, { 0: { moveY: 1 } })
    expect(phone.ui.beats).toMatchObject([{ kind: 'up', ...spot }])
    phone.run(1)
    expect(phone.beats()).toEqual([])
  })

  it('down again at once: the cheer is cut short and the clock is a new one', () => {
    const w = room([FALLEN, BESIDE])
    const [fallen, helper] = crewOf(w)
    const phone = watch(w)
    fell(w, fallen)
    phone.run(200) // up at 90, and on their feet since
    fell(w, fallen)
    phone.run(REVIVE_TICKS)
    expect(phone.beats()).toEqual(['up'])
    helper.pos.x = FAR[0]
    fell(w, fallen)
    phone.run(1)
    expect(phone.beats()).toEqual([])
    expect(phone.ring(fallen)!.amount).toBeCloseTo(1 / BLEED_TICKS)
  })

  it('up and down again between two frames is a new fall, not a lost revive', () => {
    const w = room([FALLEN, BESIDE])
    const [fallen, helper] = crewOf(w)
    const phone = watch(w)
    fell(w, fallen)
    phone.run(REVIVE_TICKS - 1)
    runTicks(w, new Map(), 1)
    helper.pos.x = FAR[0]
    fell(w, fallen)
    runTicks(w, new Map(), 1)
    phone.see()
    expect(phone.beats()).toEqual([])
    expect(phone.ring(fallen)!.fate).toBe('waking')
  })

  it('the exit takes everyone along: a new floor is not a revive', () => {
    const w = room([FALLEN, FAR])
    const [fallen] = crewOf(w)
    const phone = watch(w)
    fell(w, fallen)
    phone.run(30)
    nextFloor(w)
    expect(fallen.playerCtl!.downed).toBeUndefined()
    expect(phone.see()).toEqual({ rings: [], beats: [] })
  })

  it('play again while down: the new run owes the old one nothing', () => {
    const w = room([FALLEN, FAR])
    const phone = watch(w)
    fell(w, crewOf(w)[0])
    phone.run(30)
    const next = room([FALLEN, FAR])
    expect(phone.see({ ...viewOf(next), level: w.level, runEpoch: 2 })).toEqual({ rings: [], beats: [] })
  })

  it('once the run is over nobody is counted down', () => {
    const w = room([FALLEN, BESIDE])
    const [one, two] = crewOf(w)
    const phone = watch(w)
    fell(w, one)
    phone.run(60)
    fell(w, two)
    phone.run(1)
    expect(w.gameOver).toBe(true)
    expect(phone.ui).toEqual({ rings: [], beats: [] })
  })

  it('normal with an empty pool: the next fall is death, and death wears no ring', () => {
    const w = room([FALLEN, FAR], 'normal')
    const [fallen] = crewOf(w)
    w.revivesLeft = 0
    const phone = watch(w)
    fell(w, fallen)
    expect(phone.run(1)).toEqual({ rings: [], beats: [] })
  })

  it('normal, down before the pool ran dry: the ring still says they get up, and they do', () => {
    const w = room([FALLEN, FAR], 'normal')
    const [fallen] = crewOf(w)
    const phone = watch(w)
    fell(w, fallen)
    w.revivesLeft = 0
    phone.run(BLEED_TICKS - 1)
    expect(phone.ring(fallen)!.fate).toBe('waking')
    phone.run(1)
    expect(phone.beats()).toEqual(['up'])
  })
})

describe('what a ring never does', () => {
  it.each([
    ['no numbers at all', {}],
    ['a clock that is not a number', { bleedTicks: NaN, reviveProgress: 0 }],
    ['an endless clock', { bleedTicks: Infinity, reviveProgress: NaN }],
    ['a clock run backwards', { bleedTicks: -40, reviveProgress: -3 }],
    ['more progress than there is', { bleedTicks: 5000, reviveProgress: 5000 }],
  ])('%s: it draws no number it cannot stand behind', (_name, downed) => {
    const w = room([FALLEN, FAR])
    const [fallen] = crewOf(w)
    fallen.playerCtl!.downed = downed as never
    const phone = watch(w)
    const ring = phone.ring(fallen)!
    if (ring.amount !== undefined) {
      expect(ring.amount).toBeGreaterThanOrEqual(0)
      expect(ring.amount).toBeLessThanOrEqual(1)
    }
  })

  it('a body that is nowhere has nowhere to wear one', () => {
    const w = room([FALLEN, FAR])
    const [fallen] = crewOf(w)
    fell(w, fallen)
    fallen.pos.x = NaN
    expect(watch(w).ui).toEqual({ rings: [], beats: [] })
  })

  it('touches the world: a watched run and an unwatched one end byte for byte alike', () => {
    const w = room([FALLEN, BESIDE, [6, 9]])
    fell(w, crewOf(w)[0])
    const twin = deserializeWorld(serializeWorld(w))
    watch(w).run(200, { 1: { moveX: 1 } })
    runTicks(twin, new Map([[1, { moveX: 1 }]]), 200)
    expectWorldEqual(w, twin)
  })

  it('breaks its promise, on any crew the dice can throw at it', () => {
    let kept = 0
    for (let seed = 1; seed <= 60; seed++) {
      let s = seed
      const roll = (n: number): number => (s = (s * 48271) % 2147483647) % n
      const w = room(Array.from({ length: 1 + roll(4) }, () => [2 + roll(18), 2 + roll(8)] as const))
      const crew = crewOf(w)
      for (const e of crew) if (roll(2)) fell(w, e)
      for (const e of crew) if (e.playerCtl!.downed) e.playerCtl!.downed.bleedTicks = 1 + roll(400)
      const phone = watch(w)
      // The last word a ring says before it goes is the one that has to hold.
      let said = new Map(phone.ui.rings.map((r) => [r.body.id, r.fate]))
      for (let t = 0; t < 500 && !w.gameOver; t++) {
        phone.run(1)
        if (w.gameOver) break
        for (const [id, fate] of said) {
          if (phone.ui.rings.some((r) => r.body.id === id)) continue
          expect(w.byId.has(id), `seed ${seed} tick ${t}: #${id} was ${fate}`).toBe(fate !== 'dying')
          kept++
        }
        said = new Map(phone.ui.rings.map((r) => [r.body.id, r.fate]))
      }
    }
    expect(kept).toBeGreaterThan(40)
  })
})
