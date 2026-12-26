// The snitch's mark. A settler who saw the boarders shoot runs for the nearest
// warden; the bubble over its head has to be true every single frame, because a
// player spends bullets (and sometimes a conscience) on it.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { ALERT } from '../game/systems/goalCodes'
import { applyDamage } from '../game/systems/combat'
import { addStatus } from '../game/systems/statusFx'
import { walledRoom, worldFromRows } from '../game/testkit'
import type { World } from '../game/world'
import { createSnitchTracker, POP_TICKS, TIP_TICKS, type SnitchUi } from './snitchModel'
import { SEATS, watch, type ScreenView, type Seat } from './tellsTestkit'

interface Deck {
  w: World
  player: Entity
  /** Stands beside the player and takes the shot. */
  victim: Entity
  /** Sees it happen, unhurt. */
  witness: Entity
  /** Out of sight of the shooting (LOS_RANGE 10), in reach of a runner (14). */
  warden: Entity
}

const deck = (): Deck => {
  const w = worldFromRows(walledRoom(44, 21), { seed: 11 })
  const player = spawnPlayer(w, 0, 10.5, 10.5)
  player.health = { hp: 100000, max: 100000, iframes: 0 }
  const victim = spawnNpc(w, 'civilian', 12.5, 10.5)
  const witness = spawnNpc(w, 'civilian', 15.5, 12.5)
  const warden = spawnNpc(w, 'warden', 25.5, 10.5)
  warden.ai!.guard = true
  return { w, player, victim, witness, warden }
}

const shoot = (w: World, target: Entity, by: Entity, amount = 3): void => {
  applyDamage(w, target, amount, by.pos.x, by.pos.y, 0, by.id)
}

/** The sim's own word on who is running to report a player. */
const telling = (w: World): number[] =>
  w.entities
    .filter((e) => !e.dead && e.ai?.goal === ALERT && e.ai.alerted !== e.ai.fearId && w.byId.get(e.ai.fearId ?? -1)?.playerCtl)
    .map((e) => e.id)

const worn = (ui: SnitchUi): number[] => ui.runs.map((r) => r.id)

/** Land `blow`, run `n` ticks and keep every frame's ui. */
const film = (w: World, seat: Seat, blow: () => void, n: number, stride = 1, each?: (ui: SnitchUi, view: ScreenView) => void, hush = false): SnitchUi[] => {
  const tracker = createSnitchTracker()
  const reel: SnitchUi[] = []
  const screen = watch(w, seat, 1, hush)
  tracker.update(screen.view())
  screen.strike(blow)
  screen.run(
    n,
    (view) => {
      const ui = tracker.update(view)
      reel.push(ui)
      each?.(ui, view)
    },
    stride,
  )
  return reel
}

describe.each(SEATS)('the snitch, on the %s', (seat) => {
  it('a witness wears the bubble on every tick it is on its way, and on no other', () => {
    const { w, player, victim, witness, warden } = deck()
    let frames = 0
    film(w, seat, () => shoot(w, victim, player), 300, 1, (ui) => {
      expect(worn(ui).includes(witness.id)).toBe(telling(w).includes(witness.id))
      if (!worn(ui).includes(witness.id)) return
      frames++
      expect(ui.runs.find((r) => r.id === witness.id)!.guardId).toBe(warden.id)
    })
    expect(frames).toBeGreaterThan(30) // time enough to do something about it
  })

  it('never marks a settler reporting a stalker: that tip is no trouble of yours', () => {
    const { w, player, victim, witness } = deck()
    player.pos = { x: 2.5, y: 2.5 }
    const stalker = spawnNpc(w, 'stalker', 11.5, 10.5)
    victim.health = { hp: 500, max: 500, iframes: 0 } // it has to live to tell
    witness.dead = true
    let reported = false
    const reel = film(w, seat, () => shoot(w, victim, stalker), 300, 1, () => (reported ||= w.events.some((ev) => ev.type === 'alerted' && ev.targetId === stalker.id)))
    expect(reported).toBe(true) // it really ran and really told
    expect(reel.every((ui) => ui.runs.length === 0 && ui.tips.length === 0 && ui.pops.length === 0)).toBe(true)
  })

  it('the report lands: the bubble leaves the settler for the warden, names the culprit, then goes', () => {
    const { w, player, victim, witness, warden } = deck()
    let told = -1
    let beat = 0
    film(w, seat, () => shoot(w, victim, player, 999), 400, 1, (ui) => {
      const tip = ui.tips.find((t) => t.fromId === witness.id)
      if (w.events.some((ev) => ev.type === 'alerted')) told = w.tick
      if (!tip) return
      beat++
      expect(tip).toMatchObject({ guardId: warden.id, culpritId: player.id, age: w.tick - told })
      expect(worn(ui)).not.toContain(witness.id)
      expect(ui.pops).toEqual([]) // delivered, not cut off
    })
    expect(told).toBeGreaterThan(0)
    expect(beat).toBe(TIP_TICKS)
  })

  it('killed on the way: the bubble is gone that frame, bursts once, and no warden hears of it', () => {
    const { w, player, victim, witness } = deck()
    const tracker = createSnitchTracker()
    const screen = watch(w, seat)
    let ui = tracker.update(screen.view())
    screen.strike(() => shoot(w, victim, player, 999))
    screen.run(12, (v) => (ui = tracker.update(v)))
    expect(worn(ui)).toEqual([witness.id])
    screen.strike(() => shoot(w, witness, player, 999))
    let burst = 0
    screen.run(120, (v) => {
      ui = tracker.update(v)
      expect(worn(ui)).toEqual([])
      expect(ui.tips).toEqual([])
      burst += ui.pops.length
      if (ui.pops.length > 0) expect(ui.pops[0]).toMatchObject({ x: expect.closeTo(witness.pos.x, 0) as number, y: expect.closeTo(witness.pos.y, 0) as number })
    })
    expect(burst).toBe(POP_TICKS)
  })

  it('a second shot on its way does not make it blink, nor burst', () => {
    const { w, player, victim, witness } = deck()
    victim.health = { hp: 500, max: 500, iframes: 0 }
    const tracker = createSnitchTracker()
    const screen = watch(w, seat)
    tracker.update(screen.view())
    screen.strike(() => shoot(w, victim, player))
    screen.run(6, (v) => tracker.update(v))
    for (let burst = 0; burst < 4; burst++) {
      victim.health.iframes = 0
      screen.strike(() => shoot(w, victim, player))
      screen.run(4, (v) => {
        const ui = tracker.update(v)
        expect(worn(ui)).toContain(witness.id)
        expect(ui.pops).toEqual([])
      })
    }
  })

  it('comes off when the last warden in reach dies, though the settler runs on', () => {
    const { w, player, victim, witness, warden } = deck()
    const tracker = createSnitchTracker()
    const screen = watch(w, seat)
    let ui = tracker.update(screen.view())
    screen.strike(() => shoot(w, victim, player))
    screen.run(12, (v) => (ui = tracker.update(v)))
    expect(worn(ui)).toContain(witness.id)
    screen.strike(() => (warden.dead = true))
    const after: number[][] = []
    screen.run(60, (v) => after.push(worn(tracker.update(v))))
    expect(witness.dead).toBeFalsy()
    expect(after.slice(3).flat()).toEqual([]) // it notices on its next step or two
  })

  it('a stunned or frozen runner is not on its way: the mark lifts, and returns if it gets up and runs', () => {
    for (const hold of ['stun', 'frozen'] as const) {
      const { w, player, victim, witness } = deck()
      const tracker = createSnitchTracker()
      const screen = watch(w, seat)
      let ui = tracker.update(screen.view())
      screen.strike(() => shoot(w, victim, player))
      screen.run(12, (v) => (ui = tracker.update(v)))
      expect(worn(ui)).toContain(witness.id)
      if (hold === 'stun') witness.status!.stun = 20
      else addStatus(w, witness, 'frozen', 20)
      const held: boolean[] = []
      screen.run(45, (v) => held.push(worn(tracker.update(v)).includes(witness.id)))
      expect(held.slice(0, 15).some(Boolean)).toBe(false)
      expect(held).toContain(true)
    }
  })

  it('reads the same whether a frame runs one tick, three or eight', () => {
    const ends = [1, 3, 8].map((stride) => {
      const { w, player, victim } = deck()
      const reel = film(w, seat, () => shoot(w, victim, player), 240, stride)
      return { wore: reel.some((ui) => ui.runs.length > 0), told: new Set(reel.flatMap((ui) => ui.tips.map((t) => t.fromId))).size, last: reel.at(-1) }
    })
    expect(ends[1]).toEqual(ends[0])
    expect(ends[2]).toEqual(ends[0])
    expect(ends[0].wore).toBe(true)
    expect(ends[0].told).toBeGreaterThan(0)
  })

  it.each(['a rewind', 'play again'])('%s forgets the old deck: recycled ids wear nothing', (how) => {
    const { w, player, victim, witness } = deck()
    const tracker = createSnitchTracker()
    const screen = watch(w, seat)
    let v = screen.view()
    screen.strike(() => shoot(w, victim, player))
    screen.run(12, (view) => tracker.update((v = view)))
    expect(worn(tracker.update(v))).toContain(witness.id)
    // The same ids, on a deck where nobody has seen a thing.
    const calm = watch(deck().w, seat, how === 'a rewind' ? 1 : 2).view()
    const next = { ...calm, tick: how === 'a rewind' ? 1 : v.tick + 1 }
    expect(tracker.update(next)).toEqual({ runs: [], tips: [], pops: [] })
  })
})

describe.each(SEATS)('the one who was shot, on the %s', (seat) => {
  it('runs to tell with a bubble on, for as long as it is on its way', () => {
    const { w, player, victim } = deck()
    let ran = 0
    film(w, seat, () => shoot(w, victim, player), 300, 1, (ui) => {
      expect(worn(ui).sort()).toEqual(telling(w).sort())
      if (telling(w).includes(victim.id)) ran++
    })
    expect(ran).toBeGreaterThan(20)
  })

  it('shot again on the way, it does not take the bubble off', () => {
    const { w, player, victim } = deck()
    const tracker = createSnitchTracker()
    const screen = watch(w, seat)
    tracker.update(screen.view())
    const look = (v: ScreenView): void => expect(worn(tracker.update(v)).sort()).toEqual(telling(w).sort())
    screen.strike(() => shoot(w, victim, player))
    screen.run(20, look)
    expect(telling(w)).toContain(victim.id)
    screen.strike(() => shoot(w, victim, player, 1))
    screen.run(60, look)
  })

  it('bitten by a stalker, it is doing the crew a favour and wears nothing', () => {
    const { w, victim } = deck()
    const stalker = spawnNpc(w, 'stalker', 13.5, 10.5)
    stalker.speed = 0
    let fled = false
    film(w, seat, () => shoot(w, victim, stalker), 200, 1, (ui, view) => {
      expect(worn(ui)).not.toContain(victim.id)
      fled ||= victim.ai?.goal === ALERT && view.tick > 0
    })
    expect(fled).toBe(true)
  })
})

describe('what only one seat knows', () => {
  it('host: a shot settler that runs to report YOU is marked, and a world restored mid-run still is', () => {
    const { w, player, victim } = deck()
    film(w, 'host', () => shoot(w, victim, player), 12)
    expect(telling(w)).toContain(victim.id)
    // A `?state=` link opens mid-errand: the event that began it is not in the log.
    const back = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
    expect(worn(createSnitchTracker().update(watch(back, 'host').view()))).toContain(victim.id)
  })

  it('guest of a host that does not say who hurt a shot settler: left unmarked rather than guessed at', () => {
    const { w, player, victim, witness } = deck()
    const reel = film(w, 'guest', () => shoot(w, victim, player), 12, 1, undefined, true)
    expect(telling(w)).toEqual(expect.arrayContaining([victim.id, witness.id]))
    expect(worn(reel[11])).toEqual([witness.id])
  })
})

// The arrows at a runner's feet. Off screen is where the warden usually is.
describe('a friend who cannot see the warden', () => {
  /** What reaches a phone whose player stands far from the wardens. */
  const blind = (view: ScreenView, ...hidden: Entity[]): ScreenView => ({ ...view, entities: view.entities.filter((e) => !hidden.some((h) => h.id === e.id)) })
  const run = (d: Deck, hush = false) => {
    const tracker = createSnitchTracker()
    const screen = watch(d.w, 'guest', 1, hush)
    tracker.update(blind(screen.view(), d.warden))
    screen.strike(() => shoot(d.w, d.victim, d.player))
    const look = (n: number, ...hidden: Entity[]) => {
      let ui = tracker.update(blind(screen.view(), ...hidden))
      screen.run(n, (v) => void (ui = tracker.update(blind(v, ...hidden))))
      return ui.runs.find((r) => r.id === d.victim.id)
    }
    return { screen, look }
  }

  it('is told where it stands, to the tile', () => {
    const d = deck()
    expect(run(d).look(12, d.warden)).toEqual({ id: d.victim.id, to: { x: 25.5, y: 10.5 } })
  })

  it('goes by its own eyes once it can, and by where it last saw it after', () => {
    const d = deck()
    const { look } = run(d)
    look(12, d.warden)
    d.warden.pos = { x: 24.2, y: 13.1 }
    expect(look(3)).toEqual({ id: d.victim.id, guardId: d.warden.id })
    const last = { x: expect.closeTo(24.2, 1) as number, y: expect.closeTo(13.1, 1) as number }
    expect(look(3, d.warden)).toEqual({ id: d.victim.id, to: last })
  })

  it('sees a nearer one step in: that is the one who will hear of it', () => {
    const d = deck()
    const { look } = run(d)
    look(12, d.warden)
    const near = spawnNpc(d.w, 'warden', 20.5, 12.5)
    near.ai!.guard = true
    expect(look(8, d.warden)).toEqual({ id: d.victim.id, guardId: near.id })
    expect(d.victim.ai!.targetId).toBe(near.id)
  })

  it('and a further one is no reason to point the wrong way', () => {
    const d = deck()
    const far = spawnNpc(d.w, 'warden', 1.5, 19.5)
    far.ai!.guard = true
    const { look } = run(d)
    expect(look(12, d.warden)).toEqual({ id: d.victim.id, to: { x: 25.5, y: 10.5 } })
  })

  it('hears that it fell: nobody is pointed at', () => {
    const d = deck()
    const second = spawnNpc(d.w, 'warden', 26.5, 14.5) // so there is still somebody to run to
    second.ai!.guard = true
    const { screen, look } = run(d)
    look(12, d.warden, second)
    screen.strike(() => shoot(d.w, d.warden, d.player, 1e6))
    expect(look(3, d.warden, second)).toEqual({ id: d.victim.id })
  })

  it('of an older host, points only at what is in view, as it always has', () => {
    const d = deck()
    const { screen } = run(d, true)
    const tracker = createSnitchTracker()
    screen.run(12, (v) => {
      const { runs } = tracker.update(blind(v, d.warden))
      for (const r of runs) expect(r).toEqual({ id: d.witness.id })
      if (v.tick === d.w.tick && telling(d.w).includes(d.witness.id)) expect(runs).toHaveLength(1)
    })
    expect(telling(d.w)).toContain(d.witness.id)
  })
})
